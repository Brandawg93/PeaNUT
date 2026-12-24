import { computeStatusSpans, getPowerEventKind } from '@/client/components/line-charts/utils/status-spans'
import { filterByTimeRange } from '@/client/components/line-charts/hooks/useChartData'

const t = (minute: number) => new Date(Date.UTC(2024, 0, 1, 0, minute))

const points = (statuses: Array<string | undefined>) => statuses.map((status, i) => ({ time: t(i), status }))

describe('getPowerEventKind', () => {
  it('detects on battery and low battery flags', () => {
    expect(getPowerEventKind('OL CHRG')).toBeUndefined()
    expect(getPowerEventKind(undefined)).toBeUndefined()
    expect(getPowerEventKind('OB DISCHRG')).toBe('OB')
    expect(getPowerEventKind('OB DISCHRG LB')).toBe('LB')
  })

  it('ignores low battery while on line power', () => {
    expect(getPowerEventKind('OL CHRG LB')).toBeUndefined()
  })

  it('does not match partial flags', () => {
    expect(getPowerEventKind('BOOST')).toBeUndefined()
  })
})

describe('computeStatusSpans', () => {
  it('returns no spans when never on battery', () => {
    expect(computeStatusSpans(points(['OL', 'OL CHRG', undefined]))).toEqual([])
  })

  it('returns no spans for empty data', () => {
    expect(computeStatusSpans([])).toEqual([])
  })

  it('creates a span for an on-battery period in the middle, ending at the recovery point', () => {
    const data = points(['OL', 'OB', 'OB DISCHRG', 'OL CHRG', 'OL'])
    expect(computeStatusSpans(data)).toEqual([{ kind: 'OB', x1: t(1), x2: t(3) }])
  })

  it('reuses the exact time objects of the data points', () => {
    const data = points(['OL', 'OB', 'OL'])
    const [span] = computeStatusSpans(data)
    expect(span.x1).toBe(data[1].time)
    expect(span.x2).toBe(data[2].time)
  })

  it('extends an open span to the last point', () => {
    const data = points(['OL', 'OL', 'OB', 'OB'])
    expect(computeStatusSpans(data)).toEqual([{ kind: 'OB', x1: t(2), x2: t(3) }])
  })

  it('splits spans on OB to LB transitions', () => {
    const data = points(['OL', 'OB', 'OB LB', 'OB LB', 'OL CHRG'])
    expect(computeStatusSpans(data)).toEqual([
      { kind: 'OB', x1: t(1), x2: t(2) },
      { kind: 'LB', x1: t(2), x2: t(4) },
    ])
  })

  it('creates separate spans for separate outages', () => {
    const data = points(['OB', 'OL', 'OL', 'OB', 'OL'])
    expect(computeStatusSpans(data)).toEqual([
      { kind: 'OB', x1: t(0), x2: t(1) },
      { kind: 'OB', x1: t(3), x2: t(4) },
    ])
  })

  it('only considers points kept by the time range filter', () => {
    const data = points(['OB', 'OB', 'OL', 'OL', 'OB', 'OB LB'])
    const now = t(5)
    const visible = filterByTimeRange(data, 3, now)

    expect(visible.map((p) => p.time)).toEqual([t(2), t(3), t(4), t(5)])
    expect(computeStatusSpans(visible)).toEqual([
      { kind: 'OB', x1: t(4), x2: t(5) },
      { kind: 'LB', x1: t(5), x2: t(5) },
    ])
  })

  it('starts a span at the first visible point when an outage is cut by the time range', () => {
    const data = points(['OB', 'OB', 'OB', 'OL'])
    const visible = filterByTimeRange(data, 2, t(3))
    expect(computeStatusSpans(visible)).toEqual([{ kind: 'OB', x1: t(1), x2: t(3) }])
  })
})

describe('filterByTimeRange', () => {
  it('keeps everything when time range is 0', () => {
    const data = points(['OL', 'OB'])
    expect(filterByTimeRange(data, 0, t(100))).toBe(data)
  })
})
