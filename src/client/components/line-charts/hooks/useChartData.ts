import { useEffect, useRef, useState } from 'react'
import { useTimeRange } from '@/client/context/time-range'

export type DataPoint = {
  dataPoint: number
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

export function useChartData(id: string, updated: Date, value?: number, status?: string) {
  const [data, setData] = useState<DataPoint[]>([])
  const prevDataRef = useRef(id)
  const isFirstRender = useRef(true)
  const { timeRange } = useTimeRange()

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

  // Filter data based on time range
  return filterByTimeRange(data, timeRange)
}
