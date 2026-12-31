import {
  InfluxDB,
  Point,
  HttpError,
  flux,
  fluxDuration,
  fluxExpression,
  type ParameterizedQuery,
} from '@influxdata/influxdb-client'
import { PingAPI } from '@influxdata/influxdb-client-apis'
import { ChartField, ChartHistory, DEVICE } from '@/common/types'
import { CHART_FIELDS, upsStatus } from '@/common/constants'
import { createDebugLogger } from '@/server/debug'

export default class InfluxWriter {
  private readonly writeApi: ReturnType<InfluxDB['getWriteApi']>
  private readonly url: string
  private readonly token: string
  private readonly org: string
  private readonly bucket: string
  private readonly debug: ReturnType<typeof createDebugLogger>

  constructor(url: string, token: string, org: string, bucket: string) {
    this.url = url
    this.token = token
    this.org = org
    this.bucket = bucket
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
      // The ping doesn't use the token. An empty write checks the token, the org and the bucket, and stores
      // nothing: InfluxDB answers 401 (wrong token), 403 (can't write), 404 (no such org or bucket) or 204.
      // WriteApi sends nothing when there is nothing to write, so this goes through the client's transport.
      const query = new URLSearchParams({ org: this.org, bucket: this.bucket, precision: 's' })
      await influx.transport.request(`/api/v2/write?${query}`, '', {
        method: 'POST',
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      })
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

    for (const [key, { value }] of Object.entries(device.vars)) {
      if (typeof value === 'number') {
        if (this.writeField(device, key, value, timestamp)) floatFieldCount++
      } else if (typeof value === 'string') {
        if (this.writeField(device, key, value, timestamp)) stringFieldCount++
      }
    }

    this.debug.debug('Device data write completed', {
      device: device.name,
      floatFields: floatFieldCount,
      stringFields: stringFieldCount,
    })
  }

