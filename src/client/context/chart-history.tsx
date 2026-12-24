'use client'

import React, { createContext, useContext, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ChartHistory, ChartHistoryResult, DeviceCommandTarget } from '@/common/types'
import { LanguageContext } from '@/client/context/language'
import { useSettings } from '@/client/context/settings'
import { useTimeRange } from '@/client/context/time-range'

// Loading the history again moves it forward, so the live points it then covers can be dropped
const RELOAD_INTERVAL_MS = 5 * 60 * 1000

const NO_HISTORY: ChartHistory = []

const ChartHistoryContext = createContext<ChartHistory>(NO_HISTORY)

/** Readings from before the page was opened; empty unless INFLUX_READ_HISTORY is on. */
export const useChartHistory = () => useContext(ChartHistoryContext)

export type GetChartHistoryAction = (
  deviceId: string,
  rangeMinutes: number,
  endpoint?: Pick<DeviceCommandTarget, 'host' | 'port'>
) => Promise<ChartHistoryResult>

type Props = Readonly<{
  deviceId: string
  endpoint?: Pick<DeviceCommandTarget, 'host' | 'port'>
  getChartHistoryAction?: GetChartHistoryAction
  children: React.ReactNode
}>

export function ChartHistoryProvider({ deviceId, endpoint, getChartHistoryAction, children }: Props) {
  const lng = useContext<string>(LanguageContext)
  const { t } = useTranslation(lng)
  const { settings } = useSettings()
  const { timeRange } = useTimeRange()
  const host = endpoint?.host
  const port = endpoint?.port

  const enabled = !!getChartHistoryAction && settings.INFLUX_READ_HISTORY === true

  const { data, isError } = useQuery({
    queryKey: ['chartHistory', deviceId, host, port, timeRange],
    enabled,
    queryFn: async (): Promise<ChartHistory> => {
      const target = host !== undefined && port !== undefined ? { host, port } : undefined
      const result = await getChartHistoryAction!(deviceId, timeRange, target)
      // Throwing keeps the history that was already loaded
      if (result.status === 'unavailable') throw new Error('Chart history unavailable')
      if (result.status === 'disabled') return NO_HISTORY
      // Live points are timed by this browser's clock, the history by the server's
      const offset = Date.now() - result.now
      return result.history.map((row) => ({ ...row, time: row.time + offset }))
    },
    retry: false,
    staleTime: 0,
    refetchInterval: RELOAD_INTERVAL_MS,
    // While another time range loads, keep showing the current one, but never another device's
    placeholderData: (previous, previousQuery) => {
      const [, ...previousTarget] = previousQuery?.queryKey ?? []
      return previousTarget[0] === deviceId && previousTarget[1] === host && previousTarget[2] === port
        ? previous
        : undefined
    },
  })

  // A disabled query keeps its last data: don't show it once the option is off
  const history = useMemo(() => (enabled && data) || NO_HISTORY, [enabled, data])

  return (
    <ChartHistoryContext.Provider value={history}>
      {enabled && isError && (
        <output className='text-muted-foreground mb-2 block text-sm' data-testid='chart-history-unavailable'>
          {t('chartHistory.unavailable')}
        </output>
      )}
      {children}
    </ChartHistoryContext.Provider>
  )
}
