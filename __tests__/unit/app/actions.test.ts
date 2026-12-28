import { TextDecoder } from 'node:util'
import { DEVICE, VARS } from '@/common/types'
import { upsStatus } from '@/common/constants'
import { Nut } from '@/server/nut'
import {
  getAllVarDescriptions,
  getDevices,
  testConnection,
  testInfluxConnection,
  saveVar,
  checkSettings,
  getSettings,
  setSettings,
  deleteSettings,
  disconnect,
  getAllCommands,
  runCommand,
  exportSettings,
  importSettings,
  updateServers,
  getDevice,
  authenticate,
} from '@/app/actions'
import { getClientNames } from '@/server/client-names'
import { YamlSettings, SettingsType } from '@/server/settings'
import PromiseSocket from '@/server/promise-socket'
import InfluxWriter, { InfluxReader } from '@/server/influxdb'
import { auth, signIn } from '@/auth'
import { TEST_USERNAME, TEST_PASSWORD, TEST_HOSTNAME, TEST_PORT } from '../../utils/test-constants'
import { AuthError } from 'next-auth'

globalThis.TextDecoder = TextDecoder as any
globalThis.fetch = jest.fn(() => Promise.resolve({})) as jest.Mock

// No real reverse DNS lookups in unit tests
jest.mock('@/server/client-names', () => ({ getClientNames: jest.fn(async () => ({})) }))

// Mock auth
jest.mock('@/auth', () => ({
  signIn: jest.fn(),
  signOut: jest.fn(),
  auth: jest.fn(),
  handlers: {
    GET: jest.fn(),
    POST: jest.fn(),
  },
}))

const vars: VARS = {}

const result: Array<DEVICE> = [
  {
    id: 'foo',
    name: 'foo',
    server: `${TEST_HOSTNAME}:${TEST_PORT}`,
    clients: [],
    commands: [],
    description: 'bar',
    rwVars: ['battery.charge'],
    vars: {},
  },
]

beforeAll(() => {
  ;(auth as jest.Mock).mockResolvedValue({ user: { name: TEST_USERNAME } })
  jest
    .spyOn(Nut.prototype, 'getDevices')
    .mockResolvedValue([
      { name: 'foo', description: 'bar', rwVars: ['battery.charge'], vars: {}, commands: [], clients: [] },
    ])
  jest.spyOn(Nut.prototype, 'getData').mockResolvedValue(vars)
  jest.spyOn(Nut.prototype, 'getRWVars').mockResolvedValue(['battery.charge'])
  jest.spyOn(Nut.prototype, 'getCommands').mockResolvedValue([])
  jest.spyOn(Nut.prototype, 'getClients').mockResolvedValue([])
  jest.spyOn(Nut.prototype, 'getVarDescription').mockResolvedValue('test')
  jest.spyOn(Nut.prototype, 'setVar').mockResolvedValue()
  jest.spyOn(Nut.prototype, 'checkCredentials').mockResolvedValue()
  jest.spyOn(Nut.prototype, 'testConnection').mockResolvedValue('Connection successful')
  jest.spyOn(Nut.prototype, 'getDescription').mockResolvedValue('bar')
  jest.spyOn(PromiseSocket.prototype, 'connect').mockResolvedValue()
  jest.spyOn(PromiseSocket.prototype, 'close').mockResolvedValue()
  jest.spyOn(PromiseSocket.prototype, 'write').mockResolvedValue()
  jest.spyOn(InfluxWriter.prototype, 'testConnection').mockResolvedValue(void 0)
  jest.spyOn(YamlSettings.prototype, 'get').mockImplementation((key: keyof SettingsType) => {
    const settings = {
      NUT_SERVERS: [
        { HOST: TEST_HOSTNAME, PORT: TEST_PORT, USERNAME: TEST_USERNAME, PASSWORD: undefined, DISABLED: false },
      ],
    }
    return settings[key as keyof typeof settings]
  })
  jest.spyOn(YamlSettings.prototype, 'set').mockImplementation(() => true)
  jest.spyOn(YamlSettings.prototype, 'delete').mockImplementation(() => true)
  jest.spyOn(Nut.prototype, 'deviceExists').mockResolvedValue(true)
  jest.spyOn(Nut.prototype, 'runCommand').mockResolvedValue()
  jest.spyOn(YamlSettings.prototype, 'export').mockReturnValue('exported yaml')
  jest.spyOn(YamlSettings.prototype, 'import').mockImplementation()
})

