'use server'

import InfluxWriter, { InfluxReader } from '@/server/influxdb'
import { Nut } from '@/server/nut'
import { SettingsType } from '@/server/settings'
import {
  server,
  DeviceCommandTarget,
  DeviceData,
  DevicesData,
  VarDescription,
  ChartHistoryResult,
} from '@/common/types'
import { AuthError } from 'next-auth'
import { auth, signIn, signOut } from '@/auth'
import { DEFAULT_INFLUX_INTERVAL, MAX_HISTORY_MINUTES, TIME_RANGES, upsStatus } from '@/common/constants'
import { createDebugLogger } from '@/server/debug'
import { parseDeviceId } from '@/lib/utils'
import { getClientNames } from '@/server/client-names'
import {
  closeSettingsCache,
  connect,
  fetchDevices,
  getCachedSettings,
  getDeviceCapabilities,
  getDeviceClients,
  getOptionalDeviceValue,
} from '@/server/devices'
import { getCachedDeviceDescription, getCachedVarDescription } from '@/server/nut-cache'

const debug = createDebugLogger('ACTIONS')

async function requireAuth(): Promise<void> {
  if (process.env.AUTH_DISABLED === 'true') {
    return
  }
  const session = await auth()
  if (!session?.user) {
    throw new Error('Unauthorized')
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
  await requireAuth()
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
  await requireAuth()
  const influxdata = new InfluxWriter(host, token, org, bucket)
  const result = await influxdata.testConnection()
  // The connection test checks that the token can write; the history also needs it to read
  if (checkRead) await new InfluxReader(host, token, org, bucket).testRead()
  return result
}

export async function getDevices(): Promise<DevicesData> {
  await requireAuth()
  return fetchDevices()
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
  await requireAuth()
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
  await requireAuth()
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
  await requireAuth()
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
  await requireAuth()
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
  await requireAuth()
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
  await requireAuth()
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
  await requireAuth()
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
  await requireAuth()
  const settings = getCachedSettings()
  return settings.get(key)
}

export async function setSettings<K extends keyof SettingsType>(key: K, value: SettingsType[K]): Promise<void> {
  await requireAuth()
  const settings = getCachedSettings()
  settings.set(key, value)
}

export async function exportSettings(): Promise<string> {
  await requireAuth()
  const settings = getCachedSettings()
  return settings.export()
}

export async function importSettings(settings: string): Promise<void> {
  await requireAuth()
  const yamlSettings = getCachedSettings()
  yamlSettings.import(settings)
}

export async function updateServers(servers: Array<server>) {
  await requireAuth()
  const settings = getCachedSettings()

  settings.set('NUT_SERVERS', servers)
}

export async function deleteSettings(key: keyof SettingsType) {
  await requireAuth()
  const settings = getCachedSettings()
  settings.delete(key)
}

export async function disconnect() {
  await requireAuth()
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
    await closeSettingsCache()
  } catch (e: any) {
    throw new Error(`Failed to disconnect: ${e.message}`, { cause: e })
  }
}