  // One point per field: InfluxDB rejects a point whole when any of its fields changes type, so a
  // shared point would lose every reading of the sample, not just the conflicting one.
  private writeField(device: DEVICE, key: string, value: number | string, timestamp?: Date | number): boolean {
    const point = new Point(device.name).tag('description', device.description).tag('server', device.server) // Server tag for multi-server disambiguation

    if (typeof value === 'number') {
      point.floatField(key, value)
    } else {
      point.stringField(key, value)
    }

    if (timestamp) {
      point.timestamp(timestamp)
    }

    try {
      this.writeApi.writePoint(point)
      return true
    } catch (e) {
      this.debug.error('Failed to write field', {
        device: device.name,
        field: key,
        error: e instanceof Error ? e.message : String(e),
      })
      console.error(`Failed to write field ${key} for device ${device.name}:`, e)
      return false
    }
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
// For more than a day. A year of readings every 10 s takes about 1.5 s on a fast machine. This leaves room for
// slower ones, and is still far below the 5 minutes after which the charts ask again.
const LONG_HISTORY_TIMEOUT_MS = 15000
const DAY_MINUTES = 1440

type SeriesRow = { _time: string; _field: ChartField; description?: string }

type HistoryRow =
  | { result: 'readings'; _time: string; _field: ChartField; _value: number | null }
  | { result: 'status'; _time: string; _value: string }

type HistoryQuery = {
  device: string // UPS name: the measurement InfluxWriter writes to
  server: string // the device's `server`, as InfluxWriter tags it
  rangeMinutes: number // 0: everything that is stored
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
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly org: string,
    private readonly bucket: string,
    private readonly timeoutMs?: number
  ) {}

  async getChartHistory({ device, server, rangeMinutes, writeIntervalSeconds }: HistoryQuery): Promise<ChartHistory> {
    const isLong = rangeMinutes === 0 || rangeMinutes > DAY_MINUTES
    const timeoutMs = this.timeoutMs ?? (isLong ? LONG_HISTORY_TIMEOUT_MS : HISTORY_TIMEOUT_MS)
    const deadline = Date.now() + timeoutMs

    // The flux template escapes the values. These queries only use what InfluxDB runs inside its storage engine:
    // anything else, types.isType() or group() before the average included, loads every reading, which takes
    // minutes for a year of them.
    // First the series to read, with their oldest reading. Numbers only: a variable the driver reports as text
    // is stored as text, and averaging it is an error.
    const series = await this.collect<SeriesRow>(
      flux`from(bucket: ${this.bucket})
  |> range(start: ${rangeMinutes === 0 ? fluxExpression('0') : fluxDuration(`-${rangeMinutes}m`)})
  |> filter(fn: (r) => r._measurement == ${device} and r.server == ${server})
  |> filter(fn: (r) => ${fluxExpression(chartFieldFilter)})
  |> filter(fn: (r) => r._value >= 0.0 or r._value < 0.0)
  |> first()`,
      timeoutMs
    )
    if (series.length === 0) return []

    const oldest = Math.min(...series.map(({ _time }) => Date.parse(_time)))
    const minutes = rangeMinutes || Math.max(Math.ceil((Date.now() - oldest) / 60000), 1)
    const window = getHistoryWindowSeconds(minutes, writeIntervalSeconds)
    const seriesFilter = series.map(({ _field, description }) =>
      description
        ? flux`(r._field == ${_field} and r.description == ${description})`
        : flux`(r._field == ${_field} and not exists r.description)`
    )
    // A changed UPS description (a tag) splits a field into several series: the second mean() merges them.
    // Statuses can't be averaged. Keeping only the on-battery ones means that an outage shorter than
    // a window still marks it. One query for both, so that their windows start at the same times.
    const query = flux`from(bucket: ${this.bucket})
  |> range(start: ${fluxDuration(`-${minutes}m`)})
  |> filter(fn: (r) => r._measurement == ${device} and r.server == ${server})
  |> filter(fn: (r) => ${fluxExpression(seriesFilter.join(' or '))})
  |> aggregateWindow(every: ${fluxDuration(`${window}s`)}, fn: mean, createEmpty: true, timeSrc: "_start")
  |> group(columns: ["_field", "_time"])
  |> mean()
  |> group(columns: ["_field"])
  |> yield(name: "readings")
from(bucket: ${this.bucket})
  |> range(start: ${fluxDuration(`-${minutes}m`)})
  |> filter(fn: (r) => r._measurement == ${device} and r.server == ${server})
  |> filter(fn: (r) => r._field == "ups.status")
  |> filter(fn: (r) => r._value =~ /(^| )OB( |$)/)
  |> aggregateWindow(every: ${fluxDuration(`${window}s`)}, fn: last, createEmpty: false, timeSrc: "_start")
  |> keep(columns: ["_time", "_value"])
  |> yield(name: "status")`

    return toChartHistory(await this.collect<HistoryRow>(query, deadline - Date.now()))
  }

  /** Rejects when the bucket doesn't exist or the token can't read it. An empty bucket is fine. */
  async testRead(): Promise<void> {
    const query = flux`from(bucket: ${this.bucket}) |> range(start: -1m) |> limit(n: 1)`
    await this.collect(query)
  }

  // The client's own timeout only covers an idle connection, not a slow answer. On timeout the request is
  // aborted, so it doesn't keep a connection busy in the background. The query API takes no abort signal,
  // but the client passes its transport options to every request, so each query gets its own client.
  private collect<T>(query: ParameterizedQuery, timeoutMs = HISTORY_TIMEOUT_MS): Promise<Array<T>> {
    const controller = new AbortController()
    const { url, token, org } = this
    const queryApi = new InfluxDB({
      url,
      token,
      timeout: timeoutMs,
      transportOptions: { signal: controller.signal },
    }).getQueryApi(org)
    return new Promise((resolve, reject) => {
      const rows: Array<T> = []
      const timer = setTimeout(() => {
        reject(new Error(`InfluxDB query took over ${timeoutMs} ms`))
        controller.abort()
      }, timeoutMs)
      queryApi.queryRows(query, {
        next: (values, tableMeta) => void rows.push(tableMeta.toObject(values) as T),
        error: (error) => {
          clearTimeout(timer)
          reject(error)
        },
        complete: () => {
          clearTimeout(timer)
          resolve(rows)
        },
      })
    })
  }
}

function toChartHistory(rows: Array<HistoryRow>): ChartHistory {
  const byTime = new Map<number, ChartHistory[number]>()
  const statuses = new Map<number, string>()
  for (const historyRow of rows) {
    const time = Date.parse(historyRow._time)
    if (historyRow.result === 'status') {
      statuses.set(time, historyRow._value)
      continue
    }
    const { _field, _value } = historyRow
    let row = byTime.get(time)
    if (!row) {
      row = { time, values: {} }
      byTime.set(time, row)
    }
    row.values[_field] = _value === null ? null : Math.round(_value * 100) / 100
  }
  for (const [time, status] of statuses) {
    const row = byTime.get(time)
    if (row) row.status = status
  }
  const history = [...byTime.values()].sort((a, b) => a.time - b.time)

  // Not gaps: the time before the first reading, and the last period, which is still filling up
  const hasReadings = ({ values }: ChartHistory[number]) => Object.values(values).some((value) => value !== null)
  const last = history.at(-1)
  if (last && !hasReadings(last)) history.pop()
  const first = history.findIndex(hasReadings)
  return first === -1 ? [] : history.slice(first)
}
