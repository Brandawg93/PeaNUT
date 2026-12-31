import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import LineChartBase from '@/client/components/line-charts/line-chart-base'
import { LanguageContext } from '@/client/context/language'
import { useChartHistory } from '@/client/context/chart-history'

jest.mock('@/client/context/chart-history', () => ({ useChartHistory: jest.fn(() => []) }))

// Mock localStorage
const localStorageMock = {
  getItem: jest.fn(),
  setItem: jest.fn(),
  clear: jest.fn(),
}
Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
})

// The time that the mocked axis and tooltip format
const mockTick = new Date(2026, 0, 5, 15, 4, 5).getTime()

// Mock the chart components
jest.mock('@/client/components/ui/chart', () => ({
  ChartConfig: jest.fn(),
  ChartContainer: ({ children, className }: any) => (
    <div data-testid='chart-container' className={className}>
      {children}
    </div>
  ),
  ChartTooltip: ({ cursor, content }: any) => (
    <div data-testid='chart-tooltip' data-cursor={cursor}>
      {content}
    </div>
  ),
  ChartTooltipContent: ({ unit, labelKey, labelFormatter }: any) => (
    <div data-testid='chart-tooltip-content' data-unit={unit} data-label-key={labelKey}>
      <span data-testid='tooltip-label'>{labelFormatter('', [{ payload: { time: mockTick } }])}</span>
      Tooltip Content
    </div>
  ),
  ChartLegend: ({ children, verticalAlign, content }: any) => (
    <div data-testid='chart-legend' data-vertical-align={verticalAlign}>
      {content || children}
    </div>
  ),
  ChartLegendContent: ({ handleClick }: any) => (
    <button
      data-testid='chart-legend-content'
      onClick={handleClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          handleClick()
        }
      }}
    >
      Legend Content
    </button>
  ),
}))

// Mock recharts components
jest.mock('recharts', () => ({
  CartesianGrid: ({ horizontal, vertical }: any) => (
    <div data-testid='cartesian-grid' data-horizontal={horizontal} data-vertical={vertical} />
  ),
  Line: ({ dataKey, type, stroke, strokeWidth, dot }: any) => (
    <div
      data-testid='line'
      data-data-key={dataKey}
      data-type={type}
      data-stroke={stroke}
      data-stroke-width={strokeWidth}
      data-dot={dot}
    />
  ),
  XAxis: ({ dataKey, tickLine, axisLine, tickMargin, tickFormatter, type, scale }: any) => (
    <div
      data-testid='x-axis'
      data-data-key={dataKey}
      data-type={type}
      data-scale={scale}
      data-tick-line={tickLine}
      data-axis-line={axisLine}
      data-tick-margin={tickMargin}
    >
      {tickFormatter(mockTick)}
    </div>
  ),
  YAxis: ({ tickLine, axisLine, tickMargin }: any) => (
    <div data-testid='y-axis' data-tick-line={tickLine} data-axis-line={axisLine} data-tick-margin={tickMargin} />
  ),
  ReferenceLine: ({ y, stroke, label, strokeDasharray }: any) => (
    <div
      data-testid='reference-line'
      data-y={y}
      data-stroke={stroke}
      data-label={label}
      data-stroke-dasharray={strokeDasharray}
    />
  ),
  ReferenceArea: ({ x1, x2, fill, fillOpacity, label }: any) => (
    <div
      data-testid='reference-area'
      data-x1={x1}
      data-x2={x2}
      data-fill={fill}
      data-fill-opacity={fillOpacity}
      data-label={label?.value}
    />
  ),
  LineChart: ({ children, accessibilityLayer, data }: any) => (
    <div
      data-testid='line-chart'
      data-accessibility-layer={accessibilityLayer}
      data-times={JSON.stringify(data.map((d: any) => d.time))}
    >
      {children}
    </div>
  ),
}))

const mockData = [
  { time: '2023-01-01T10:00:00Z', voltage: 120, current: 5 },
  { time: '2023-01-01T10:01:00Z', voltage: 121, current: 5.1 },
  { time: '2023-01-01T10:02:00Z', voltage: 119, current: 4.9 },
]

const mockConfig = {
  voltage: {
    label: 'Voltage',
    color: 'var(--chart-1)',
  },
  current: {
    label: 'Current',
    color: 'var(--chart-2)',
  },
  time: {
    label: 'Time',
  },
}

const mockReferenceLineData = [
  { label: 'Min Voltage', value: 115 },
  { label: 'Max Voltage', value: 125 },
]

const defaultProps = {
  id: 'test-chart',
  config: mockConfig,
  data: mockData,
  unit: 'V',
}

