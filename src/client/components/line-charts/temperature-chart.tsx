import React, { useEffect, useMemo, useRef, useState, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { LanguageContext } from '@/client/context/language'
import LineChart from './line-chart-base'
import type { LegendPayload } from 'recharts'
import { BaseChartProps } from './types/chart-types'
import { useTemperatureUnit } from '@/client/context/settings'
import { useChartHistory } from '@/client/context/chart-history'
import { useTimeRange } from '@/client/context/time-range'
import { ChartField } from '@/common/types'

type Props = Readonly<
  BaseChartProps & {
    ambientTemperature?: string | number
    batteryTemperature?: string | number
    upsTemperature?: string | number
  }
>

const temperatureKeys = ['ambientTemperature', 'batteryTemperature', 'upsTemperature'] as const

type TemperatureKey = (typeof temperatureKeys)[number]

const fieldByKey: Record<TemperatureKey, ChartField> = {
  ambientTemperature: 'ambient.temperature',
  batteryTemperature: 'battery.temperature',
  upsTemperature: 'ups.temperature',
}

function validTemperature(value?: string | number): number | undefined {
  if (value === undefined || (typeof value === 'string' && value.trim() === '')) return undefined
  const temperature = Number(value)
  // Some NUT drivers report -1 when a temperature sensor is unavailable.
  return Number.isFinite(temperature) && temperature !== -1 ? temperature : undefined
}

const convertTemperature = (value: number | null, unit: 'celsius' | 'fahrenheit') =>
  value !== null && unit === 'fahrenheit' ? Math.round((value * (9 / 5) + 32) * 10) / 10 : value

type LiveRow = {
  time: number
  values: Record<TemperatureKey, number | undefined>
}

export default function TemperatureChart({
  id,
  updated,
  ambientTemperature,
  batteryTemperature,
  upsTemperature,
}: Props) {
  const lng = useContext<string>(LanguageContext)
  const { t } = useTranslation(lng)
  const temperatureUnit = useTemperatureUnit()
  const history = useChartHistory()
  const { timeRange } = useTimeRange()
  const [hiddenSeries, setHiddenSeries] = useState<string[]>([])

  // The temperature chart records one row per poll, keyed by the poll's own time, so
  // a sensor without a valid reading at a poll leaves a gap in its own line instead
  // of shifting or joining the readings either side of it. The other charts use
  // useChartData; this one needs all three sensors in the same row, so it keeps its
  // own live rows and takes the InfluxDB history from the same context the hook uses.
  const [liveRows, setLiveRows] = useState<LiveRow[]>([])
  const [now, setNow] = useState<number>(0)
  const lastPollRef = useRef<{ id: string; stamp: number } | undefined>(undefined)
  useEffect(() => {
    const stamp = new Date(updated).getTime()
    if (Number.isNaN(stamp)) return
    const values: LiveRow['values'] = {
      ambientTemperature: validTemperature(ambientTemperature),
      batteryTemperature: validTemperature(batteryTemperature),
      upsTemperature: validTemperature(upsTemperature),
    }
    if (!lastPollRef.current || lastPollRef.current.id !== id) {
      lastPollRef.current = { id, stamp }
      queueMicrotask(() => {
        setLiveRows([{ time: stamp, values }])
        setNow(Date.now())
      })
      return
    }
    if (lastPollRef.current.stamp !== stamp) {
      lastPollRef.current = { id, stamp }
      queueMicrotask(() => {
        setLiveRows((prev) => [...prev, { time: stamp, values }])
        setNow(Date.now())
      })
    }
  }, [id, updated, ambientTemperature, batteryTemperature, upsTemperature])

  const historyEnd = history.at(-1)?.time

  // A series is only offered while it has a real reading inside the selected time
  // range, so availability is judged on the filtered rows, not on everything seen.
  const { chartData, availableSeries } = useMemo(() => {
    const rows: Array<{ time: number; values: Partial<Record<TemperatureKey, number | null>> }> = [
      ...history.map((row) => ({
        time: row.time,
        values: Object.fromEntries(temperatureKeys.map((key) => [key, row.values[fieldByKey[key]] ?? null])),
      })),
      // Forget the live rows the history covers, like useChartData does
      ...liveRows
        .filter((row) => historyEnd === undefined || row.time > historyEnd)
        .map((row) => ({ time: row.time, values: row.values })),
    ]
    const cutoff = timeRange === 0 ? Number.NEGATIVE_INFINITY : now - timeRange * 60 * 1000
    const visible = rows.filter((row) => row.time >= cutoff).sort((a, b) => a.time - b.time)
    const available = temperatureKeys.filter((key) => visible.some((row) => row.values[key] != null))
    return {
      availableSeries: available,
      chartData: visible.map((row) => ({
        time: new Date(row.time),
        ...Object.fromEntries(
          available.map((key) => [
            key,
            !hiddenSeries.includes(key) && row.values[key] !== undefined
              ? convertTemperature(row.values[key] ?? null, temperatureUnit)
              : undefined,
          ])
        ),
      })),
    }
  }, [history, liveRows, historyEnd, timeRange, hiddenSeries, temperatureUnit, now])

  const handleLegendClick = (payload: LegendPayload) => {
    const key = payload.value
    if (typeof key !== 'string') return
    setHiddenSeries((prev) => (prev.includes(key) ? prev.filter((value) => value !== key) : [...prev, key]))
  }

  if (availableSeries.length === 0) return null

  return (
    <LineChart
      id='temperature-chart'
      showDots
      onLegendClick={handleLegendClick}
      config={{
        time: {
          label: 'Time',
        },
        ...Object.fromEntries(
          availableSeries.map((key) => [
            key,
            {
              label: t(`temperatureChart.${key}`),
              color: `var(--chart-${temperatureKeys.indexOf(key) + 1})`,
            },
          ])
        ),
      }}
      unit={temperatureUnit === 'fahrenheit' ? '°F' : '°C'}
      data={chartData}
    />
  )
}
