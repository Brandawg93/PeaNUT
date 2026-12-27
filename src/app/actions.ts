'use server'

import InfluxWriter, { InfluxReader } from '@/server/influxdb'
import { Nut } from '@/server/nut'
import { YamlSettings, SettingsType } from '@/server/settings'
import { canManageSettings } from '@/server/settings-access'
import {
  DEVICE,
  server,
  DeviceCommandTarget,
  DeviceData,
  DevicesData,
  VarDescription,
  NutDevice,
  VARS,
  ChartHistoryResult,
} from '@/common/types'
import { watch } from 'chokidar'
import { AuthError } from 'next-auth'
import { signIn, signOut } from '@/auth'
import { DEFAULT_INFLUX_INTERVAL, MAX_HISTORY_MINUTES, TIME_RANGES, upsStatus } from '@/common/constants'
import { createDebugLogger } from '@/server/debug'
import { parseDeviceId } from '@/lib/utils'
import { getClientNames } from '@/server/client-names'
import {
  getCachedCommands,
  getCachedRWVars,
  getCachedDeviceDescription,
  getCachedVarDescription,
} from '@/server/nut-cache'

const settingsFile = process.env.SETTINGS_FILE || './config/settings.yml'
const debug = createDebugLogger('ACTIONS')

// Cache settings instance
let settingsInstance: YamlSettings | null = null

// Initialize watcher
const watcher = watch(settingsFile, {
  persistent: true,
  ignoreInitial: true,
})

// Reset settings instance when file changes
watcher.on('change', () => {
  debug.info('Settings file changed, resetting cache')
  settingsInstance = null
})

function getCachedSettings(): YamlSettings {
  if (settingsInstance) {
    debug.debug('Using cached settings instance')
  } else {
    debug.info('Creating new settings instance')
    settingsInstance = new YamlSettings(settingsFile)
  }
  return settingsInstance
}

function getCachedRWVarsForNut(nut: Nut, deviceName: string) {
  return getCachedRWVars(nut.getHost(), nut.getPort(), deviceName, nut.getUsername(), nut.getPassword())
}

// Optional discovery must behave identically on the overview and device pages.
// Catch outside the cache so a rejected lookup cannot reject the whole action.
async function getOptionalDeviceValue<T>(
  nut: Nut,
  device: string,
  command: string,
  lookup: () => Promise<T>,
  fallback: T
): Promise<T> {
  try {
    return await lookup()
  } catch (error) {
    debug.warn('Failed optional NUT command', {
      server: `${nut.getHost()}:${nut.getPort()}`,
      device,
      command,
      error: error instanceof Error ? error.message : String(error),
    })
    return fallback
  }
}

async function getDeviceCapabilities(nut: Nut, device: string, isReachable: boolean) {
  if (!isReachable) return { rwVars: [], commands: [] }
  const [rwVars, commands] = await Promise.all([
    getOptionalDeviceValue(nut, device, 'LIST RW', () => getCachedRWVarsForNut(nut, device), []),
    getOptionalDeviceValue(nut, device, 'LIST CMD', () => getCachedCommands(nut.getHost(), nut.getPort(), device), []),
  ])
  return { rwVars, commands }
}

// Clients change as hosts log in and out, so this is read live on every refresh (not cached). Servers that
// reject LIST CLIENT (e.g. older upsd, ERR UNKNOWN-COMMAND) degrade to an empty list, like LIST RW and LIST CMD.
async function getDeviceClients(nut: Nut, device: string, isReachable: boolean): Promise<Array<string>> {
  if (!isReachable) return []
  return getOptionalDeviceValue(nut, device, 'LIST CLIENT', () => nut.getClients(device), [])
}

function connect(): Array<Nut> {
  try {
    debug.info('Connecting to NUT servers')
    const settings = getCachedSettings()
    const servers = settings.get('NUT_SERVERS')
    if (!Array.isArray(servers) || servers.length === 0) {
      debug.warn('No NUT servers configured')
      return []
    }
    const enabledServers = servers.filter((server: server) => !server.DISABLED)
    debug.info('Creating NUT connections', { serverCount: enabledServers.length })
    return enabledServers.map(
      (server: server) => new Nut(server.HOST, server.PORT, server.USERNAME, server.PASSWORD, server.NAME)
    )
  } catch (e: any) {
    debug.error('Failed to connect to NUT servers', { error: e.message })
    throw new Error(`Failed to connect to NUT servers: ${e.message}`, { cause: e })
  }
}

