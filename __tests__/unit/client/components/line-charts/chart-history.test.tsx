import React from 'react'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { QueryClient } from '@tanstack/react-query'
import ChartsContainer from '@/client/components/line-charts/charts-container'
import LineChartBase from '@/client/components/line-charts/line-chart-base'
import type { StatusSpan } from '@/client/components/line-charts/utils/status-spans'
import { useTimeRange } from '@/client/context/time-range'
import { ChartHistory, ChartHistoryResult, DeviceData } from '@/common/types'
import { renderWithProviders } from '../../../../utils/test-utils'

// The real provider, hook and charts; only the drawing is replaced, to look at the points it gets.
jest.mock('@/client/components/line-charts/line-chart-base', () => jest.fn(() => null))

type ChartPoint = { time: Date } & Record<string, number | null | undefined | Date>

const NOW = Date.parse('2026-01-01T12:00:00Z')
const MINUTE = 60 * 1000

const minutesFromNow = (time: Date) => Math.round((time.getTime() - NOW) / MINUTE)

const lastProps = (id: string) => {
  const calls = (LineChartBase as unknown as jest.Mock).mock.calls.filter(([props]) => props.id === id)
  return calls.at(-1)![0]
}
const chart = (id: string) => lastProps(id).data as ChartPoint[]
// [whole minutes from NOW, value] for one line of a chart
const line = (id: string, key: string) => chart(id).map((point) => [minutesFromNow(point.time), point[key]])

// [kind, from, to] in whole minutes from NOW for each shaded period of a chart
const shaded = (id: string) =>
  lastProps(id).statusSpans.map(({ kind, x1, x2 }: StatusSpan) => [kind, minutesFromNow(x1), minutesFromNow(x2)])

const row = (minutes: number, values: ChartHistory[number]['values'], status?: string) => ({
  time: NOW + minutes * MINUTE,
  values,
  status,
})
// Answers when called, so the server's clock is right; serverAhead: how far it is from the browser's
const ok =
  (history: ChartHistory, serverAhead = 0) =>
  async (): Promise<ChartHistoryResult> => ({ status: 'ok', history, now: Date.now() + serverAhead })

const deviceData = (values: Record<string, number | string>, id = 'ups'): DeviceData => ({
  device: {
    id,
    name: id.split('~').at(-1)!,
    server: 'nut.example.lan:3493',
    description: '',
    vars: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value }])),
    rwVars: [],
    commands: [],
    clients: [],
  },
  commandTarget: { host: 'nut.example.lan', port: 3493, name: 'ups' },
  updated: new Date(),
})

const getHistory = jest.fn<Promise<ChartHistoryResult>, unknown[]>()

function RangeControl() {
  const { setTimeRange } = useTimeRange()
  return <button onClick={() => setTimeRange(60)}>1 hour</button>
}

const charts = (data: DeviceData) => (
  <>
    <RangeControl />
    <ChartsContainer vars={data.device.vars} data={data} name={data.device.name} getChartHistoryAction={getHistory} />
  </>
)

// The second step delivers the results of requests that a timer started in the first
const flush = async (ms = 0) => {
  await act(async () => void (await jest.advanceTimersByTimeAsync(ms)))
  await act(async () => void (await jest.advanceTimersByTimeAsync(5)))
}

const show = async (data: DeviceData, settings: object = { INFLUX_READ_HISTORY: true }) => {
  const result = renderWithProviders(charts(data), { queryClient: new QueryClient(), settings })
  await flush()
  return {
    refresh: async (next: DeviceData) => {
      await result.rerender(charts(next))
      await flush()
    },
  }
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW })
  localStorage.clear()
  ;(LineChartBase as unknown as jest.Mock).mockClear()
  getHistory.mockReset()
})

afterEach(() => jest.useRealTimers())

const WATTS = ['watts-chart', 'realpower'] as const

