/**
 * The InfluxDB client build that the server uses, not the browser one that jsdom selects:
 * @jest-environment-options {"customExportConditions": ["node"]}
 */
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http'
import { AddressInfo } from 'node:net'
import { getHistoryWindowSeconds, InfluxReader } from '@/server/influxdb'

// The real client against a local HTTP server: escaping, CSV parsing and timeouts are the real ones.
let server: Server
let url: string
let requests: Array<{ url?: string; authorization?: string; query: string }>
let respond: (response: ServerResponse, query: string) => void

const HEADER = [
  '#datatype,string,long,dateTime:RFC3339,double,string',
  '#group,false,false,false,false,true',
  '#default,readings,,,,',
  ',result,table,_time,_value,_field',
]

const csv = (rows: Array<[time: string, value: number | '', field: string]>) =>
  [...HEADER, ...rows.map(([time, value, field]) => `,,0,2026-01-01T${time}Z,${value},${field}`), ''].join('\r\n')

const statusCsv = (rows: Array<[time: string, status: string]>) =>
  [
    '#datatype,string,long,dateTime:RFC3339,string',
    '#group,false,false,false,false',
    '#default,status,,,',
    ',result,table,_time,_value',
    ...rows.map(([time, status]) => `,,0,2026-01-01T${time}Z,${status}`),
    '',
  ].join('\r\n')

// The first query's answer: the oldest reading of each series
type Series = [time: string, field: string, description: string]
const seriesCsv = (series: Series[]) =>
  [
    '#datatype,string,long,dateTime:RFC3339,double,string,string',
    '#group,false,false,false,false,true,true',
    '#default,_result,,,,,',
    ',result,table,_time,_value,_field,description',
    ...series.map(([time, field, description], table) => `,,${table},${time},1,${field},${description}`),
    '',
  ].join('\r\n')

const at = (time: string) => Date.parse(`2026-01-01T${time}Z`)

const answer = (
  rows: Parameters<typeof csv>[0],
  statuses: Parameters<typeof statusCsv>[0] = [],
  series: Series[] = [['2026-01-01T00:00:00Z', 'input.voltage', 'Rack']]
) => {
  const body = statuses.length > 0 ? `${csv(rows)}\r\n${statusCsv(statuses)}` : csv(rows)
  respond = (response, query) =>
    response
      .writeHead(200, { 'content-type': 'text/csv; charset=utf-8' })
      .end(query.includes('|> first()') ? seriesCsv(series) : body)
}

