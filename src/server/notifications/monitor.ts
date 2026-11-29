import type { server } from '@/common/types'
import { Nut } from '@/server/nut'
import { readNotificationConfig, type NotificationConfig } from './config'
import { sendNtfy, type Notification } from './ntfy'

type DeviceState = { onBattery: boolean; lowRuntimeAlerted: boolean }

type DeviceReading = { name: string; status?: string; runtimeSeconds?: number }

async function readServer(server: server, readDevices: boolean, readRuntime: boolean): Promise<DeviceReading[]> {
  const nut = new Nut(server.HOST, server.PORT, server.USERNAME, server.PASSWORD)
  const devices = await nut.getDevices()
  if (!readDevices) return []

  return Promise.all(
    devices.map(async ({ name }) => {
      const status = await nut.getVar('ups.status', name).catch(() => undefined)
      if (!readRuntime || !status?.split(/\s+/).includes('OB')) return { name, status }

      const runtime = await nut.getVar('battery.runtime', name).catch(() => '')
      const runtimeSeconds = Number(runtime)
      return {
        name,
        status,
        runtimeSeconds:
          runtime.trim() && Number.isFinite(runtimeSeconds) && runtimeSeconds >= 0 ? runtimeSeconds : undefined,
      }
    })
  )
}

export class NotificationMonitor {
  private readonly reachability = new Map<string, boolean>()
  private readonly devices = new Map<string, Map<string, DeviceState>>()
  private lowRuntimeMinutes: number | null = null
  private invalidConfigReported = false

  async poll(value: unknown, servers: server[]): Promise<void> {
    const { config, invalid } = readNotificationConfig(value)
    if (invalid && !this.invalidConfigReported) {
      console.error('PeaNUT notifications: invalid notification settings. Check Settings → Notifications.')
    }
    this.invalidConfigReported = invalid

    if (!config.enabled || (!config.ntfy && !config.stdout)) {
      this.reachability.clear()
      this.devices.clear()
      return
    }

    if (this.lowRuntimeMinutes !== config.lowRuntimeMinutes) {
      for (const states of this.devices.values()) {
        for (const state of states.values()) state.lowRuntimeAlerted = false
      }
      this.lowRuntimeMinutes = config.lowRuntimeMinutes
    }

    const selected = new Map<string, server>(
      servers
        .filter((server) => !server.DISABLED)
        .map((server) => [`${server.HOST}:${server.PORT}`, server] as const)
        .filter(([address]) => !config.server || address === config.server)
    )
    for (const address of this.reachability.keys()) {
      if (!selected.has(address)) {
        this.reachability.delete(address)
        this.devices.delete(address)
      }
    }

    await Promise.all(Array.from(selected, ([address, server]) => this.pollServer(address, server, config)))
  }

  private async pollServer(address: string, server: server, config: NotificationConfig): Promise<void> {
    const readings = await readServer(
      server,
      config.power || config.lowRuntimeMinutes !== null,
      config.lowRuntimeMinutes !== null
    ).catch(() => null)

    const label = server.NAME ? `${server.NAME} (${address})` : address
    const alerts: Notification[] = []
    const reachabilityAlert = this.updateReachability(address, label, readings !== null, config.reachability)
    if (reachabilityAlert) alerts.push(reachabilityAlert)
    if (readings) this.recordDeviceReadings(address, label, readings, config, alerts)

    // Preserve alert order within a server while allowing other servers to deliver independently.
    await alerts.reduce((delivery, alert) => delivery.then(() => deliverAlert(config, alert)), Promise.resolve())
  }

  private updateReachability(
    address: string,
    label: string,
    reachable: boolean,
    enabled: boolean
  ): Notification | undefined {
    const wasReachable = this.reachability.get(address)
    this.reachability.set(address, reachable)
    if (!enabled) return

    if (!reachable && wasReachable !== false) return { title: 'NUT server unreachable', message: label }
    if (reachable && wasReachable === false) return { title: 'NUT server reachable again', message: label }
  }

  private recordDeviceReadings(
    address: string,
    label: string,
    readings: DeviceReading[],
    config: NotificationConfig,
    alerts: Notification[]
  ): void {
    const states = this.devices.get(address) ?? new Map<string, DeviceState>()
    this.devices.set(address, states)
    const names = new Set(readings.map(({ name }) => name))
    for (const name of states.keys()) {
      if (!names.has(name)) states.delete(name)
    }
    for (const reading of readings) {
      recordDeviceReading(states, reading, label, config, alerts)
    }
  }
}

function recordDeviceReading(
  states: Map<string, DeviceState>,
  { name, status, runtimeSeconds }: DeviceReading,
  label: string,
  config: NotificationConfig,
  alerts: Notification[]
): void {
  const flags = status?.split(/\s+/)
  const onBattery = flags?.includes('OB') === true
  if (!onBattery && !flags?.includes('OL')) return

  const previous = states.get(name)
  const device = `${name} on ${label}`
  if (config.power && onBattery !== (previous?.onBattery ?? false)) {
    alerts.push({ title: onBattery ? 'UPS on battery' : 'UPS power restored', message: device })
  }

  const minutes = config.lowRuntimeMinutes
  const lowRuntime =
    onBattery &&
    !previous?.lowRuntimeAlerted &&
    minutes !== null &&
    runtimeSeconds !== undefined &&
    runtimeSeconds < minutes * 60
  if (lowRuntime) {
    alerts.push({ title: 'UPS battery runtime low', message: `${device} has ${runtimeSeconds} seconds remaining.` })
  }

  states.set(name, { onBattery, lowRuntimeAlerted: onBattery && (lowRuntime || previous?.lowRuntimeAlerted === true) })
}

async function deliverAlert(config: NotificationConfig, alert: Notification): Promise<void> {
  if (config.stdout) console.log(`PeaNUT notifications: ${alert.title} — ${alert.message}`)
  if (!config.ntfy) return

  try {
    await sendNtfy(config.ntfy, alert)
  } catch {
    console.error(`PeaNUT notifications: ntfy could not deliver “${alert.title}”.`)
  }
}
