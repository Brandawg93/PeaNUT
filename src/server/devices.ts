import { watch } from 'chokidar'
import { upsStatus } from '@/common/constants'
import { DEVICE, DevicesData, NutDevice, VARS, server } from '@/common/types'
import { createDebugLogger } from '@/server/debug'
import { Nut } from '@/server/nut'
import { getCachedCommands, getCachedRWVars } from '@/server/nut-cache'
import { YamlSettings } from '@/server/settings'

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

export function getCachedSettings(): YamlSettings {
  if (settingsInstance) {
    debug.debug('Using cached settings instance')
  } else {
    debug.info('Creating new settings instance')
    settingsInstance = new YamlSettings(settingsFile)
  }
  return settingsInstance
}

export async function closeSettingsCache(): Promise<void> {
  settingsInstance = null // Reset cached instance
  await watcher.close() // Clean up the watcher
}

function getCachedRWVarsForNut(nut: Nut, deviceName: string) {
  return getCachedRWVars(nut.getHost(), nut.getPort(), deviceName, nut.getUsername(), nut.getPassword())
}

// Optional discovery must behave identically on the overview and device pages.
// Catch outside the cache so a rejected lookup cannot reject the whole action.
export async function getOptionalDeviceValue<T>(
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

export async function getDeviceCapabilities(nut: Nut, device: string, isReachable: boolean) {
  if (!isReachable) return { rwVars: [], commands: [] }
  const [rwVars, commands] = await Promise.all([
    getOptionalDeviceValue(nut, device, 'LIST RW', () => getCachedRWVarsForNut(nut, device), []),
    getOptionalDeviceValue(nut, device, 'LIST CMD', () => getCachedCommands(nut.getHost(), nut.getPort(), device), []),
  ])
  return { rwVars, commands }
}

// Clients change as hosts log in and out, so this is read live on every refresh (not cached). Servers that
// reject LIST CLIENT (e.g. older upsd, ERR UNKNOWN-COMMAND) degrade to an empty list, like LIST RW and LIST CMD.
export async function getDeviceClients(nut: Nut, device: string, isReachable: boolean): Promise<Array<string>> {
  if (!isReachable) return []
  return getOptionalDeviceValue(nut, device, 'LIST CLIENT', () => nut.getClients(device), [])
}

export function connect(): Array<Nut> {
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

export async function fetchDevices(): Promise<DevicesData> {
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