describe('actions', () => {
  it('gets devices', async () => {
    const data = await getDevices()
    expect(data.devices).toEqual(result)
  })

  it('keeps devices in configured server order when responses finish out of order', async () => {
    const firstDevice = { name: 'first-ups', description: '', rwVars: [], vars: {}, commands: [], clients: [] }
    const secondDevice = { name: 'second-ups', description: '', rwVars: [], vars: {}, commands: [], clients: [] }
    ;(YamlSettings.prototype.get as jest.Mock).mockImplementationOnce((key: keyof SettingsType) => {
      const settings = {
        NUT_SERVERS: [
          { NAME: 'First', HOST: 'first', PORT: TEST_PORT, DISABLED: false },
          { NAME: 'Second', HOST: 'second', PORT: TEST_PORT, DISABLED: false },
        ],
      }
      return settings[key as keyof typeof settings]
    })
    ;(Nut.prototype.getDevices as jest.Mock)
      .mockImplementationOnce(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
        return [firstDevice]
      })
      .mockResolvedValueOnce([secondDevice])

    const data = await getDevices()

    expect(data.devices?.map((device) => device.name)).toEqual(['first-ups', 'second-ups'])
  })

  describe.each([
    ['getDevices', async () => (await getDevices()).devices![0]],
    ['getDevice', async () => (await getDevice('foo')).device],
  ] as const)('%s writable variables', (_name, loadDevice) => {
    it('discovers writable variables using the configured credentials', async () => {
      ;(YamlSettings.prototype.get as jest.Mock).mockReturnValueOnce([
        { HOST: TEST_HOSTNAME, PORT: TEST_PORT, USERNAME: TEST_USERNAME, PASSWORD: TEST_PASSWORD },
      ])
      ;(Nut.prototype.getRWVars as jest.Mock).mockImplementationOnce(function (this: Nut) {
        expect(this.getHost()).toBe(TEST_HOSTNAME)
        expect(this.getPort()).toBe(TEST_PORT)
        expect(this.getUsername()).toBe(TEST_USERNAME)
        expect(this.getPassword()).toBe(TEST_PASSWORD)
        return Promise.resolve(['battery.charge'])
      })

      const device = await loadDevice()

      expect(device.rwVars).toEqual(['battery.charge'])
      expect(Nut.prototype.getRWVars).toHaveBeenCalledWith('foo')
    })

    it('skips writable-variable and command discovery for an unreachable device', async () => {
      ;(Nut.prototype.getData as jest.Mock).mockResolvedValueOnce({
        'ups.status': { value: upsStatus.DEVICE_UNREACHABLE },
      })

      const device = await loadDevice()

      expect(device.rwVars).toEqual([])
      expect(device.commands).toEqual([])
      expect(Nut.prototype.getRWVars).not.toHaveBeenCalled()
      expect(Nut.prototype.getCommands).not.toHaveBeenCalled()
    })
  })

  it('gets all var descriptions', async () => {
    const data = await getAllVarDescriptions('ups', ['battery.charge'])
    expect(data?.data?.['battery.charge']).toEqual('test')
  })

  it('tests connection', async () => {
    await expect(testConnection(TEST_HOSTNAME, TEST_PORT)).resolves.toBe('Connection successful')
  })

  it('rejects connection to non-allowed server', async () => {
    await expect(testConnection('malicious.host.com', 3493)).rejects.toThrow('Connection to this server is not allowed')
  })

  it('rejects connection to disabled server', async () => {
    ;(YamlSettings.prototype.get as jest.Mock).mockImplementationOnce((key: keyof SettingsType) => {
      const settings = {
        NUT_SERVERS: [
          { HOST: TEST_HOSTNAME, PORT: TEST_PORT, USERNAME: TEST_USERNAME, PASSWORD: undefined, DISABLED: true },
        ],
      }
      return settings[key as keyof typeof settings]
    })

    await expect(testConnection(TEST_HOSTNAME, TEST_PORT)).rejects.toThrow('Connection to this server is not allowed')
  })

  it('allows connection with different casing in hostname', async () => {
    await expect(testConnection(TEST_HOSTNAME.toUpperCase(), TEST_PORT)).resolves.toBe('Connection successful')
  })

  it('saves variable', async () => {
    const data = await saveVar('ups', 'battery.charge', '100')
    expect(data.error).toBeUndefined()
  })

  it('checks settings', async () => {
    const data = await checkSettings()
    expect(data).toBe(true)
  })

  it('gets settings', async () => {
    const data = await getSettings('NUT_SERVERS')
    expect(data[0].HOST).toBe(TEST_HOSTNAME)
  })

  it('sets settings', async () => {
    await setSettings('INFLUX_INTERVAL', 10)
    expect(YamlSettings.prototype.set).toHaveBeenCalledWith('INFLUX_INTERVAL', 10)
  })

  it('deletes settings', async () => {
    await deleteSettings('INFLUX_INTERVAL')
    expect(YamlSettings.prototype.delete).toHaveBeenCalledWith('INFLUX_INTERVAL')
  })

  it('disconnects', async () => {
    await disconnect()
    expect(YamlSettings.prototype.delete).toHaveBeenCalledWith('NUT_SERVERS')
    expect(YamlSettings.prototype.delete).toHaveBeenCalledWith('INFLUX_HOST')
    expect(YamlSettings.prototype.delete).toHaveBeenCalledWith('INFLUX_TOKEN')
    expect(YamlSettings.prototype.delete).toHaveBeenCalledWith('INFLUX_ORG')
    expect(YamlSettings.prototype.delete).toHaveBeenCalledWith('INFLUX_BUCKET')
  })

  it('tests influx connection', async () => {
    const result = await testInfluxConnection('http://localhost:8086', 'token123', 'myorg', 'mybucket')
    expect(result).toBe(void 0)
    expect(InfluxWriter.prototype.testConnection).toHaveBeenCalled()
  })

  it('tests reading from influx only when asked to', async () => {
    const testRead = jest.spyOn(InfluxReader.prototype, 'testRead').mockRejectedValue(new Error('unauthorized'))
    await testInfluxConnection('http://localhost:8086', 'token123', 'myorg', 'mybucket', false)
    expect(testRead).not.toHaveBeenCalled()
    await expect(testInfluxConnection('http://localhost:8086', 'token123', 'myorg', 'mybucket', true)).rejects.toThrow(
      'unauthorized'
    )
  })

  it('gets all commands for a device', async () => {
    const commands = await getAllCommands('ups')
    expect(commands).toEqual([]) // Empty array since our mock returns empty array
    expect(Nut.prototype.getCommands).toHaveBeenCalledWith('ups')
  })

  it('runs a command on a device', async () => {
    const result = await runCommand('ups', 'test.battery.start')
    expect(result.error).toBeUndefined()
    expect(Nut.prototype.runCommand).toHaveBeenCalledWith('test.battery.start', 'ups')
  })

  it('exports settings', async () => {
    const result = await exportSettings()
    expect(result).toBe('exported yaml')
    expect(YamlSettings.prototype.export).toHaveBeenCalled()
  })

  it('imports settings', async () => {
    const settingsYaml = 'imported yaml'
    await importSettings(settingsYaml)
    expect(YamlSettings.prototype.import).toHaveBeenCalledWith(settingsYaml)
  })

  it('updates servers', async () => {
    const servers = [
      { HOST: TEST_HOSTNAME, PORT: TEST_PORT, USERNAME: TEST_USERNAME, PASSWORD: undefined, DISABLED: false },
      { HOST: 'remote', PORT: TEST_PORT, USERNAME: TEST_USERNAME, PASSWORD: TEST_PASSWORD, DISABLED: true },
    ]
    await updateServers(servers)
    expect(YamlSettings.prototype.set).toHaveBeenCalledWith('NUT_SERVERS', servers)
  })

  it('skips disabled servers when getting devices', async () => {
    ;(YamlSettings.prototype.get as jest.Mock).mockImplementationOnce((key: keyof SettingsType) => {
      const settings = {
        NUT_SERVERS: [
          { HOST: 'enabled', PORT: TEST_PORT, USERNAME: TEST_USERNAME, PASSWORD: undefined, DISABLED: false },
          { HOST: 'disabled', PORT: TEST_PORT, USERNAME: TEST_USERNAME, PASSWORD: undefined, DISABLED: true },
        ],
      }
      return settings[key as keyof typeof settings]
    })

    // Clear previous call counts
    ;(Nut.prototype.testConnection as jest.Mock).mockClear()

    await getDevices()

    // testConnection should be called only for enabled servers (1 call)
    expect((Nut.prototype.testConnection as jest.Mock).mock.calls.length).toBe(1)
  })

  it('gets a single device', async () => {
    const deviceData = await getDevice('foo')
    expect(deviceData.device).toEqual({
      id: 'foo',
      name: 'foo',
      server: `${TEST_HOSTNAME}:${TEST_PORT}`,
      vars: {},
      rwVars: ['battery.charge'],
      description: 'bar',
      clients: [],
      clientNames: {},
      commands: [],
    })
    expect(deviceData.updated).toBeInstanceOf(Date)
    expect(Nut.prototype.getData).toHaveBeenCalledWith('foo')
    expect(Nut.prototype.getRWVars).toHaveBeenCalledWith('foo')
    expect(Nut.prototype.getCommands).toHaveBeenCalledWith('foo')
    expect(Nut.prototype.getDescription).toHaveBeenCalledWith('foo')
  })

  it('handles conflicting device names with smart IDs', async () => {
    // Mock two servers with the same device name
    jest.spyOn(YamlSettings.prototype, 'get').mockImplementation((key: keyof SettingsType) => {
      const settings = {
        NUT_SERVERS: [
          { NAME: 'Server1', HOST: '192.168.1.10', PORT: 3493, DISABLED: false },
          { NAME: 'Server2', HOST: '192.168.1.20', PORT: 3493, DISABLED: false },
        ],
      }
      return settings[key as keyof typeof settings]
    })

    const data = await getDevices()
    expect(data.devices).toHaveLength(2)
    // Both should use composite ID because name 'foo' is not unique
    expect(data.devices![0].id).toBe('Server1~3493~foo')
    expect(data.devices![1].id).toBe('Server2~3493~foo')
    expect(data.devices![0].server).toBe('Server1')
    expect(data.devices![1].server).toBe('Server2')
  })

  describe('error and branch paths', () => {
    beforeEach(() => {
      // Prior tests overwrite the NUT_SERVERS mock; re-apply the canonical one
      // so composite-ID lookups can find the test host.
      ;(YamlSettings.prototype.get as jest.Mock).mockImplementation((key: keyof SettingsType) => {
        const settings = {
          NUT_SERVERS: [
            { HOST: TEST_HOSTNAME, PORT: TEST_PORT, USERNAME: TEST_USERNAME, PASSWORD: undefined, DISABLED: false },
          ],
        }
        return settings[key as keyof typeof settings]
      })
    })

    it('testConnection invokes checkCredentials when credentials provided', async () => {
      ;(Nut.prototype.checkCredentials as jest.Mock).mockClear()
      await testConnection(TEST_HOSTNAME, TEST_PORT, TEST_USERNAME, TEST_PASSWORD)
      expect(Nut.prototype.checkCredentials).toHaveBeenCalled()
    })

    it('testConnection wraps inner errors', async () => {
      ;(Nut.prototype.testConnection as jest.Mock).mockRejectedValueOnce(new Error('refused'))
      await expect(testConnection(TEST_HOSTNAME, TEST_PORT)).rejects.toThrow('refused')
    })

    it('saveVar returns error message when underlying setVar fails', async () => {
      ;(Nut.prototype.setVar as jest.Mock).mockRejectedValueOnce(new Error('not writable'))
      const result = await saveVar('foo', 'battery.charge', '50')
      expect(result.error).toBe('not writable')
    })

    it('saveVar targets a specific server for composite device IDs', async () => {
      const setVarSpy = (Nut.prototype.setVar as jest.Mock).mockClear()
      const result = await saveVar(`${TEST_HOSTNAME}~${TEST_PORT}~foo`, 'battery.charge', '50')
      expect(result.error).toBeUndefined()
      expect(setVarSpy).toHaveBeenCalled()
    })

    it('saveVar reports "Device not found" for unknown composite IDs', async () => {
      ;(Nut.prototype.deviceExists as jest.Mock).mockResolvedValueOnce(false)
      const result = await saveVar(`${TEST_HOSTNAME}~${TEST_PORT}~ghost`, 'battery.charge', '50')
      expect(result.error).toBe('Device not found')
    })

    it('runCommand reports "Device not found" for unknown composite IDs', async () => {
      ;(Nut.prototype.deviceExists as jest.Mock).mockResolvedValueOnce(false)
      const result = await runCommand(`${TEST_HOSTNAME}~${TEST_PORT}~ghost`, 'test.battery.start')
      expect(result.error).toBe('Device not found')
    })

    it('runCommand targets a specific server for composite device IDs', async () => {
      const runSpy = (Nut.prototype.runCommand as jest.Mock).mockClear()
      ;(Nut.prototype.deviceExists as jest.Mock).mockResolvedValueOnce(true)
      const result = await runCommand(`${TEST_HOSTNAME}~${TEST_PORT}~foo`, 'test.battery.start')
      expect(result.error).toBeUndefined()
      expect(runSpy).toHaveBeenCalledWith('test.battery.start', 'foo')
    })

    it.each([
      ['foo', 'first'],
      [`Rack~${TEST_PORT}~foo`, 'second'],
    ])('targets only the server that supplied the displayed UPS for %s', async (deviceId, host) => {
      const servers = [
        { NAME: 'second', HOST: 'first', PORT: TEST_PORT },
        { NAME: 'Rack', HOST: 'second', PORT: TEST_PORT },
      ]
      const settings = YamlSettings.prototype.get as jest.Mock
      settings.mockReturnValueOnce(servers).mockReturnValueOnce(servers).mockReturnValueOnce(servers)
      const runSpy = (Nut.prototype.runCommand as jest.Mock).mockClear()
      const dataSpy = (Nut.prototype.getData as jest.Mock).mockClear()

      const { commandTarget } = await getDevice(deviceId)
      expect(commandTarget).toEqual({ host, port: TEST_PORT, name: 'foo' })
      await expect(runCommand(commandTarget, 'outlet.1.load.off')).resolves.toEqual({ error: undefined })
      expect(runSpy).toHaveBeenCalledTimes(1)
      expect(runSpy).toHaveBeenCalledWith('outlet.1.load.off', 'foo')
      expect(runSpy.mock.contexts[0].getHost()).toBe(host)

      const refreshed = await getDevice(deviceId, commandTarget)
      expect(refreshed.commandTarget).toEqual(commandTarget)
      expect(dataSpy.mock.contexts.map((nut: Nut) => nut.getHost())).toEqual([host, host])
    })

    it('does not fall back to an alias or another same-named device when an outlet server disappears', async () => {
      const settings = YamlSettings.prototype.get as jest.Mock
      settings.mockReturnValueOnce([{ NAME: 'removed', HOST: TEST_HOSTNAME, PORT: TEST_PORT }])
      const runSpy = (Nut.prototype.runCommand as jest.Mock).mockClear()

      await expect(runCommand({ host: 'removed', port: TEST_PORT, name: 'foo' }, 'outlet.1.load.off')).resolves.toEqual(
        {
          error: 'Device not found',
        }
      )
      expect(runSpy).not.toHaveBeenCalled()
    })

    it('getAllCommands collects commands from composite ID path', async () => {
      ;(Nut.prototype.getCommands as jest.Mock).mockResolvedValueOnce(['shutdown.reboot'])
      ;(Nut.prototype.deviceExists as jest.Mock).mockResolvedValueOnce(true)
      const commands = await getAllCommands(`${TEST_HOSTNAME}~${TEST_PORT}~foo`)
      expect(commands).toEqual(['shutdown.reboot'])
    })

    it('getAllCommands returns [] when the underlying call throws', async () => {
      ;(Nut.prototype.getCommands as jest.Mock).mockRejectedValueOnce(new Error('boom'))
      const commands = await getAllCommands('foo')
      expect(commands).toEqual([])
    })

    it('getDevice degrades to [] rwVars when the RW vars lookup fails (#470)', async () => {
      ;(Nut.prototype.getRWVars as jest.Mock).mockRejectedValueOnce(new Error('ERR INVALID-ARGUMENT\n'))
      const deviceData = await getDevice('foo')
      expect(deviceData.device?.rwVars).toEqual([])
      expect(deviceData.device?.vars).toEqual({})
      expect(deviceData.device?.description).toBe('bar')
    })

    it('getDevice degrades to [] commands when the commands lookup fails (#470)', async () => {
      ;(Nut.prototype.getCommands as jest.Mock).mockRejectedValueOnce(new Error('ERR INVALID-ARGUMENT\n'))
      const deviceData = await getDevice('foo')
      expect(deviceData.device?.commands).toEqual([])
      expect(deviceData.device?.rwVars).toEqual(['battery.charge'])
    })

    it('getDevice returns the clients logged in to the UPS, with their cached host names', async () => {
      ;(Nut.prototype.getClients as jest.Mock).mockResolvedValueOnce(['192.168.1.2', '::1'])
      ;(getClientNames as jest.Mock).mockResolvedValueOnce({ '192.168.1.2': 'nas.example.lan' })
      const deviceData = await getDevice('foo')
      expect(Nut.prototype.getClients).toHaveBeenCalledWith('foo')
      expect(getClientNames).toHaveBeenCalledWith(['192.168.1.2', '::1'])
      expect(deviceData.device?.clients).toEqual(['192.168.1.2', '::1'])
      expect(deviceData.device?.clientNames).toEqual({ '192.168.1.2': 'nas.example.lan' })
    })

    it('getDevice degrades to [] clients when the clients lookup fails', async () => {
      ;(Nut.prototype.getClients as jest.Mock).mockRejectedValueOnce(new Error('ERR UNKNOWN-COMMAND\n'))
      const deviceData = await getDevice('foo')
      expect(deviceData.device?.clients).toEqual([])
      expect(deviceData.device?.description).toBe('bar')
    })

    it('getDevice degrades to empty description when the description lookup fails (#470)', async () => {
      ;(Nut.prototype.getDescription as jest.Mock).mockRejectedValueOnce(new Error('ERR INVALID-ARGUMENT\n'))
      const deviceData = await getDevice('foo')
      expect(deviceData.device?.description).toBe('')
      expect(deviceData.device?.vars).toEqual({})
    })

    it('getDevice still resolves when every optional command fails (#470)', async () => {
      ;(Nut.prototype.getRWVars as jest.Mock).mockRejectedValueOnce(new Error('ERR INVALID-ARGUMENT\n'))
      ;(Nut.prototype.getCommands as jest.Mock).mockRejectedValueOnce(new Error('ERR INVALID-ARGUMENT\n'))
      ;(Nut.prototype.getDescription as jest.Mock).mockRejectedValueOnce(new Error('ERR INVALID-ARGUMENT\n'))
      const deviceData = await getDevice('foo')
      expect(deviceData.device).toEqual({
        id: 'foo',
        name: 'foo',
        server: `${TEST_HOSTNAME}:${TEST_PORT}`,
        vars: {},
        rwVars: [],
        description: '',
        clients: [],
        clientNames: {},
        commands: [],
      })
    })

    it('getAllVarDescriptions returns an error message when the lookup throws', async () => {
      ;(Nut.prototype.deviceExists as jest.Mock).mockResolvedValueOnce(false)
      const result = await getAllVarDescriptions(`${TEST_HOSTNAME}~${TEST_PORT}~ghost`, ['battery.charge'])
      expect(result.error).toBeDefined()
    })

    it('checkSettings returns false when the settings lookup throws', async () => {
      ;(YamlSettings.prototype.get as jest.Mock).mockImplementationOnce(() => {
        throw new Error('disk gone')
      })
      const result = await checkSettings()
      expect(result).toBe(false)
    })
  })

  describe('authenticate', () => {
    beforeEach(() => {
      jest.clearAllMocks()
    })

    it('successfully authenticates', async () => {
      const formData = new FormData()
      formData.append('username', TEST_USERNAME)
      formData.append('password', TEST_PASSWORD)
      await authenticate(undefined, formData)
      expect(signIn).toHaveBeenCalledWith('credentials', formData)
    })

    it('handles invalid credentials error', async () => {
      const formData = new FormData()
      formData.append('username', TEST_USERNAME)
      formData.append('password', 'wrong')

      const authError = new AuthError('CredentialsSignin')
      ;(signIn as jest.Mock).mockRejectedValueOnce(authError)

      const result = await authenticate(undefined, formData)
      expect(result).toBe('Invalid credentials.')
    })

    it('handles generic auth error', async () => {
      const formData = new FormData()
      formData.append('username', TEST_USERNAME)
      formData.append('password', TEST_PASSWORD)

      const authError = new AuthError('Some other error')
      ;(signIn as jest.Mock).mockRejectedValueOnce(authError)

      const result = await authenticate(undefined, formData)
      expect(result).toBe('Something went wrong.')
    })
  })

  describe('authentication enforcement', () => {
    it('rejects unauthenticated calls to privileged actions', async () => {
      ;(auth as jest.Mock).mockResolvedValueOnce(null)
      await expect(exportSettings()).rejects.toThrow('Unauthorized')
      ;(auth as jest.Mock).mockResolvedValueOnce(null)
      await expect(runCommand('foo', 'load.off')).rejects.toThrow('Unauthorized')
      ;(auth as jest.Mock).mockResolvedValueOnce(null)
      await expect(testInfluxConnection('http://127.0.0.1:8086', 'tok', 'org', 'bucket')).rejects.toThrow(
        'Unauthorized'
      )
    })
  })
})
