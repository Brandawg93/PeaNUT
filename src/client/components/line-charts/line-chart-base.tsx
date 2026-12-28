import React, { useContext, useEffect, useRef, useState } from 'react'
import { Card, CardContent } from '@/client/components/ui/card'
import {
  ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
} from '@/client/components/ui/chart'
import { CartesianGrid, Line, LineChart, XAxis, YAxis, ReferenceLine } from 'recharts'
import type { LegendPayload, XAxisProps } from 'recharts'
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '@/client/components/ui/accordion'
import { useChartHistory } from '@/client/context/chart-history'
import { LanguageContext } from '@/client/context/language'
import { useTranslation } from 'react-i18next'
import { getLocalStorageItem, setLocalStorageItem } from '@/lib/utils'

type ReferenceLineData = Array<{ label: string; value: number }>

type Props = Readonly<{
  id: string
  config: ChartConfig
  data: any[]
  unit: string
  showDots?: boolean
  onLegendClick?: (payload: LegendPayload) => void
  referenceLineData?: ReferenceLineData
}>

export default function LineChartBase(props: Props) {
  const { referenceLineData, id, config, data, unit, onLegendClick, showDots = false } = props
  const lng = useContext<string>(LanguageContext)
  const { t } = useTranslation(lng)
  // Live points are evenly spaced, near enough. History is averaged over longer periods than they are apart,
  // so together they need a true time axis.
  const timeAxis: XAxisProps =
    useChartHistory().length > 0
      ? {
          type: 'number',
          scale: 'time',
          domain: ['dataMin', 'dataMax'],
          dataKey: (point: { time: Date }) => point.time.getTime(),
        }
      : { dataKey: 'time' }

  // Track the previous id to detect changes
  const prevIdRef = useRef(id)

  // Initialize accordion value from localStorage
  const [accordionValue, setAccordionValue] = useState<string | undefined>(() => {
    const storedState = getLocalStorageItem(`accordion-${id}`)
    return storedState === 'closed' ? undefined : id
  })

  // Update accordion value when id changes
  useEffect(() => {
    if (id !== prevIdRef.current) {
      prevIdRef.current = id
      const storedState = getLocalStorageItem(`accordion-${id}`)
      const newValue = storedState === 'closed' ? undefined : id
      // Use queueMicrotask to defer setState and avoid synchronous setState in effect warning
      queueMicrotask(() => {
        setAccordionValue(newValue)
      })
    }
  }, [id])

  const handleAccordionChange = (value: string) => {
    setLocalStorageItem(`accordion-${id}`, value === id ? 'open' : 'closed')
    setAccordionValue(value)
  }

  return (
    <Card className='border-border-card bg-card w-full border p-3 shadow-none' data-testid={id}>
      <CardContent className='p-0!'>
        <Accordion
          type='single'
          collapsible
          className='w-full'
          value={accordionValue}
          onValueChange={handleAccordionChange}
        >
          <AccordionItem value={id} className='border-b-0!'>
            <AccordionTrigger className='cursor-pointer p-0 hover:underline'>{t(id)}</AccordionTrigger>
            <AccordionContent className='pb-0!'>
              <ChartContainer config={config} className='mx-auto aspect-square h-96 w-full' dir='ltr'>
                <LineChart accessibilityLayer data={data}>
                  <XAxis
                    {...timeAxis}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    tickFormatter={(timeStr: string | number) =>
                      new Date(timeStr).toLocaleTimeString(lng, {
                        hour: 'numeric',
                        minute: 'numeric',
                        second: 'numeric',
                        hour12: getLocalStorageItem('use24Hour') !== 'true',
                      })
                    }
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    domain={[
                      (dataMin: number) =>
                        referenceLineData !== undefined
                          ? Math.min(dataMin, ...referenceLineData.map((l) => l.value))
                          : dataMin,
                      (dataMax: number) =>
                        referenceLineData !== undefined
                          ? Math.max(dataMax, ...referenceLineData.map((l) => l.value))
                          : dataMax,
                    ]}
                    tickMargin={8}
                    tickFormatter={(value) => `${value}${unit}`}
                  />
                  <ChartLegend
                    verticalAlign='top'
                    content={
                      <ChartLegendContent handleClick={(e: LegendPayload) => onLegendClick && onLegendClick(e)} />
                    }
                  />
                  <CartesianGrid horizontal vertical />
                  {referenceLineData?.map((line) => (
                    <ReferenceLine
                      key={line.label}
                      y={line.value}
                      stroke='red'
                      label={line.label}
                      strokeDasharray='4 4'
                    />
                  ))}
                  <ChartTooltip
                    cursor={false}
                    content={
                      <ChartTooltipContent
                        unit={unit}
                        labelKey='time'
                        labelFormatter={(value, payload) => {
                          const timeValue = (payload[0]?.payload as { time?: string })?.time
                          return new Date(timeValue ?? '').toLocaleTimeString(lng, {
                            hour: 'numeric',
                            minute: 'numeric',
                            second: 'numeric',
                            hour12: getLocalStorageItem('use24Hour') !== 'true',
                          })
                        }}
                      />
                    }
                  />
                  {data.length > 0 &&
                    Object.keys(data[0] as Record<string, unknown>)
                      .filter((k) => k !== 'time')
                      .map((key) => (
                        <Line
                          key={key}
                          dataKey={key}
                          type='monotone'
                          stroke={`var(--color-${key})`}
                          strokeWidth={2}
                          dot={showDots}
                        />
                      ))}
                </LineChart>
              </ChartContainer>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </CardContent>
    </Card>
  )
}
