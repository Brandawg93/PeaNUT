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
    power?: number
    powerNominal?: number
  }
>

export default function VoltAmpsChart({ id, power, powerNominal, updated, status }: Props) {
  const lng = useContext<string>(LanguageContext)
  const { t } = useTranslation(lng)
  const [showPower, setShowPower] = useState<boolean>(true)
  const powerData = useChartData(id, updated, 'ups.power', power, status)

  const referenceLineData = powerNominal ? [{ label: t('voltAmpsChart.nominalPower'), value: powerNominal }] : []

  const handleLegendClick = (payload: LegendPayload) => {
    if (payload.value === 'power') {
      setShowPower(!showPower)
    }
  }

  return (
    <LineChart
      id='volt-amps-chart'
      onLegendClick={handleLegendClick}
      referenceLineData={referenceLineData}
      statusSpans={computeStatusSpans(powerData)}
      config={{
        time: {
          label: 'Time',
        },
        power: {
          label: t('voltAmpsChart.power'),
          color: 'var(--chart-1)',
        },
      }}
      unit='VA'
      data={powerData.map((v) => ({
        time: v.time,
        power: showPower ? v.dataPoint : undefined,
      }))}
    />
  )
}
