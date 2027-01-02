import { getChartHistory } from '@/app/actions'
import { InfluxReader } from '@/server/influxdb'
import { Nut } from '@/server/nut'

const mockSettings: Record<string, unknown> = {}

jest.mock('@/server/settings', () => ({
  YamlSettings: jest.fn().mockImplementation(() => ({ get: (key: string) => mockSettings[key] })),
}))
jest.mock('@/auth', () => ({
  signIn: jest.fn(),
  signOut: jest.fn(),
  auth: jest.fn(async () => ({ user: { name: 'test' } })),
}))
jest.mock('@/server/influxdb', () => ({ __esModule: true, default: jest.fn(), InfluxReader: jest.fn() }))
jest.mock('chokidar', () => ({ watch: () => ({ on: jest.fn() }) }))

const readHistory = jest.fn()
const history = [{ time: 1, values: { 'input.voltage': 120 } }]

beforeEach(() => {
  jest.restoreAllMocks()
  Object.assign(mockSettings, {
    NUT_SERVERS: [
      { HOST: 'nut1', PORT: 3493 },
      { HOST: 'nut2', PORT: 3493, NAME: 'Rack' },
      { HOST: 'nut3', PORT: 3493, DISABLED: true },
    ],
    INFLUX_READ_HISTORY: true,
    INFLUX_HOST: 'http://influxdb:8086',
    INFLUX_TOKEN: 'token',
    INFLUX_ORG: 'org',
    INFLUX_BUCKET: 'bucket',
    INFLUX_INTERVAL: 15,
  })
  readHistory.mockReset().mockResolvedValue(history)
  ;(InfluxReader as unknown as jest.Mock).mockReset().mockImplementation(() => ({ getChartHistory: readHistory }))
  // "ups" is on nut1, "shared" on both
  jest.spyOn(Nut.prototype, 'deviceExists').mockImplementation(async function (this: Nut, name: string) {
    return name === 'shared' || (name === 'ups' && this.getHost() === 'nut1')
  })
})

describe('getChartHistory', () => {
  it.each([
    ['the option is off', { INFLUX_READ_HISTORY: false }],
    ['the option is missing', { INFLUX_READ_HISTORY: undefined }],
    ['the host is missing', { INFLUX_HOST: '' }],
    ['the token is missing', { INFLUX_TOKEN: '' }],
    ['the organization is missing', { INFLUX_ORG: '' }],
    ['the bucket is missing', { INFLUX_BUCKET: '' }],
  ])('does nothing when %s', async (_, settings) => {
    Object.assign(mockSettings, settings)
    expect(await getChartHistory('ups', 60)).toEqual({ status: 'disabled' })
    expect(InfluxReader).not.toHaveBeenCalled()
    expect(Nut.prototype.deviceExists).not.toHaveBeenCalled()
  })

  it('reads the history of a device', async () => {
    expect(await getChartHistory('ups', 60)).toEqual({ status: 'ok', history, now: expect.any(Number) })
    expect(InfluxReader).toHaveBeenCalledWith('http://influxdb:8086', 'token', 'org', 'bucket')
    expect(readHistory).toHaveBeenCalledWith({
      device: 'ups',
      server: 'nut1:3493',
      rangeMinutes: 60,
      writeIntervalSeconds: 15,
    })
  })

  it('names the server as the export does: by its alias when it has one', async () => {
    await getChartHistory('Rack~3493~shared', 60)
    expect(readHistory).toHaveBeenCalledWith(expect.objectContaining({ device: 'shared', server: 'Rack' }))
  })

  it('reads from the server the page is showing when several have the same UPS name', async () => {
    await getChartHistory('shared', 60, { host: 'nut2', port: 3493 })
    expect(readHistory).toHaveBeenCalledWith(expect.objectContaining({ device: 'shared', server: 'Rack' }))
  })

  it.each([0, 10080, 43200])('passes on the time range: %d', async (rangeMinutes) => {
    expect(await getChartHistory('ups', rangeMinutes)).toMatchObject({ status: 'ok' })
    expect(readHistory).toHaveBeenCalledWith(expect.objectContaining({ rangeMinutes }))
  })

  it.each([
    ['a range the menu does not offer', () => getChartHistory('ups', 525600)],
    ['a range that is not a number', () => getChartHistory('ups', '60m) |> drop(' as unknown as number)],
    ['an unknown device', () => getChartHistory('nope', 60)],
    ['an unknown device on a known server', () => getChartHistory('nope', 60, { host: 'nut1', port: 3493 })],
    ['a server that is not configured', () => getChartHistory('shared', 60, { host: 'other', port: 3493 })],
    ['a disabled server', () => getChartHistory('shared', 60, { host: 'nut3', port: 3493 })],
  ])('does not query InfluxDB for %s', async (_, request) => {
    expect(await request()).toEqual({ status: 'unavailable' })
    expect(readHistory).not.toHaveBeenCalled()
  })

  it('reports InfluxDB errors as unavailable instead of throwing', async () => {
    readHistory.mockRejectedValue(new Error('InfluxDB query took over 3000 ms'))
    expect(await getChartHistory('ups', 60)).toEqual({ status: 'unavailable' })
  })
})
