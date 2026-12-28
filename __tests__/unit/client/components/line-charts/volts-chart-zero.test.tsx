import React from 'react'
import { render } from '@testing-library/react'
import VoltsChart from '@/client/components/line-charts/volts-chart'
import LineChartBase from '@/client/components/line-charts/line-chart-base'
import { LanguageContext } from '@/client/context/language'
import { useChartData } from '@/client/components/line-charts/hooks/useChartData'

jest.mock('@/client/components/line-charts/line-chart-base', () => jest.fn(() => null))
jest.mock('@/client/components/line-charts/hooks/useChartData', () => ({
  useChartData: jest.fn(),
}))

const mockedLineChart = LineChartBase as jest.MockedFunction<typeof LineChartBase>
const mockedUseChartData = useChartData as jest.MockedFunction<typeof useChartData>

type ChartProps = { data: Array<{ inputVoltage?: number; outputVoltage?: number }> }

const renderChart = (inputVoltage: number, outputVoltage: number) =>
  render(
    <LanguageContext.Provider value='en'>
      <VoltsChart id='ups' inputVoltage={inputVoltage} outputVoltage={outputVoltage} updated={new Date()} />
    </LanguageContext.Provider>
  )

const lastData = () => {
  const lastCall = mockedLineChart.mock.calls[mockedLineChart.mock.calls.length - 1]
  if (!lastCall) {
    throw new Error('LineChartBase was not called')
  }
  return (lastCall[0] as unknown as ChartProps).data
}

describe('VoltsChart zero readings', () => {
  beforeEach(() => {
    mockedLineChart.mockClear()
    mockedUseChartData.mockReset()
    mockedUseChartData.mockImplementation(() => [{ dataPoint: 0, time: new Date('2024-01-01T00:00:00Z') }])
  })

  it('keeps the voltage lines when the current readings are 0 V', () => {
    renderChart(0, 0)

    const data = lastData()
    expect(data[0]?.inputVoltage).toBe(0)
    expect(data[0]?.outputVoltage).toBe(0)
  })

  it('hides the voltage lines when the readings are unavailable', () => {
    renderChart(Number.NaN, Number.NaN)

    const data = lastData()
    expect(data[0]?.inputVoltage).toBeUndefined()
    expect(data[0]?.outputVoltage).toBeUndefined()
  })
})