// Validate that the host and port are present in the configured allow-list
function isAllowedNutServer(host: string, port: number): boolean {
  const settings = getCachedSettings()
  const servers = settings.get('NUT_SERVERS') || []
  return servers.some(
    (s: server) =>
      String(s.HOST).trim().toLowerCase() === String(host).trim().toLowerCase() &&
      Number(s.PORT) === Number(port) &&
      !s.DISABLED
  )
}

export async function testConnection(
  server: string,
  port: number,
  username?: string,
  password?: string
): Promise<string> {
  if (!isAllowedNutServer(server, port)) {
    throw new Error('Connection to this server is not allowed')
  }
  try {
    const nut = new Nut(server, port, username, password)
    const connection = await nut.testConnection()
    if (connection && username && password) {
      await nut.checkCredentials()
    }
    return connection
  } catch (error: any) {
    throw new Error(error.message, { cause: error })
  }
}

export async function authenticate(prevState: string | undefined, formData: FormData) {
  try {
    await signIn('credentials', formData)
  } catch (error) {
    if (error instanceof AuthError) {
      if (error.message === 'CredentialsSignin') {
        return 'Invalid credentials.'
      }
      return 'Something went wrong.'
    }
    throw error
  }
}

export async function logout() {
  await signOut()
}

export async function testInfluxConnection(
  host: string,
  token: string,
  org: string,
  bucket: string,
  checkRead = false
) {
  const influxdata = new InfluxWriter(host, token, org, bucket)
  const result = await influxdata.testConnection()
  // The connection test checks that the token can write; the history also needs it to read
  if (checkRead) await new InfluxReader(host, token, org, bucket).testRead()
  return result
}

export async function getDevices(): Promise<DevicesData> {
  debug.info('Starting getDevices operation')
  const nuts = connect()
  const deviceMap = new Map<string, DEVICE>()
  const deviceOrder: string[] = []
  const failedServers: string[] = []

  debug.info('Processing NUT servers', { serverCount: nuts.length })

  // 1. Fetch all devices from all servers first to determine name uniqueness
  type ServerDevices = { nut: Nut; devices: Array<NutDevice>; serverInfo: string }
  const serverDevices = (
    await Promise.all(
      nuts.map(async (nut): Promise<ServerDevices | undefined> => {
        const serverInfo = `${nut.getHost()}:${nut.getPort()}`
        try {
          await nut.testConnection()
          const devices = await nut.getDevices()
          return { nut, devices, serverInfo }
        } catch (error) {
          debug.error('Failed to process server', {
            server: serverInfo,
            error: error instanceof Error ? error.message : String(error),
          })
          failedServers.push(serverInfo)
          return undefined
        }
      })
    )
  ).filter((server): server is ServerDevices => server !== undefined)

  // 2. Count device name occurrences
  const nameCounts = new Map<string, number>()
  serverDevices.forEach(({ devices }) => {
    devices.forEach((device) => {
      nameCounts.set(device.name, (nameCounts.get(device.name) || 0) + 1)
    })
  })

  // 3. Process each device and generate IDs
  await Promise.all(
    serverDevices.map(async ({ nut, devices, serverInfo }) => {
      const serverName = nut.getName() || serverInfo
      await Promise.all(
        devices.map(async (device) => {
          const isUnique = (nameCounts.get(device.name) || 0) === 1
          // Create ID: simple name if unique, else alias~port~name (URL-safe)
          // Use ~ as separator for composite IDs
          const deviceId = isUnique ? device.name : `${nut.getName() || nut.getHost()}~${nut.getPort()}~${device.name}`

          // Skip if we already have this exact device
          if (deviceMap.has(deviceId)) {
            return
          }

          if (!deviceOrder.includes(deviceId)) {
            deviceOrder.push(deviceId)
          }

          let data: VARS = device.vars || {}
          const alreadyUnreachable = data['ups.status']?.value === upsStatus.DEVICE_UNREACHABLE

          if (!alreadyUnreachable) {
            try {
              data = await nut.getData(device.name)
            } catch (error) {
              debug.warn('Failed to get data for device', {
                device: device.name,
                server: serverInfo,
                error: error instanceof Error ? error.message : String(error),
              })
              data = {
                'ups.status': { value: upsStatus.DEVICE_UNREACHABLE },
              }
            }
          }
          const isReachable = data && data['ups.status']?.value !== upsStatus.DEVICE_UNREACHABLE

          const { rwVars, commands } = await getDeviceCapabilities(nut, device.name, isReachable)

          deviceMap.set(deviceId, {
            id: deviceId,
            name: device.name,
            server: serverName,
            vars: data,
            rwVars,
            description: device.description === 'Description unavailable' ? '' : device.description,
            clients: [],
            commands: nut.hasCredentials() ? commands : [],
          })
        })
      )
    })
  )

  const result = {
    devices: deviceOrder.map((id) => deviceMap.get(id)!),
    updated: new Date(),
    failedServers: failedServers.length > 0 ? failedServers : undefined,
  }

  debug.info('getDevices operation completed', {
    totalDevices: result.devices.length,
    failedServers: failedServers.length,
  })

  return result
}

