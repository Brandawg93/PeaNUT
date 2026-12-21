import { InfluxDB, Point, HttpError, flux, fluxDuration, fluxExpression } from '@influxdata/influxdb-client'
import { PingAPI } from '@influxdata/influxdb-client-apis'
import { ChartField, ChartHistory, DEVICE } from '@/common/types'
import { CHART_FIELDS, upsStatus } from '@/common/constants'
import { createDebugLogger } from '@/server/debug'

export default class InfluxWriter {
  private readonly writeApi: ReturnType<InfluxDB['getWriteApi']>
  private readonly url: string
  private readonly token: string
  private readonly debug: ReturnType<typeof createDebugLogger>

  constructor(url: string, token: string, org: string, bucket: string) {
    this.url = url
    this.token = token
    this.debug = createDebugLogger('INFLUXDB')
    this.writeApi = new InfluxDB({ url, token }).getWriteApi(org, bucket, 's')
    this.debug.info('InfluxWriter initialized', { url, org, bucket })
  }

  async testConnection() {
    this.debug.info('Testing InfluxDB connection')
    const influx = new InfluxDB({ url: this.url, token: this.token })
    const ping = new PingAPI(influx)
    try {
      const result = await ping.getPing()
      this.debug.info('InfluxDB connection test successful')
      return result
    } catch (error) {
      this.debug.error('InfluxDB connection test failed', {
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }

  writePoint(device: DEVICE, timestamp?: Date | number) {
    this.debug.debug('Writing device data to InfluxDB', { device: device.name, timestamp })

    // Skip writing if device is unreachable
    if (device.vars['ups.status']?.value === upsStatus.DEVICE_UNREACHABLE) {
      this.debug.debug('Skipping unreachable device', { device: device.name })
      return
    }

    let floatFieldCount = 0
    let stringFieldCount = 0

    const point = new Point(device.name).tag('description', device.description).tag('server', device.server) // Server tag for multi-server disambiguation

    for (const [key, variable] of Object.entries(device.vars)) {
      const value = variable.value

      if (typeof value === 'number') {
        point.floatField(key, value)
        floatFieldCount++
      } else if (typeof value === 'string') {
        point.stringField(key, value)
        stringFieldCount++
      }
    }

    if (floatFieldCount === 0 && stringFieldCount === 0) {
      return
    }

    if (timestamp) {
      point.timestamp(timestamp)
    }

    try {
      this.writeApi.writePoint(point)
    } catch (e) {
      this.debug.error('Failed to write point', {
        device: device.name,
        error: e instanceof Error ? e.message : String(e),
      })
      console.error(`Failed to write point for device ${device.name}:`, e)
    }

    this.debug.debug('Device data write completed', {
      device: device.name,
      floatFields: floatFieldCount,
      stringFields: stringFieldCount,
    })
  }

  async close() {
    this.debug.info('Closing InfluxDB write API')
    try {
      await this.writeApi.close()
      this.debug.info('InfluxDB write API closed successfully')
    } catch (e) {
      this.debug.error('Error closing InfluxDB write API', { error: e instanceof Error ? e.message : String(e) })
      console.error(e)
      if (e instanceof HttpError && e.statusCode === 401) {
        this.debug.error('Authentication failed when closing InfluxDB connection')
        console.error('Could not connect to InfluxDB database.')
      }
    }
  }
}

const HISTORY_TARGET_POINTS = 300
const HISTORY_TIMEOUT_MS = 3000

type HistoryRow = { _time: string; _field: ChartField; _value: number | null }

type HistoryQuery = {
  device: string // UPS name: the measurement InfluxWriter writes to
  server: string // the device's `server`, as InfluxWriter tags it
  rangeMinutes: number
  writeIntervalSeconds: number
}

// CHART_FIELDS are constants, so they can go into the query as they are
const chartFieldFilter = CHART_FIELDS.map((field) => `r._field == "${field}"`).join(' or ')

/**
 * Seconds averaged into one point: about HISTORY_TARGET_POINTS per series, but at least two write
 * intervals. Readings arrive with some jitter, so shorter windows would now and then hold none and
 * show as gaps that never happened.
 */
export function getHistoryWindowSeconds(rangeMinutes: number, writeIntervalSeconds: number): number {
  return Math.max(Math.ceil((rangeMinutes * 60) / HISTORY_TARGET_POINTS), Math.ceil(writeIntervalSeconds * 2), 1)
}

/** Reads back what InfluxWriter wrote. InfluxDB 2.x only: InfluxDB 3 has no Flux. */
export class InfluxReader {
  private readonly queryApi: ReturnType<InfluxDB['getQueryApi']>
  private readonly bucket: string
  private readonly timeoutMs: number

  constructor(url: string, token: string, org: string, bucket: string, timeoutMs = HISTORY_TIMEOUT_MS) {
    this.queryApi = new InfluxDB({ url, token, timeout: timeoutMs }).getQueryApi(org)
    this.bucket = bucket
    this.timeoutMs = timeoutMs
  }

  async getChartHistory({ device, server, rangeMinutes, writeIntervalSeconds }: HistoryQuery): Promise<ChartHistory> {
    const window = getHistoryWindowSeconds(rangeMinutes, writeIntervalSeconds)
    // The flux template escapes the values. Grouping by field alone merges the series that a changed
    // UPS description (a tag) would otherwise split. Numbers only: a variable the driver reports as
    // text is stored as text and can't be averaged.
    const query = flux`import "types"
from(bucket: ${this.bucket})
  |> range(start: ${fluxDuration(`-${rangeMinutes}m`)})
  |> filter(fn: (r) => r._measurement == ${device} and r.server == ${server})
  |> filter(fn: (r) => ${fluxExpression(chartFieldFilter)})
  |> filter(fn: (r) => types.isType(v: r._value, type: "float"))
  |> group(columns: ["_field"])
  |> aggregateWindow(every: ${fluxDuration(`${window}s`)}, fn: mean, createEmpty: true, timeSrc: "_start")
  |> keep(columns: ["_time", "_field", "_value"])`

    return toChartHistory(await this.withTimeout(this.queryApi.collectRows<HistoryRow>(query)))
  }

  /** Rejects when the bucket doesn't exist or the token can't read it. An empty bucket is fine. */
  async testRead(): Promise<void> {
    const query = flux`from(bucket: ${this.bucket}) |> range(start: -1m) |> limit(n: 1)`
    await this.withTimeout(this.queryApi.collectRows(query))
  }

  // The client's own timeout only covers an idle connection, not a slow answer
  private async withTimeout<T>(request: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`InfluxDB query took over ${this.timeoutMs} ms`)), this.timeoutMs)
    })
    try {
      return await Promise.race([request, timeout])
    } finally {
      clearTimeout(timer)
    }
  }
}

function toChartHistory(rows: Array<HistoryRow>): ChartHistory {
  const byTime = new Map<number, ChartHistory[number]>()
  for (const { _time, _field, _value } of rows) {
    const time = Date.parse(_time)
    let row = byTime.get(time)
    if (!row) {
      row = { time, values: {} }
      byTime.set(time, row)
    }
    row.values[_field] = _value === null ? null : Math.round(_value * 100) / 100
  }
  const history = [...byTime.values()].sort((a, b) => a.time - b.time)

  // Not gaps: the time before the first reading, and the last period, which is still filling up
  const hasReadings = ({ values }: ChartHistory[number]) => Object.values(values).some((value) => value !== null)
  const last = history.at(-1)
  if (last && !hasReadings(last)) history.pop()
  const first = history.findIndex(hasReadings)
  return first === -1 ? [] : history.slice(first)
}
