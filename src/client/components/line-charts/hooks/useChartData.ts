import { useEffect, useRef, useState } from 'react'
import { ChartField } from '@/common/types'
import { useChartHistory } from '@/client/context/chart-history'
import { useTimeRange } from '@/client/context/time-range'

export type DataPoint = {
  dataPoint: number | null // null: a period without readings, shown as a gap
  time: Date
  status?: string
}

/**
 * Keep only points within the last `timeRange` minutes (0 keeps everything).
 */
export function filterByTimeRange<T extends { time: Date }>(points: T[], timeRange: number, now = new Date()): T[] {
  if (timeRange === 0) return points

  const cutoffTime = new Date(now)
  cutoffTime.setMinutes(cutoffTime.getMinutes() - timeRange)

  return points.filter((point) => point.time >= cutoffTime)
}

export function useChartData(id: string, updated: Date, field: ChartField, value?: number, status?: string) {
  const [data, setData] = useState<DataPoint[]>([])
  const prevDataRef = useRef(id)
  const isFirstRender = useRef(true)
  const { timeRange } = useTimeRange()
  const history = useChartHistory()
  const historyEnd = history.at(-1)?.time

  useEffect(() => {
    // Check if ID changed - reset data
    if (id !== prevDataRef.current) {
      prevDataRef.current = id
      isFirstRender.current = true
    }

    // On first render or ID change, initialize with current value
    if (isFirstRender.current) {
      isFirstRender.current = false
      // Schedule state update to avoid synchronous setState in effect
      queueMicrotask(() => {
        setData(value === undefined ? [] : [{ dataPoint: value, time: new Date(), status }])
      })
      return
    }

    // On subsequent renders, append data if we have a value
    if (value !== undefined) {
      // Schedule state update to avoid synchronous setState in effect
      queueMicrotask(() => {
        setData((prev) => [...prev, { dataPoint: value, time: new Date(), status }])
      })
    }
  }, [id, value, status, updated])

  // Forget the live points that the history covers, so a page left open doesn't collect them forever
  useEffect(() => {
    if (historyEnd === undefined) return
    queueMicrotask(() => {
      setData((prev) => prev.filter((point) => point.time.getTime() > historyEnd))
    })
  }, [historyEnd])

  // The history first, then the live points after it. Every field has a value (or null) in every history
  // row, so charts with two lines can keep pairing them by position.
  const points: DataPoint[] =
    historyEnd === undefined
      ? data
      : [
          ...history.map((row) => ({
            dataPoint: row.values[field] ?? null,
            time: new Date(row.time),
            status: row.status,
          })),
          ...data.filter((point) => point.time.getTime() > historyEnd),
        ]

  // Filter data based on time range
  return filterByTimeRange(points, timeRange)
}
