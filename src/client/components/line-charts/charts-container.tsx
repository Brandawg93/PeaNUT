'use client'

import React, { useMemo } from 'react'
import { VARS, DeviceData } from '@/common/types'
import { ChartHistoryProvider, GetChartHistoryAction } from '@/client/context/chart-history'
import VoltsChart from '@/client/components/line-charts/volts-chart'
import WattsChart from '@/client/components/line-charts/watts-chart'
import VoltAmpsChart from '@/client/components/line-charts/volt-amps-chart'
import TemperatureChart from '@/client/components/line-charts/temperature-chart'
import { getUpsMetrics } from '@/lib/ups-metrics'

type Props = Readonly<{
  vars: VARS
  data: DeviceData
  name: string
  getChartHistoryAction?: GetChartHistoryAction
}>

export default function ChartsContainer({ vars, data, getChartHistoryAction }: Props) {
  const { realpower, realpowerNominal } = getUpsMetrics(vars)

  const voltageWrapper = useMemo(
    () =>
      vars['input.voltage'] ? (
        <div className='mb-4'>
          <VoltsChart
            id={data.device.id}
            inputVoltage={+vars['input.voltage'].value}
            inputVoltageNominal={+vars['input.voltage.nominal']?.value}
            outputVoltage={+vars['output.voltage']?.value}
            outputVoltageNominal={+vars['output.voltage.nominal']?.value}
            updated={data.updated}
          />
        </div>
      ) : (
        <></>
      ),
    [vars, data.updated, data.device.id]
  )

  const temperatureWrapper = useMemo(() => {
    const hasAmbientTemperature = vars['ambient.temperature']
    const hasBatteryTemperature = vars['battery.temperature']

    if (!hasAmbientTemperature && !hasBatteryTemperature) {
      return <></>
    }

    return (
      <div className='mb-4'>
        <TemperatureChart
          id={data.device.id}
          ambientTemperature={hasAmbientTemperature ? +hasAmbientTemperature.value : undefined}
          batteryTemperature={hasBatteryTemperature ? +hasBatteryTemperature.value : undefined}
          updated={data.updated}
        />
      </div>
    )
  }, [vars, data.updated, data.device.id])

  const wattsWrapper = useMemo(
    () =>
      realpower !== undefined ? (
        <div className='mb-4'>
          <WattsChart
            id={data.device.id}
            realpower={realpower}
            realpowerNominal={realpowerNominal}
            updated={data.updated}
          />
        </div>
      ) : (
        <></>
      ),
    [realpower, realpowerNominal, data.updated, data.device.id]
  )

  const voltAmpsWrapper = useMemo(
    () =>
      vars['ups.power'] ? (
        <div className='mb-4'>
          <VoltAmpsChart
            id={data.device.id}
            power={+vars['ups.power'].value}
            powerNominal={+vars['ups.power.nominal']?.value}
            updated={data.updated}
          />
        </div>
      ) : (
        <></>
      ),
    [vars, data.updated, data.device.id]
  )

  return (
    <ChartHistoryProvider
      deviceId={data.device.id}
      endpoint={data.commandTarget}
      getChartHistoryAction={getChartHistoryAction}
    >
      {voltageWrapper}
      {temperatureWrapper}
      {wattsWrapper}
      {voltAmpsWrapper}
    </ChartHistoryProvider>
  )
}
