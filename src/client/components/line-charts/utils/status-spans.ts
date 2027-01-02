import { upsStatus } from '@/common/constants'

type StatusFlag = keyof typeof upsStatus

const ON_BATTERY: StatusFlag = 'OB'
const LOW_BATTERY: StatusFlag = 'LB'

export type StatusSpanKind = typeof ON_BATTERY | typeof LOW_BATTERY

export type StatusSpan = {
  kind: StatusSpanKind
  x1: Date
  x2: Date
}

type StatusPoint = {
  time: Date
  status?: string
}

/**
 * Classify a raw `ups.status` string (e.g. "OB DISCHRG LB") as a power event.
 * Low battery is only reported while on battery; otherwise it isn't a power loss.
 */
export const getPowerEventKind = (status?: string): StatusSpanKind | undefined => {
  const flags = status?.split(/\s+/) ?? []
  if (!flags.includes(ON_BATTERY)) return undefined
  return flags.includes(LOW_BATTERY) ? LOW_BATTERY : ON_BATTERY
}

/**
 * Group consecutive points sharing a power event kind into spans.
 * A span ends at the first point with a different kind (so the shaded area covers the transition),
 * or at the last point if the event is still ongoing.
 */
export function computeStatusSpans(points: ReadonlyArray<StatusPoint>): StatusSpan[] {
  const spans: StatusSpan[] = []
  let open: { kind: StatusSpanKind; x1: Date } | undefined

  for (const point of points) {
    const kind = getPowerEventKind(point.status)
    if (open && open.kind !== kind) {
      spans.push({ ...open, x2: point.time })
      open = undefined
    }
    if (kind && !open) {
      open = { kind, x1: point.time }
    }
  }

  const last = points.at(-1)
  if (open && last) {
    spans.push({ ...open, x2: last.time })
  }

  return spans
}