beforeAll(async () => {
  server = createServer((request: IncomingMessage, response) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      const { query } = JSON.parse(body)
      requests.push({ url: request.url, authorization: request.headers.authorization, query })
      respond(response, query)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

beforeEach(() => {
  requests = []
  answer([])
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
})

const read = (options = {}, timeoutMs?: number) =>
  new InfluxReader(url, 'my-token', 'my-org', 'my-bucket', timeoutMs).getChartHistory({
    device: 'ups',
    server: 'nut.example.lan:3493',
    rangeMinutes: 60,
    writeIntervalSeconds: 10,
    ...options,
  })

describe('getHistoryWindowSeconds', () => {
  it.each([
    ['24 h: about 300 points', 1440, 10, 288],
    ['1 h: two write intervals, longer than 1/300 of the range', 60, 10, 20],
    ['1 min', 1, 10, 20],
    ['a slow export', 60, 300, 600],
    ['a fast export over a long range', 1440, 1, 288],
  ])('%s', (_, rangeMinutes, writeInterval, expected) => {
    expect(getHistoryWindowSeconds(rangeMinutes, writeInterval)).toBe(expected)
  })
})

describe('InfluxReader', () => {
  it('looks up the numeric series of one device on one server, then averages those', async () => {
    answer(
      [],
      [],
      [
        ['2026-01-01T00:00:00Z', 'input.voltage', 'Rack'],
        ['2026-01-01T06:00:00Z', 'input.voltage', 'Closet'],
        ['2026-01-01T00:00:00Z', 'ups.load', ''],
      ]
    )
    await read({ rangeMinutes: 1440 })

    expect(requests).toHaveLength(2)
    for (const { url, authorization, query } of requests) {
      expect(url).toContain('/api/v2/query?org=my-org')
      expect(authorization).toBe('Token my-token')
      expect(query).toContain('from(bucket: "my-bucket")')
      expect(query).toContain('range(start: duration(v: "-1440m"))')
      expect(query).toContain('r._measurement == "ups" and r.server == "nut.example.lan:3493"')
    }
    const [series, readings] = requests.map(({ query }) => query)
    expect(series).toContain('r._field == "input.voltage" or r._field == "output.voltage"')
    expect(series).toContain('r._value >= 0.0 or r._value < 0.0')
    expect(readings).toContain(
      'filter(fn: (r) => (r._field == "input.voltage" and r.description == "Rack") or ' +
        '(r._field == "input.voltage" and r.description == "Closet") or ' +
        '(r._field == "ups.load" and not exists r.description))'
    )
    expect(readings).toContain('aggregateWindow(every: duration(v: "288s"), fn: mean, createEmpty: true')
    expect(readings).toContain('r._field == "ups.status"')
    expect(readings).toContain('r._value =~ /(^| )OB( |$)/')
    expect(readings).toContain('aggregateWindow(every: duration(v: "288s"), fn: last, createEmpty: false')
  })

  it('reads everything since the oldest reading for "all"', async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
    answer(
      [],
      [],
      [
        [daysAgo(10), 'ups.load', 'Rack'],
        [daysAgo(100), 'input.voltage', 'Rack'],
      ]
    )
    await read({ rangeMinutes: 0 })

    const [series, readings] = requests.map(({ query }) => query)
    expect(series).toContain('range(start: 0)')
    // 100 days, or a minute more when the clock ticks in between
    expect(readings).toMatch(/range\(start: duration\(v: "-14400[01]m"\)\)/)
    expect(readings).toMatch(/aggregateWindow\(every: duration\(v: "2880[01]s"\), fn: mean/)
  })

  it('escapes names, so they cannot change the query', async () => {
    answer([], [], [['2026-01-01T00:00:00Z', 'input.voltage', 'x) or true or (${1}']])
    await read({ device: 'ups") |> drop(columns: ["x"]) //', server: String.raw`a\" or true or "${'${1}'}` })

    expect(requests).toHaveLength(2)
    for (const { query } of requests) {
      expect(query).toContain(String.raw`r._measurement == "ups\") |> drop(columns: [\"x\"]) //"`)
      expect(query).toContain(String.raw`r.server == "a\\\" or true or \"\${1}"`)
    }
    expect(requests[1].query).toContain(String.raw`r.description == "x) or true or (\${1}"`)
  })

  it('returns one row per period with every field, in time order, keeping gaps', async () => {
    answer([
      ['00:00:40', 122, 'input.voltage'],
      ['00:00:00', 120.33333, 'input.voltage'],
      ['00:00:20', '', 'input.voltage'],
      ['00:00:00', '', 'ups.realpower'],
      ['00:00:20', '', 'ups.realpower'],
      ['00:00:40', 300.5, 'ups.realpower'],
    ])

    expect(await read()).toEqual([
      { time: at('00:00:00'), values: { 'input.voltage': 120.33, 'ups.realpower': null } },
      { time: at('00:00:20'), values: { 'input.voltage': null, 'ups.realpower': null } },
      { time: at('00:00:40'), values: { 'input.voltage': 122, 'ups.realpower': 300.5 } },
    ])
  })

  it('adds the on-battery status to the periods that have one', async () => {
    answer(
      [
        ['00:00:00', 230, 'input.voltage'],
        ['00:00:20', 0, 'input.voltage'],
        ['00:00:40', 230, 'input.voltage'],
      ],
      [['00:00:20', 'OB DISCHRG']]
    )

    expect(await read()).toEqual([
      { time: at('00:00:00'), values: { 'input.voltage': 230 } },
      { time: at('00:00:20'), values: { 'input.voltage': 0 }, status: 'OB DISCHRG' },
      { time: at('00:00:40'), values: { 'input.voltage': 230 } },
    ])
  })

  it('does not report the time before the first reading, or the unfinished last period, as gaps', async () => {
    answer([
      ['00:00:00', '', 'input.voltage'],
      ['00:00:20', '', 'input.voltage'],
      ['00:00:40', 0, 'input.voltage'],
      ['00:01:00', '', 'input.voltage'],
      ['00:01:20', '', 'input.voltage'],
    ])

    // One empty period at the end is the unfinished one; the one before it is a real gap.
    expect(await read()).toEqual([
      { time: at('00:00:40'), values: { 'input.voltage': 0 } },
      { time: at('00:01:00'), values: { 'input.voltage': null } },
    ])
  })

  it('returns nothing when every period is empty', async () => {
    answer([
      ['00:00:00', '', 'input.voltage'],
      ['00:00:20', '', 'input.voltage'],
    ])
    expect(await read()).toEqual([])
  })

  it('returns nothing when there is no data', async () => {
    respond = (response) => response.writeHead(200, { 'content-type': 'text/csv' }).end('\r\n')
    expect(await read()).toEqual([])
    expect(await read({ rangeMinutes: 0 })).toEqual([])
  })

  it('rejects when InfluxDB refuses the query', async () => {
    respond = (response) =>
      response
        .writeHead(401, { 'content-type': 'application/json' })
        .end('{"code":"unauthorized","message":"unauthorized access"}')
    await expect(read()).rejects.toThrow('unauthorized access')
  })

  it('tests that the bucket can be read, even when it is empty', async () => {
    await new InfluxReader(url, 'my-token', 'my-org', 'my "bucket"').testRead()
    expect(requests[0].query).toContain(String.raw`from(bucket: "my \"bucket\"")`)

    respond = (response) =>
      response
        .writeHead(404, { 'content-type': 'application/json' })
        .end('{"code":"not found","message":"could not find bucket"}')
    await expect(new InfluxReader(url, 'write-only', 'my-org', 'my-bucket').testRead()).rejects.toThrow(
      'could not find bucket'
    )
  })

  it.each([
    ['24 h', 1440, 3000],
    ['7 days', 10080, 15000],
    ['all', 0, 15000],
  ])('waits longer for more than a day: %s', async (_, rangeMinutes, limit) => {
    const setTimer = jest.spyOn(globalThis, 'setTimeout')
    await read({ rangeMinutes })
    expect(setTimer).toHaveBeenCalledWith(expect.any(Function), limit)
    setTimer.mockRestore()
  })

  it('gives up on an answer that keeps trickling in, and cancels the request', async () => {
    let timer: ReturnType<typeof setInterval> | undefined
    let cancelled!: Promise<void>
    respond = (response) => {
      cancelled = new Promise((resolve) => response.on('close', () => resolve()))
      response.writeHead(200, { 'content-type': 'text/csv' })
      timer = setInterval(() => response.write('#'), 20)
    }
    try {
      await expect(read({}, 200)).rejects.toThrow('InfluxDB query took over 200 ms')
      // The client closes the connection, rather than leaving the request running
      await cancelled
    } finally {
      clearInterval(timer)
      server.closeAllConnections()
    }
  })
})
