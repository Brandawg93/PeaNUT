import type { server } from '@/common/types'
import { Nut } from '@/server/nut'
import { readNotificationConfig } from './config'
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

    await Promise.all(
      Array.from(selected, async ([address, server]) => {
        const readings = await readServer(
          server,
          config.power || config.lowRuntimeMinutes !== null,
          config.lowRuntimeMinutes !== null
        ).catch(() => null)

        const reachable = readings !== null
        const wasReachable = this.reachability.get(address)
        this.reachability.set(address, reachable)

        const alerts: Notification[] = []
        const label = server.NAME ? `${server.NAME} (${address})` : address
        if (config.reachability && !reachable && wasReachable !== false) {
          alerts.push({ title: 'NUT server unreachable', message: label })
        }
        if (config.reachability && reachable && wasReachable === false) {
          alerts.push({ title: 'NUT server reachable again', message: label })
        }

        const states = this.devices.get(address) ?? new Map<string, DeviceState>()
        if (readings) {
          const names = new Set(readings.map(({ name }) => name))
          for (const name of states.keys()) {
            if (!names.has(name)) states.delete(name)
          }
        }
        this.devices.set(address, states)
        for (const { name, status, runtimeSeconds } of readings ?? []) {
          const flags = status?.split(/\s+/)
          const onBattery = flags?.includes('OB') === true
          if (!onBattery && !flags?.includes('OL')) continue

          const previous = states.get(name)
          const device = `${name} on ${label}`
          if (config.power && onBattery && !previous?.onBattery) {
            alerts.push({ title: 'UPS on battery', message: device })
          } else if (config.power && !onBattery && previous?.onBattery) {
            alerts.push({ title: 'UPS power restored', message: device })
          }

          let lowRuntimeAlerted = onBattery && (previous?.lowRuntimeAlerted ?? false)
          const minutes = config.lowRuntimeMinutes
          if (
            onBattery &&
            !lowRuntimeAlerted &&
            minutes !== null &&
            runtimeSeconds !== undefined &&
            runtimeSeconds < minutes * 60
          ) {
            alerts.push({
              title: 'UPS battery runtime low',
              message: `${device} has ${runtimeSeconds} seconds remaining.`,
            })
            lowRuntimeAlerted = true
          }
          states.set(name, { onBattery, lowRuntimeAlerted })
        }

        for (const alert of alerts) {
          if (config.stdout) console.log(`PeaNUT notifications: ${alert.title} — ${alert.message}`)
          if (config.ntfy) {
            try {
              await sendNtfy(config.ntfy, alert)
            } catch {
              console.error(`PeaNUT notifications: ntfy could not deliver “${alert.title}”.`)
            }
          }
        }
      })
    )
  }
}