async function findNut(nuts: Nut[], parsedId: ReturnType<typeof parseDeviceId>): Promise<Nut> {
  const { host, port, name } = parsedId

  if (host && port) {
    const matchingNut = nuts.find((n) => (n.getName() === host || n.getHost() === host) && n.getPort() === port)
    if (!matchingNut) throw new Error('Server not found')
    if (!(await matchingNut.deviceExists(name))) throw new Error('Device not found on this server')
    return matchingNut
  }

  try {
    return await Promise.any(
      nuts.map(async (n) => {
        if (await n.deviceExists(name)) return n
        throw new Error('Device not found on this server')
      })
    )
  } catch (e) {
    if (e instanceof AggregateError) {
      throw new Error(`Device '${name}' not found on any configured NUT server`, { cause: e })
    }
    throw e
  }
}

function findNutAtEndpoint(nuts: Nut[], endpoint: Pick<DeviceCommandTarget, 'host' | 'port'>) {
  return nuts.find((nut) => nut.getHost() === endpoint.host && nut.getPort() === endpoint.port)
}

export async function getDevice(
  deviceId: string,
  endpoint?: Pick<DeviceCommandTarget, 'host' | 'port'>
): Promise<DeviceData> {
  const nuts = connect()
  const parsed = parseDeviceId(deviceId)
  const nut = endpoint ? findNutAtEndpoint(nuts, endpoint) : await findNut(nuts, parsed)
  if (!nut) throw new Error('Server not found')

  const serverInfo = `${nut.getHost()}:${nut.getPort()}`
  const serverName = nut.getName() || serverInfo
  // Use the provided deviceId if it's already in a valid format, otherwise generate one
  // If deviceId is just a name, it's a unique ID. If it's composite, we should preserve the format.
  const compositeId = deviceId.includes('~') || deviceId.includes('_') ? deviceId : parsed.name

  const data = await nut.getData(parsed.name)
  const isReachable = data['ups.status']?.value !== upsStatus.DEVICE_UNREACHABLE

  const [{ rwVars, commands }, description, clients] = await Promise.all([
    getDeviceCapabilities(nut, parsed.name, isReachable),
    isReachable
      ? getOptionalDeviceValue(
          nut,
          parsed.name,
          'GET UPSDESC',
          () => getCachedDeviceDescription(nut.getHost(), nut.getPort(), parsed.name),
          ''
        )
      : Promise.resolve(''),
    getDeviceClients(nut, parsed.name, isReachable),
  ])
  return {
    device: {
      id: compositeId,
      name: parsed.name,
      server: serverName,
      vars: data,
      rwVars,
      description: description === 'Description unavailable' ? '' : description,
      clients,
      clientNames: await getClientNames(clients),
      commands: nut.hasCredentials() ? commands : [],
    },
    commandTarget: { host: nut.getHost(), port: nut.getPort(), name: parsed.name },
    updated: new Date(),
  }
}

