import type { CHART_FIELDS } from '@/common/constants'

export type VAR = {
  value: string | number
  description?: string
  type?: string
  enum?: Array<string>
  range?: Array<string>
}

export type VARS = {
  [x: string]: VAR
}

// Raw device info returned directly from NUT protocol (before adding id/server)
export type NutDevice = {
  name: string
  description: string
  vars: VARS
  rwVars: Array<keyof VARS>
  commands: Array<string>
  clients: Array<string>
}

// Full device with composite ID and server info for multi-server support
export type DEVICE = NutDevice & {
  id: string // URL-safe identifier "host_port_name" for unique identification
  server: string // "host:port" for display/disambiguation
  clientNames?: Record<string, string> // host names of clients from reverse DNS, by address (device page only)
}

export type DevicesData = {
  devices: Array<DEVICE> | undefined
  updated: Date
  failedServers: Array<string> | undefined
}

export type DeviceCommandTarget = {
  host: string
  port: number
  name: string
}

export type DeviceData = {
  device: DEVICE
  commandTarget: DeviceCommandTarget
  updated: Date
}

export type server = {
  NAME?: string
  HOST: string
  PORT: number
  USERNAME?: string
  PASSWORD?: string
  DISABLED?: boolean
}

export type VarDescription = {
  data: { [x: string]: string } | undefined
  error: string | undefined
}

export type ChartField = (typeof CHART_FIELDS)[number]

// One row per averaged period, oldest first, the same periods for every field. time: start of the period, in
// ms since the epoch. A missing or null value: no readings of that field in that period. status: the last
// on-battery `ups.status` of the period; missing when the UPS wasn't on battery in it.
export type ChartHistory = Array<{
  time: number
  values: Partial<Record<ChartField, number | null>>
  status?: string
}>

export type ChartHistoryResult =
  | { status: 'disabled' } // not turned on, or InfluxDB isn't fully configured
  | { status: 'unavailable' } // InfluxDB (or the lookup) failed or took too long
  | { status: 'ok'; history: ChartHistory; now: number } // now: the server's clock, which history's times follow
