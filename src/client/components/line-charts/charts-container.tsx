'use client'

import React, { useMemo } from 'react'
import { VARS, DeviceData } from '@/common/types'
import { ChartHistoryProvider, GetChartHistoryAction } from '@/client/context/chart-history'
import VoltsChart from '@/client/components/line-charts/volts-chart'
import WattsChart from '@/client/components/line-charts/watts-chart'
import VoltAmpsChart from '@/client/components/line-charts/volt-amps-chart'
import TemperatureChart from '@/client/components/line-charts/temperature-chart'
import LoadChart from '@/client/components/line-charts/load-chart'

type Props = Readonly<{
  vars: VARS
  data: DeviceData
  name: string
  getChartHistoryAction?: GetChartHistoryAction
}>

export default function ChartsContainer({ vars, data, getChartHistoryAction }: Props) {
  const status = vars['ups.status']?.value?.toString()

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
            status={status}
          />
        </div>
      ) : (
        <></>
      ),
    [vars, data.updated, data.device.id, status]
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
          status={status}
        />
      </div>
    )
  }, [vars, data.updated, data.device.id, status])

  const wattsWrapper = useMemo(
    () =>
      vars['ups.realpower'] ? (
        <div className='mb-4'>
          <WattsChart
            id={data.device.id}
            realpower={+vars['ups.realpower'].value}
            realpowerNominal={+vars['ups.realpower.nominal']?.value}
            updated={data.updated}
            status={status}
          />
        </div>
      ) : (
        <></>
      ),
    [vars, data.updated, data.device.id, status]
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
            status={status}
          />
        </div>
      ) : (
        <></>
      ),
    [vars, data.updated, data.device.id, status]
  )

  const loadWrapper = useMemo(
    () =>
      vars['ups.load'] ? (
        <div className='mb-4'>
          <LoadChart id={data.device.id} load={+vars['ups.load'].value} updated={data.updated} status={status} />
        </div>
      ) : (
        <></>
      ),
    [vars, data.updated, data.device.id, status]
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
      {loadWrapper}
    </ChartHistoryProvider>
  )
}