// History for the device page's charts, from the InfluxDB that PeaNUT exports to. Never throws: the
// charts work without it. Without INFLUX_READ_HISTORY it does nothing.
export async function getChartHistory(
  deviceId: string,
  rangeMinutes: number,
  endpoint?: Pick<DeviceCommandTarget, 'host' | 'port'>
): Promise<ChartHistoryResult> {
  try {
    const settings = getCachedSettings()
    const url = settings.get('INFLUX_HOST')
    const token = settings.get('INFLUX_TOKEN')
    const org = settings.get('INFLUX_ORG')
    const bucket = settings.get('INFLUX_BUCKET')
    if (settings.get('INFLUX_READ_HISTORY') !== true || !url || !token || !org || !bucket) {
      return { status: 'disabled' }
    }
    if (!TIME_RANGES.some(({ value }) => value === rangeMinutes)) throw new Error('Invalid time range')

    // Only devices that exist on a configured server
    const nuts = connect()
    const parsed = parseDeviceId(deviceId)
    const nut = endpoint ? findNutAtEndpoint(nuts, endpoint) : await findNut(nuts, parsed)
    if (!nut || (endpoint && !(await nut.deviceExists(parsed.name)))) throw new Error('Device not found')

    const history = await new InfluxReader(url, token, org, bucket).getChartHistory({
      device: parsed.name,
      server: nut.getName() || `${nut.getHost()}:${nut.getPort()}`, // as getDevices names it for the export
      rangeMinutes: rangeMinutes || MAX_HISTORY_MINUTES,
      writeIntervalSeconds: Number(settings.get('INFLUX_INTERVAL')) || DEFAULT_INFLUX_INTERVAL,
    })
    return { status: 'ok', history, now: Date.now() }
  } catch (error) {
    debug.warn('Chart history unavailable', { error: error instanceof Error ? error.message : String(error) })
    return { status: 'unavailable' }
  }
}

export async function getAllVarDescriptions(deviceId: string, params: string[]): Promise<VarDescription> {
  try {
    const nuts = connect()
    const data: { [x: string]: string } = {}
    const parsed = parseDeviceId(deviceId)
    let nut: Nut

    if (parsed.host && parsed.port) {
      // Composite ID format: find the specific server (by alias or host)
      const matchingNut = nuts.find(
        (n) => (n.getName() === parsed.host || n.getHost() === parsed.host) && n.getPort() === parsed.port
      )
      if (!matchingNut || !(await matchingNut.deviceExists(parsed.name))) {
        throw new Error('Device not found')
      }
      nut = matchingNut
    } else {
      try {
        nut = await Promise.any(
          nuts.map(async (n) => {
            if (await n.deviceExists(parsed.name)) {
              return n
            }
            throw new Error('Device not found on this server')
          })
        )
      } catch (e) {
        if (e instanceof AggregateError) {
          throw new Error(`Device '${parsed.name}' not found on any configured NUT server`, { cause: e })
        }
        throw e
      }
    }

    const descriptions = await Promise.all(
      params.map((param) => getCachedVarDescription(nut.getHost(), nut.getPort(), param, parsed.name))
    )
    params.forEach((param, index) => {
      data[param] = descriptions[index]
    })
    return { data, error: undefined }
  } catch (e: any) {
    return { data: undefined, error: e?.message ?? 'Unknown error' }
  }
}

export async function saveVar(deviceId: string, varName: string, value: string) {
  try {
    const nuts = connect()
    const parsed = parseDeviceId(deviceId)

    if (parsed.host && parsed.port) {
      // Composite ID: target specific server (by alias or host)
      const nut = nuts.find(
        (n) => (n.getName() === parsed.host || n.getHost() === parsed.host) && n.getPort() === parsed.port
      )
      if (!nut || !(await nut.deviceExists(parsed.name))) {
        throw new Error('Device not found')
      }
      await nut.setVar(varName, value, parsed.name)
    } else {
      // Legacy format: apply to all servers that have the device
      await Promise.all(
        nuts.map(async (nut) => {
          const deviceExists = await nut.deviceExists(parsed.name)
          if (deviceExists) {
            await nut.setVar(varName, value, parsed.name)
          }
        })
      )
    }
    return { error: undefined }
  } catch (e: any) {
    return { error: e?.message ?? 'Unknown error' }
  }
}

