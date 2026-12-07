import React from 'react'
import { QueryClient } from '@tanstack/react-query'
import LoadChart from '@/client/components/line-charts/load-chart'
import { DEVICE } from '@/common/types'
import { renderWithProviders, waitForSettings } from '../../../../utils/test-utils'
import { device } from '../../../../__mocks__/chartData'

// Helper function to render LoadChart with common props
const renderLoadChart = async (queryClient: QueryClient, vars: DEVICE['vars']) => {
  const chart = (
    <LoadChart
      id={device.name}
      load={+vars['ups.load'].value}
      status={vars['ups.status']?.value.toString()}
      updated={new Date()}
    />
  )

  const result = renderWithProviders(chart, { queryClient })
  await waitForSettings()
  return result
}

describe('Load', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
    })
  })

  it('renders', async () => {
    const { getByTestId } = await renderLoadChart(queryClient, device.vars)
    expect(getByTestId('load-chart')).toBeInTheDocument()
  })
})
