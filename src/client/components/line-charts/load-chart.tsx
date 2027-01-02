import React, { useState, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { LanguageContext } from '@/client/context/language'
import './charts.css'
import LineChart from './line-chart-base'
import type { LegendPayload } from 'recharts'
import { useChartData } from './hooks/useChartData'
import { BaseChartProps } from './types/chart-types'
import { computeStatusSpans } from './utils/status-spans'

type Props = Readonly<
  BaseChartProps & {
    load?: number
  }
>

export default function LoadChart({ id, load, updated, status }: Props) {
  const lng = useContext<string>(LanguageContext)
  const { t } = useTranslation(lng)
  const [showLoad, setShowLoad] = useState<boolean>(true)
  const loadData = useChartData(id, updated, 'ups.load', load, status)

  const referenceLineData = [{ label: t('loadChart.maxLoad'), value: 100 }]

  const handleLegendClick = (payload: LegendPayload) => {
    if (payload.value === 'load') {
      setShowLoad(!showLoad)
    }
  }

  return (
    <LineChart
      id='load-chart'
      onLegendClick={handleLegendClick}
      referenceLineData={referenceLineData}
      statusSpans={computeStatusSpans(loadData)}
      config={{
        time: {
          label: 'Time',
        },
        load: {
          label: t('loadChart.load'),
          color: 'var(--chart-3)',
        },
      }}
      unit='%'
      data={loadData.map((v) => ({
        time: v.time,
        load: showLoad ? v.dataPoint : undefined,
      }))}
    />
  )
}