export async function getAllCommands(deviceId: string): Promise<string[]> {
  try {
    const nuts = connect()
    const commands = new Set<string>()
    const parsed = parseDeviceId(deviceId)

    if (parsed.host && parsed.port) {
      // Composite ID: target specific server (by alias or host)
      const nut = nuts.find(
        (n) => (n.getName() === parsed.host || n.getHost() === parsed.host) && n.getPort() === parsed.port
      )
      if (nut && (await nut.deviceExists(parsed.name))) {
        const deviceCommands = await nut.getCommands(parsed.name)
        for (const command of deviceCommands) {
          commands.add(command)
        }
      }
    } else {
      // Legacy format: collect from all servers that have the device
      await Promise.all(
        nuts.map(async (nut) => {
          const deviceExists = await nut.deviceExists(parsed.name)
          if (deviceExists) {
            const deviceCommands = await nut.getCommands(parsed.name)
            for (const command of deviceCommands) {
              commands.add(command)
            }
          }
        })
      )
    }

    return Array.from(commands)
  } catch (error) {
    debug.error('Failed to get all commands', {
      deviceId,
      error: error instanceof Error ? error.message : String(error),
    })
    return []
  }
}

export async function runCommand(deviceId: string | DeviceCommandTarget, command: string) {
  try {
    const nuts = connect()
    const parsed = typeof deviceId === 'string' ? parseDeviceId(deviceId) : deviceId

    if (typeof deviceId !== 'string' || (parsed.host && parsed.port)) {
      // Structured targets use the exact endpoint. String IDs also accept server aliases.
      const nut =
        typeof deviceId === 'string'
          ? nuts.find(
              (n) => (n.getName() === parsed.host || n.getHost() === parsed.host) && n.getPort() === parsed.port
            )
          : findNutAtEndpoint(nuts, deviceId)
      if (!nut || !(await nut.deviceExists(parsed.name))) {
        throw new Error('Device not found')
      }
      await nut.runCommand(command, parsed.name)
    } else {
      // Legacy format: run on all servers that have the device
      const runPromises = nuts.map(async (nut) => {
        const deviceExists = await nut.deviceExists(parsed.name)
        if (deviceExists) {
          await nut.runCommand(command, parsed.name)
        }
      })
      await Promise.all(runPromises)
    }
    return { error: undefined }
  } catch (e: any) {
    return { error: e?.message ?? 'Unknown error' }
  }
}

export async function checkSettings(): Promise<boolean> {
  try {
    const settings = getCachedSettings()
    const servers = settings.get('NUT_SERVERS')
    return Array.isArray(servers) && servers.length > 0
  } catch (error) {
    debug.error('Failed to check settings', { error: error instanceof Error ? error.message : String(error) })
    return false
  }
}

export async function getSettings<K extends keyof SettingsType>(key: K): Promise<SettingsType[K]> {
  if (typeof key !== 'string' || key === 'NOTIFICATIONS')
    throw new Error('Use notification settings to read this setting.')
  const settings = getCachedSettings()
  return settings.get(key)
}

export async function setSettings<K extends keyof SettingsType>(key: K, value: SettingsType[K]): Promise<void> {
  if (typeof key !== 'string' || key === 'NOTIFICATIONS')
    throw new Error('Use notification settings to update this setting.')
  const settings = getCachedSettings()
  settings.set(key, value)
}

export async function exportSettings(): Promise<string> {
  if (!(await canManageSettings())) throw new Error('Unauthorized')
  const settings = getCachedSettings()
  return settings.export()
}

export async function importSettings(settings: string): Promise<void> {
  if (!(await canManageSettings())) throw new Error('Unauthorized')
  const yamlSettings = getCachedSettings()
  yamlSettings.import(settings)
}

export async function updateServers(servers: Array<server>) {
  const settings = getCachedSettings()

  settings.set('NUT_SERVERS', servers)
}

export async function deleteSettings(key: keyof SettingsType) {
  if (typeof key !== 'string' || key === 'NOTIFICATIONS')
    throw new Error('Use notification settings to update this setting.')
  const settings = getCachedSettings()
  settings.delete(key)
}

export async function disconnect() {
  try {
    const settings = getCachedSettings()
    const keysToDelete: (keyof SettingsType)[] = [
      'NUT_SERVERS',
      'INFLUX_HOST',
      'INFLUX_TOKEN',
      'INFLUX_ORG',
      'INFLUX_BUCKET',
    ]

    for (const key of keysToDelete) {
      settings.delete(key)
    }
    settingsInstance = null // Reset cached instance
    await watcher.close() // Clean up the watcher
  } catch (e: any) {
    throw new Error(`Failed to disconnect: ${e.message}`, { cause: e })
  }
}