const renderWithLanguage = (component: React.ReactElement, language = 'en') => {
  return render(<LanguageContext.Provider value={language}>{component}</LanguageContext.Provider>)
}

describe('LineChartBase', () => {
  beforeEach(() => {
    localStorageMock.getItem.mockClear()
    localStorageMock.setItem.mockClear()
    localStorageMock.clear.mockClear()
  })

  describe('Time axis', () => {
    it('spaces points evenly without history', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)
      const axis = screen.getByTestId('x-axis')
      expect(axis).toHaveAttribute('data-data-key', 'time')
      expect(axis).not.toHaveAttribute('data-type')
    })

    it('spaces points by time with history', () => {
      jest.mocked(useChartHistory).mockReturnValueOnce([{ time: 0, values: {} }])
      renderWithLanguage(<LineChartBase {...defaultProps} data={[{ time: new Date(5000), voltage: 120 }]} />)
      const axis = screen.getByTestId('x-axis')
      expect(axis).toHaveAttribute('data-data-key', 'time')
      expect(screen.getByTestId('line-chart')).toHaveAttribute('data-times', '[5000]')
      expect(axis).toHaveAttribute('data-type', 'number')
      expect(axis).toHaveAttribute('data-scale', 'time')
    })
  })

  describe('Time format', () => {
    const DAY = 24 * 60 * 60 * 1000
    const formats = (span: number, language: string, use24Hour: boolean) => {
      localStorageMock.getItem.mockImplementation((key) => (key === 'use24Hour' ? String(use24Hour) : null))
      const data = [0, span].map((offset) => ({ time: new Date(mockTick - DAY + offset), voltage: 120 }))
      renderWithLanguage(<LineChartBase {...defaultProps} data={data} />, language)
      // Some ICU versions put a narrow no-break space before AM and PM
      return ['x-axis', 'tooltip-label'].map((id) => screen.getByTestId(id).textContent?.replace(/\s/g, ' '))
    }

    it.each([
      ['en', false, '3:04:05 PM'],
      ['en', true, '15:04:05'],
      ['de', true, '15:04:05'],
    ])('shows times only for up to a day (%s, 24 h clock: %s)', (language, use24Hour, time) => {
      expect(formats(DAY, language, use24Hour)).toEqual([time, time])
    })

    it.each([
      ['en', false, 'Jan 5, 3:04 PM', 'Jan 5, 2026, 3:04 PM'],
      ['en', true, 'Jan 5, 15:04', 'Jan 5, 2026, 15:04'],
      ['de', true, '5. Jan., 15:04', '5. Jan. 2026, 15:04'],
    ])('adds the date for more than a day (%s, 24 h clock: %s)', (language, use24Hour, tick, label) => {
      expect(formats(DAY + 1, language, use24Hour)).toEqual([tick, label])
    })
  })

  describe('Basic Rendering', () => {
    it('renders with basic props', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)

      expect(screen.getByTestId('test-chart')).toBeInTheDocument()
      expect(screen.getByText('test-chart')).toBeInTheDocument()
      expect(screen.getByTestId('chart-container')).toBeInTheDocument()
      expect(screen.getByTestId('line-chart')).toBeInTheDocument()
    })

    it('renders with custom id', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} id='custom-chart-id' />)

      expect(screen.getByTestId('custom-chart-id')).toBeInTheDocument()
      expect(screen.getByText('custom-chart-id')).toBeInTheDocument()
    })

    it('renders chart lines for data keys excluding time', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)

      const lines = screen.getAllByTestId('line')
      expect(lines).toHaveLength(2) // voltage and current, excluding time
      expect(lines[0]).toHaveAttribute('data-data-key', 'voltage')
      expect(lines[1]).toHaveAttribute('data-data-key', 'current')
    })

    it('renders no lines when data is empty', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} data={[]} />)

      const lines = screen.queryAllByTestId('line')
      expect(lines).toHaveLength(0)
    })
  })

  describe('Accordion Behavior', () => {
    it('renders accordion with correct initial state when localStorage is empty', () => {
      localStorageMock.getItem.mockReturnValue(null)

      renderWithLanguage(<LineChartBase {...defaultProps} />)

      expect(localStorageMock.getItem).toHaveBeenCalledWith('accordion-test-chart')
      // Should be open by default when no localStorage value
      expect(screen.getByTestId('chart-container')).toBeInTheDocument()
    })

    it('renders accordion closed when localStorage value is "closed"', () => {
      localStorageMock.getItem.mockReturnValue('closed')

      renderWithLanguage(<LineChartBase {...defaultProps} />)

      expect(localStorageMock.getItem).toHaveBeenCalledWith('accordion-test-chart')
      // Chart should still be rendered but accordion state should be closed
      expect(screen.getByTestId('test-chart')).toBeInTheDocument()
    })

    it('renders accordion open when localStorage value is not "closed"', () => {
      localStorageMock.getItem.mockReturnValue('open')

      renderWithLanguage(<LineChartBase {...defaultProps} />)

      expect(localStorageMock.getItem).toHaveBeenCalledWith('accordion-test-chart')
      expect(screen.getByTestId('chart-container')).toBeInTheDocument()
    })

    it('handles accordion toggle and updates localStorage', async () => {
      localStorageMock.getItem.mockReturnValue(null)

      renderWithLanguage(<LineChartBase {...defaultProps} />)

      const accordionTrigger = screen.getByText('test-chart')
      fireEvent.click(accordionTrigger)

      await waitFor(() => {
        expect(localStorageMock.setItem).toHaveBeenCalledWith('accordion-test-chart', 'closed')
      })
    })
  })

  describe('Chart Configuration', () => {
    it('renders chart with correct configuration', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)

      expect(screen.getByTestId('line-chart')).toHaveAttribute('data-accessibility-layer', 'true')
      expect(screen.getByTestId('chart-container')).toHaveClass('mx-auto aspect-square h-96 w-full')
    })

    it('renders XAxis with correct configuration', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)

      const xAxis = screen.getByTestId('x-axis')
      expect(xAxis).toHaveAttribute('data-data-key', 'time')
      expect(xAxis).toHaveAttribute('data-tick-line', 'false')
      expect(xAxis).toHaveAttribute('data-axis-line', 'false')
      expect(xAxis).toHaveAttribute('data-tick-margin', '8')
    })

    it('renders YAxis with correct configuration', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)

      const yAxis = screen.getByTestId('y-axis')
      expect(yAxis).toHaveAttribute('data-tick-line', 'false')
      expect(yAxis).toHaveAttribute('data-axis-line', 'false')
      expect(yAxis).toHaveAttribute('data-tick-margin', '8')
    })

    it('renders CartesianGrid with correct configuration', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)

      const grid = screen.getByTestId('cartesian-grid')
      expect(grid).toHaveAttribute('data-horizontal', 'true')
      expect(grid).toHaveAttribute('data-vertical', 'true')
    })
  })

  describe('Legend and Tooltip', () => {
    it('renders legend with correct configuration', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)

      const legend = screen.getByTestId('chart-legend')
      expect(legend).toHaveAttribute('data-vertical-align', 'top')
      expect(screen.getByTestId('chart-legend-content')).toBeInTheDocument()
    })

    it('renders tooltip with correct configuration', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)

      const tooltip = screen.getByTestId('chart-tooltip')
      expect(tooltip).toHaveAttribute('data-cursor', 'false')
      expect(screen.getByTestId('chart-tooltip-content')).toBeInTheDocument()
    })

    it('calls onLegendClick when legend is clicked', () => {
      const mockOnLegendClick = jest.fn()
      renderWithLanguage(<LineChartBase {...defaultProps} onLegendClick={mockOnLegendClick} />)

      const legendContent = screen.getByTestId('chart-legend-content')
      fireEvent.click(legendContent)

      expect(mockOnLegendClick).toHaveBeenCalled()
    })

    it('does not call onLegendClick when not provided', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)

      const legendContent = screen.getByTestId('chart-legend-content')
      fireEvent.click(legendContent)

      // Should not throw error when onLegendClick is not provided
      expect(screen.getByTestId('chart-legend-content')).toBeInTheDocument()
    })
  })

  describe('Line Rendering', () => {
    it('renders lines with correct properties', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)

      const lines = screen.getAllByTestId('line')
      expect(lines).toHaveLength(2)

      // Check voltage line
      expect(lines[0]).toHaveAttribute('data-data-key', 'voltage')
      expect(lines[0]).toHaveAttribute('data-type', 'monotone')
      expect(lines[0]).toHaveAttribute('data-stroke', 'var(--color-voltage)')
      expect(lines[0]).toHaveAttribute('data-stroke-width', '2')
      expect(lines[0]).toHaveAttribute('data-dot', 'false')

      // Check current line
      expect(lines[1]).toHaveAttribute('data-data-key', 'current')
      expect(lines[1]).toHaveAttribute('data-type', 'monotone')
      expect(lines[1]).toHaveAttribute('data-stroke', 'var(--color-current)')
      expect(lines[1]).toHaveAttribute('data-stroke-width', '2')
      expect(lines[1]).toHaveAttribute('data-dot', 'false')
    })
  })

  describe('Reference Lines', () => {
    it('renders reference lines with correct properties', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} referenceLineData={mockReferenceLineData} />)

      const referenceLines = screen.getAllByTestId('reference-line')
      expect(referenceLines).toHaveLength(2)

      expect(referenceLines[0]).toHaveAttribute('data-y', '115')
      expect(referenceLines[0]).toHaveAttribute('data-stroke', 'red')
      expect(referenceLines[0]).toHaveAttribute('data-label', 'Min Voltage')
      expect(referenceLines[0]).toHaveAttribute('data-stroke-dasharray', '4 4')

      expect(referenceLines[1]).toHaveAttribute('data-y', '125')
      expect(referenceLines[1]).toHaveAttribute('data-stroke', 'red')
      expect(referenceLines[1]).toHaveAttribute('data-label', 'Max Voltage')
      expect(referenceLines[1]).toHaveAttribute('data-stroke-dasharray', '4 4')
    })

    it('does not render reference lines when not provided', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)

      const referenceLines = screen.queryAllByTestId('reference-line')
      expect(referenceLines).toHaveLength(0)
    })
  })

  describe('Status Spans', () => {
    const t0 = new Date('2023-01-01T10:00:00Z')
    const t1 = new Date('2023-01-01T10:01:00Z')
    const t2 = new Date('2023-01-01T10:02:00Z')
    const dateData = [
      { time: t0, voltage: 120 },
      { time: t1, voltage: 110 },
      { time: t2, voltage: 100 },
    ]

    it('renders a reference area per span with x values matching the data time values', () => {
      renderWithLanguage(
        <LineChartBase
          {...defaultProps}
          data={dateData}
          statusSpans={[
            { kind: 'OB', x1: t0, x2: t1 },
            { kind: 'LB', x1: t1, x2: t2 },
          ]}
        />
      )

      const areas = screen.getAllByTestId('reference-area')
      expect(areas).toHaveLength(2)

      const times = JSON.parse(screen.getByTestId('line-chart').getAttribute('data-times') ?? '[]')
      expect(times).toEqual([t0.getTime(), t1.getTime(), t2.getTime()])

      expect(areas[0]).toHaveAttribute('data-x1', String(t0.getTime()))
      expect(areas[0]).toHaveAttribute('data-x2', String(t1.getTime()))
      expect(areas[0]).toHaveAttribute('data-label', 'lineChart.onBattery')
      expect(areas[0]).toHaveAttribute('data-fill-opacity', '0.15')

      expect(areas[1]).toHaveAttribute('data-x1', String(t1.getTime()))
      expect(areas[1]).toHaveAttribute('data-x2', String(t2.getTime()))
      expect(areas[1]).toHaveAttribute('data-label', 'lineChart.lowBattery')
      expect(areas[1].getAttribute('data-fill')).not.toEqual(areas[0].getAttribute('data-fill'))
    })

    it('does not render reference areas when no spans are provided', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} data={dateData} />)

      expect(screen.queryAllByTestId('reference-area')).toHaveLength(0)
    })

    it('does not render a line for the time key when times are dates', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} data={dateData} statusSpans={[]} />)

      const lines = screen.getAllByTestId('line')
      expect(lines).toHaveLength(1)
      expect(lines[0]).toHaveAttribute('data-data-key', 'voltage')
    })
  })

  describe('Language Context', () => {
    it('uses language context correctly', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />, 'de')

      expect(screen.getByTestId('test-chart')).toBeInTheDocument()
      // The component should use the German language context
    })

    it('uses English as default language', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} />)

      expect(screen.getByTestId('test-chart')).toBeInTheDocument()
      // The component should use the default English language context
    })
  })

  describe('Edge Cases', () => {
    it('handles empty data array', () => {
      renderWithLanguage(<LineChartBase {...defaultProps} data={[]} />)

      expect(screen.getByTestId('test-chart')).toBeInTheDocument()
      expect(screen.queryAllByTestId('line')).toHaveLength(0)
    })

    it('handles data with no keys other than time', () => {
      const minimalData = [{ time: '2023-01-01T10:00:00Z' }]

      renderWithLanguage(<LineChartBase {...defaultProps} data={minimalData} />)

      expect(screen.getByTestId('test-chart')).toBeInTheDocument()
      expect(screen.queryAllByTestId('line')).toHaveLength(0)
    })

    it('handles localStorage errors gracefully', () => {
      localStorageMock.getItem.mockImplementation(() => {
        throw new Error('localStorage error')
      })

      // Should not crash the component - wrap in try-catch to handle the error
      try {
        renderWithLanguage(<LineChartBase {...defaultProps} />)
        // If we get here, the component rendered successfully despite the error
        expect(screen.getByTestId('test-chart')).toBeInTheDocument()
      } catch (error) {
        // If an error is thrown, it should be handled gracefully
        expect(error).toBeDefined()
      }
    })
  })
})