describe('chart history', () => {
  it('asks for nothing when the option is off, and shows live points only', async () => {
    const { refresh } = await show(deviceData({ 'ups.realpower': 300 }), {})
    await flush(MINUTE)
    await refresh(deviceData({ 'ups.realpower': 310 }))
    await flush(30 * MINUTE)

    expect(getHistory).not.toHaveBeenCalled()
    expect(line(...WATTS)).toEqual([
      [0, 300],
      [1, 310],
    ])
    expect(screen.queryByTestId('chart-history-unavailable')).not.toBeInTheDocument()
  })

  it('shows no history once the option is turned off, even if it was loaded before', async () => {
    getHistory.mockImplementation(ok([row(-2, { 'ups.realpower': 280 }), row(-1, { 'ups.realpower': 290 })]))
    const queryClient = new QueryClient()
    const first = renderWithProviders(charts(deviceData({ 'ups.realpower': 300 })), {
      queryClient,
      settings: { INFLUX_READ_HISTORY: true },
    })
    await flush()
    expect(line(...WATTS)).toEqual([
      [-2, 280],
      [-1, 290],
      [0, 300],
    ])
    first.unmount()

    // Same page cache, as after changing the setting and coming back to the UPS
    renderWithProviders(charts(deviceData({ 'ups.realpower': 310 })), { queryClient, settings: {} })
    await flush()
    expect(getHistory).toHaveBeenCalledTimes(1)
    expect(line(...WATTS)).toEqual([[0, 310]])
  })

  it('shows the history, gaps included, before the live points', async () => {
    getHistory.mockImplementation(
      ok([row(-3, { 'ups.realpower': 280 }), row(-2, { 'ups.realpower': null }), row(-1, { 'ups.realpower': 290 })])
    )
    const { refresh } = await show(deviceData({ 'ups.realpower': 300 }))
    await flush(MINUTE)
    await refresh(deviceData({ 'ups.realpower': 310 }))

    expect(getHistory).toHaveBeenCalledTimes(1)
    expect(getHistory).toHaveBeenCalledWith('ups', 0, { host: 'nut.example.lan', port: 3493 })
    expect(line(...WATTS)).toEqual([
      [-3, 280],
      [-2, null],
      [-1, 290],
      [0, 300],
      [1, 310],
    ])
  })

  it('keeps two lines aligned when one has a shorter history', async () => {
    getHistory.mockImplementation(
      ok([
        row(-3, { 'input.voltage': 118, 'output.voltage': null }),
        row(-2, { 'input.voltage': 119 }),
        row(-1, { 'input.voltage': 120, 'output.voltage': 121 }),
      ])
    )
    await show(deviceData({ 'input.voltage': 122, 'output.voltage': 123 }))

    expect(line('volts-chart', 'inputVoltage')).toEqual([
      [-3, 118],
      [-2, 119],
      [-1, 120],
      [0, 122],
    ])
    expect(line('volts-chart', 'outputVoltage')).toEqual([
      [-3, null],
      [-2, null],
      [-1, 121],
      [0, 123],
    ])
  })

  it('keeps gaps when temperatures are converted', async () => {
    getHistory.mockImplementation(
      ok([row(-2, { 'battery.temperature': 20 }), row(-1, { 'battery.temperature': null })])
    )
    await show(deviceData({ 'battery.temperature': 25 }), { INFLUX_READ_HISTORY: true, TEMPERATURE_UNIT: 'fahrenheit' })

    expect(line('temperature-chart', 'batteryTemperature')).toEqual([
      [-2, 68],
      [-1, null],
      [0, 77],
    ])
  })

  it('shows the history of the load', async () => {
    getHistory.mockImplementation(ok([row(-2, { 'ups.load': 40 }), row(-1, { 'ups.load': 41 })]))
    await show(deviceData({ 'ups.load': 42 }))

    expect(line('load-chart', 'load')).toEqual([
      [-2, 40],
      [-1, 41],
      [0, 42],
    ])
  })

  it('shades outages in the history on every chart, and one that is still going on up to the live points', async () => {
    const values = { 'input.voltage': 0, 'battery.temperature': 20, 'ups.realpower': 1, 'ups.power': 1, 'ups.load': 1 }
    getHistory.mockImplementation(
      ok([
        row(-6, values),
        row(-5, values, 'OB DISCHRG'),
        row(-4, values, 'OB DISCHRG LB'),
        row(-3, values),
        row(-2, values),
        row(-1, values, 'OB DISCHRG'),
      ])
    )
    await show(deviceData({ ...values, 'ups.status': 'OB DISCHRG' }))

    for (const id of ['volts-chart', 'temperature-chart', 'watts-chart', 'volt-amps-chart', 'load-chart']) {
      expect(shaded(id)).toEqual([
        ['OB', -5, -4],
        ['LB', -4, -3],
        ['OB', -1, 0],
      ])
    }
  })

  it("puts the history on the browser's clock when the server's is different", async () => {
    const serverAhead = 10 * MINUTE
    getHistory.mockImplementation(ok([row(-1 + 10, { 'ups.realpower': 290 })], serverAhead))
    await show(deviceData({ 'ups.realpower': 300 }))

    expect(line(...WATTS)).toEqual([
      [-1, 290],
      [0, 300],
    ])
  })

  it('loads the history of a newly selected time range, showing the current one meanwhile', async () => {
    getHistory.mockImplementationOnce(ok([row(-120, { 'ups.realpower': 270 }), row(-1, { 'ups.realpower': 290 })]))
    await show(deviceData({ 'ups.realpower': 300 }))

    let answer!: (result: ChartHistoryResult) => void
    getHistory.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    fireEvent.click(screen.getByText('1 hour'))
    await flush()
    expect(getHistory).toHaveBeenLastCalledWith('ups', 60, expect.anything())
    expect(line(...WATTS)).toEqual([
      [-1, 290],
      [0, 300],
    ])

    answer(await ok([row(-30, { 'ups.realpower': 285 }), row(-1, { 'ups.realpower': 291 })])())
    await flush()
    expect(line(...WATTS)).toEqual([
      [-30, 285],
      [-1, 291],
      [0, 300],
    ])
  })

  it('moves the history forward every 5 minutes and drops the live points it covers', async () => {
    getHistory.mockImplementationOnce(ok([row(-1, { 'ups.realpower': 290 })]))
    const { refresh } = await show(deviceData({ 'ups.realpower': 300 }))
    await flush(4 * MINUTE)
    await refresh(deviceData({ 'ups.realpower': 340 }))

    getHistory.mockImplementationOnce(ok([row(-1, { 'ups.realpower': 290 }), row(3, { 'ups.realpower': 330 })]))
    await flush(MINUTE)
    expect(getHistory).toHaveBeenCalledTimes(2)
    const expected = [
      [-1, 290],
      [3, 330],
      [4, 340],
    ]
    expect(line(...WATTS)).toEqual(expected)

    // Dropped for good, not just hidden: they don't return when the history ends earlier.
    getHistory.mockImplementationOnce(ok([row(-1, { 'ups.realpower': 290 })]))
    await flush(5 * MINUTE)
    expect(line(...WATTS)).toEqual([
      [-1, 290],
      [4, 340],
    ])
  })

  it('shows live points and a note when the history is unavailable', async () => {
    getHistory.mockResolvedValue({ status: 'unavailable' })
    await show(deviceData({ 'ups.realpower': 300 }))

    expect(screen.getByTestId('chart-history-unavailable')).toBeInTheDocument()
    expect(line(...WATTS)).toEqual([[0, 300]])
    expect(getHistory).toHaveBeenCalledTimes(1)
  })

  it('keeps the loaded history when a later load fails, and recovers', async () => {
    getHistory.mockImplementationOnce(ok([row(-1, { 'ups.realpower': 290 })]))
    await show(deviceData({ 'ups.realpower': 300 }))

    getHistory.mockRejectedValueOnce(new Error('network'))
    await flush(5 * MINUTE)
    expect(screen.getByTestId('chart-history-unavailable')).toBeInTheDocument()
    expect(line(...WATTS)).toEqual([
      [-1, 290],
      [0, 300],
    ])

    getHistory.mockImplementationOnce(ok([row(-1, { 'ups.realpower': 290 })]))
    await flush(5 * MINUTE)
    expect(screen.queryByTestId('chart-history-unavailable')).not.toBeInTheDocument()
  })

  it('shows no note when InfluxDB is not configured', async () => {
    getHistory.mockResolvedValue({ status: 'disabled' })
    await show(deviceData({ 'ups.realpower': 300 }))
    expect(screen.queryByTestId('chart-history-unavailable')).not.toBeInTheDocument()
    expect(line(...WATTS)).toEqual([[0, 300]])
  })

  it('never shows the history of the previous device', async () => {
    getHistory.mockImplementationOnce(ok([row(-1, { 'ups.realpower': 290 })]))
    const { refresh } = await show(deviceData({ 'ups.realpower': 300 }))

    getHistory.mockReturnValue(new Promise(() => {}))
    await refresh(deviceData({ 'ups.realpower': 50 }, 'other'))
    await waitFor(() => expect(line(...WATTS)).toEqual([[0, 50]]))
  })

  it('never mixes live points between two servers with a device of the same name', async () => {
    getHistory.mockImplementationOnce(ok([row(-1, { 'ups.realpower': 290 })]))
    const { refresh } = await show(deviceData({ 'ups.realpower': 300 }, 'server1~ups'))

    getHistory.mockReturnValue(new Promise(() => {}))
    await refresh(deviceData({ 'ups.realpower': 50 }, 'server2~ups'))
    await waitFor(() => expect(line(...WATTS)).toEqual([[0, 50]]))
  })
})
