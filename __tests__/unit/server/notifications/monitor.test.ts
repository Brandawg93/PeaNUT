import { Nut } from '@/server/nut'
import { NotificationMonitor } from '@/server/notifications/monitor'
import { sendNtfy } from '@/server/notifications/ntfy'

jest.mock('@/server/nut')
jest.mock('@/server/notifications/ntfy')

const servers = [
  { HOST: 'primary', PORT: 3493, NAME: 'Main rack' },
  { HOST: 'secondary', PORT: 3493 },
]
const ntfy = { url: 'https://ntfy.sh/', topic: 'power', authMethod: 'token', credential: 'example-token' }
const settings = { enabled: true, ntfy }
const ups = { name: 'ups', description: '', vars: {}, rwVars: [], commands: [], clients: [] }

describe('NotificationMonitor', () => {
  let monitor: NotificationMonitor
  let primary: { online: boolean; status?: string; runtime?: string }
  let secondary: typeof primary
  let consoleError: jest.SpyInstance
  let consoleLog: jest.SpyInstance

  beforeEach(() => {
    monitor = new NotificationMonitor()
    primary = { online: true, status: 'OL', runtime: '900' }
    secondary = { ...primary }
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
    consoleLog = jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.mocked(Nut).mockImplementation((host) => {
      const state = host === 'primary' ? primary : secondary
      return {
        async getDevices() {
          if (!state.online) throw new Error('Cannot reach NUT')
          return [ups]
        },
        async getVar(variable: string) {
          const value = variable === 'ups.status' ? state.status : state.runtime
          if (value === undefined) throw new Error('Variable unavailable')
          return value
        },
      } as unknown as Nut
    })
  })

  afterEach(() => {
    consoleError.mockRestore()
    consoleLog.mockRestore()
  })

  test('sends each power transition once and keeps same-named UPSs independent', async () => {
    await monitor.poll(settings, servers)
    primary.status = 'OB DISCHRG'
    await monitor.poll(settings, servers)
    await monitor.poll(settings, servers)
    primary.status = undefined
    await monitor.poll(settings, servers)
    primary.status = 'OL CHRG'
    await monitor.poll(settings, servers)
    expect(jest.mocked(sendNtfy).mock.calls.map(([, event]) => event)).toEqual([
      { title: 'UPS on battery', message: 'ups on Main rack (primary:3493)' },
      { title: 'UPS power restored', message: 'ups on Main rack (primary:3493)' },
    ])
  })

  test('alerts below the runtime threshold once per battery outage and tolerates a missing reading', async () => {
    primary.status = 'OB'
    primary.runtime = undefined
    const config = { ...settings, power: false, lowRuntimeMinutes: 5 }
    await monitor.poll(config, servers)
    primary.runtime = '300'
    await monitor.poll(config, servers)
    expect(sendNtfy).not.toHaveBeenCalled()
    primary.runtime = '299'
    await monitor.poll(config, servers)
    primary.runtime = '400'
    await monitor.poll(config, servers)
    primary.runtime = '0'
    await monitor.poll(config, servers)
    expect(sendNtfy).toHaveBeenCalledTimes(1)
    primary.status = 'OL'
    await monitor.poll(config, servers)
    primary.status = 'OB'
    await monitor.poll(config, servers)
    expect(sendNtfy).toHaveBeenLastCalledWith(
      expect.any(Object),
      expect.objectContaining({ title: 'UPS battery runtime low', message: expect.stringContaining('0 seconds') })
    )
    expect(sendNtfy).toHaveBeenCalledTimes(2)
  })

  test('handles server failure and recovery while continuing alerts from another server', async () => {
    await monitor.poll(settings, servers)
    primary.online = false
    jest.mocked(sendNtfy).mockRejectedValueOnce(new Error('example-token'))
    await monitor.poll(settings, servers)
    secondary.status = 'OB'
    await monitor.poll(settings, servers)
    primary.online = true
    await monitor.poll(settings, servers)
    expect(jest.mocked(sendNtfy).mock.calls.map(([, event]) => event.title)).toEqual([
      'NUT server unreachable',
      'UPS on battery',
      'NUT server reachable again',
    ])
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('ntfy could not deliver'))
    expect(consoleError.mock.calls.flat().join(' ')).not.toContain('example-token')
  })

  test('sends alerts for one server in order even when the first delivery fails', async () => {
    primary.status = 'OB'
    primary.runtime = '180'
    const started = Promise.withResolvers<void>()
    const firstDelivery = Promise.withResolvers<void>()
    jest.mocked(sendNtfy).mockImplementationOnce(() => {
      started.resolve()
      return firstDelivery.promise
    })

    const poll = monitor.poll(settings, servers)
    await started.promise
    try {
      expect(sendNtfy).toHaveBeenCalledTimes(1)
    } finally {
      firstDelivery.reject(new Error('Delivery failed'))
      await poll
    }

    expect(jest.mocked(sendNtfy).mock.calls.map(([, event]) => event.title)).toEqual([
      'UPS on battery',
      'UPS battery runtime low',
    ])
  })

  test('ignores the previously saved destination after the deployment switches ntfy servers', async () => {
    const env = jest.replaceProperty(process, 'env', { ...process.env, NTFY_SERVER_URL: 'https://other.example.test' })
    primary.status = 'OB'

    try {
      await monitor.poll({ ...settings, stdout: true }, servers)
    } finally {
      env.restore()
    }

    expect(sendNtfy).not.toHaveBeenCalled()
    expect(consoleLog).toHaveBeenCalledWith(expect.stringContaining('UPS on battery'))
  })

  test('skips disabled monitoring and allows stdout to work with a broken ntfy destination', async () => {
    await monitor.poll({}, servers)
    expect(Nut).not.toHaveBeenCalled()
    primary.status = 'OB'
    await monitor.poll(
      { enabled: true, stdout: true, ntfy: { ...ntfy, url: 'invalid URL' }, server: 'primary:3493' },
      servers
    )
    expect(Nut).toHaveBeenCalledTimes(1)
    expect(sendNtfy).not.toHaveBeenCalled()
    expect(consoleLog).toHaveBeenCalledWith(expect.stringContaining('UPS on battery'))
    expect(consoleLog.mock.calls.flat().join(' ')).not.toContain('example-token')
  })
})
