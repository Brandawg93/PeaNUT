'use client'

import React, { useContext, useMemo, useState, useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTheme } from 'next-themes'
import { Toaster } from 'sonner'
import {
  HiOutlineCheck,
  HiBolt,
  HiOutlineExclamationTriangle,
  HiQuestionMarkCircle,
  HiOutlineExclamationCircle,
  HiXCircle,
} from 'react-icons/hi2'
import { TbSettings } from 'react-icons/tb'
import { Button } from '@/client/components/ui/button'
import { useTranslation } from 'react-i18next'
import { MemoizedGrid } from '@/client/components/grid'
import Gauge from '@/client/components/gauge'
import Kpi from '@/client/components/kpi'
import NavBar from '@/client/components/navbar'
import PageStatus from '@/client/components/page-status'
import NavBarControls from '@/client/components/navbar-controls'
import Runtime from '@/client/components/runtime'
import Footer from '@/client/components/footer'
import Loader from '@/client/components/loader'
import ChartsContainer from '@/client/components/line-charts/charts-container'
import type { GetChartHistoryAction } from '@/client/context/chart-history'
import Actions from '@/client/components/actions'
import { LanguageContext } from '@/client/context/language'
import { upsStatus, parseUpsStatus } from '@/common/constants'
import type { DeviceCommandTarget, DeviceData } from '@/common/types'
import DayNightSwitch from './daynight'
import LanguageSwitcher from './language-switcher'
import { getLocalStorageItem, setLocalStorageItem } from '@/lib/utils'
import { useSettings } from '@/client/context/settings'
import { DashboardSectionConfig } from '@/server/settings'
import { useNavigation } from '@/hooks/useNavigation'
import Outlets from '@/client/components/outlets'
import Clients from '@/client/components/clients'

const getStatus = (status: string | number | undefined) => {
  if (!status || typeof status !== 'string') {
    return <></>
  }
  if (status.startsWith('OL CHRG')) {
    return <HiBolt data-testid='bolt-icon' className='mb-1 inline-block size-6 text-yellow-400' />
  } else if (status.startsWith('OL')) {
    return <HiOutlineCheck data-testid='check-icon' className='mb-1 inline-block size-6 stroke-[3px] text-green-400' />
  } else if (status.startsWith('OB')) {
    return (
      <HiOutlineExclamationTriangle
        data-testid='triangle-icon'
        className='mb-1 inline-block size-6 stroke-[3px] text-yellow-400'
      />
    )
  } else if (status.startsWith('LB')) {
    return (
      <HiOutlineExclamationCircle
        data-testid='exclamation-icon'
        className='mb-1 inline-block size-6 stroke-[3px] text-red-400'
      />
    )
  } else if (status.startsWith(upsStatus.DEVICE_UNREACHABLE)) {
    return <HiXCircle data-testid='xcross-icon' className='mb-1 inline-block size-6 text-red-400' />
  } else {
    return <></>
  }
}

const roundIfNeeded = (num: number) => Math.round((num + Number.EPSILON) * 100) / 100

type Props = Readonly<{
  device: string
  getDeviceAction: (device: string, endpoint?: Pick<DeviceCommandTarget, 'host' | 'port'>) => Promise<DeviceData>
  runCommandAction: (device: string | DeviceCommandTarget, command: string) => Promise<{ error: string | undefined }>
  logoutAction: () => void
  getChartHistoryAction?: GetChartHistoryAction
}>

export default function DeviceWrapper({
  device,
  getDeviceAction,
  runCommandAction,
  logoutAction,
  getChartHistoryAction,
}: Props) {
  const [wattsOrPercent, setWattsOrPercent] = useState<boolean>(() => {
    const stored = getLocalStorageItem('wattsOrPercent')
    return stored === 'true'
  })
  const [wattHours, setWattHours] = useState<boolean>(() => {
    const stored = getLocalStorageItem('wattHours')
    return stored === 'true'
  })
  const lng = useContext<string>(LanguageContext)
  const { t } = useTranslation(lng)
  const { push } = useNavigation()
  const { settings } = useSettings()
  const { theme } = useTheme()
  const { isLoading, isError, error, data, refetch } = useQuery({
    queryKey: ['deviceData', device, getDeviceAction],
    queryFn: ({ client, queryKey }) => {
      // Keep refreshing the same server even when the URL contains only a device name.
      const endpoint = client.getQueryData<DeviceData>(queryKey)?.commandTarget
      return endpoint ? getDeviceAction(device, { host: endpoint.host, port: endpoint.port }) : getDeviceAction(device)
    },
  })

  const sections = useMemo<DashboardSectionConfig>(() => {
    const defaultSections: DashboardSectionConfig = [
      { key: 'KPIS', enabled: true },
      { key: 'CHARTS', enabled: true },
      { key: 'VARIABLES', enabled: true },
      { key: 'OUTLETS', enabled: true },
      { key: 'CLIENTS', enabled: true },
    ]
    const configured = settings.DASHBOARD_SECTIONS
    return configured?.length ? configured : defaultSections
  }, [settings.DASHBOARD_SECTIONS])

  const loadingWrapper = useMemo(
    () => (
      <div
        className='bg-background absolute top-0 left-0 flex h-full w-full items-center justify-center text-center'
        data-testid='loading-wrapper'
      >
        <Loader />
      </div>
    ),
    []
  )

  const toggleWattsOrPercent = useCallback(() => {
    setWattsOrPercent((prev) => {
      setLocalStorageItem('wattsOrPercent', (!prev).toString())
      return !prev
    })
  }, [])

  const toggleWattHours = useCallback(() => {
    setWattHours((prev) => {
      setLocalStorageItem('wattHours', (!prev).toString())
      return !prev
    })
  }, [])

  const vars = data?.device?.vars

  const currentLoad = useMemo(() => {
    if (!vars) return <Kpi text='N/A' description={t('currentLoad')} />
    if (vars['ups.load']) {
      if (vars['ups.realpower.nominal'] && wattsOrPercent) {
        const currentWattage = (+vars['ups.load'].value / 100) * +vars['ups.realpower.nominal'].value
        return (
          <Kpi
            onClick={toggleWattsOrPercent}
            text={`${roundIfNeeded(currentWattage)}W`}
            description={`${t('currentLoad')} (W)`}
          />
        )
      }
      return (
        <Gauge
          onClick={toggleWattsOrPercent}
          percentage={+vars['ups.load'].value}
          title={`${t('currentLoad')} (%)`}
          invert
        />
      )
    }
    return <Kpi text='N/A' description={t('currentLoad')} />
  }, [vars, wattsOrPercent, toggleWattsOrPercent, t])

  const currentWh = useMemo(() => {
    if (!vars) return <Kpi text='N/A' description={t('batteryCharge')} />
    if (vars['battery.charge']) {
      if (
        vars['ups.load'] &&
        vars['ups.realpower.nominal'] &&
        wattHours &&
        vars['battery.runtime']?.value !== undefined
      ) {
        const currentWattage = (+vars['ups.load'].value / 100) * +vars['ups.realpower.nominal'].value
        const capacity = (+vars['battery.runtime'].value / 3600) * currentWattage
        return (
          <Kpi
            onClick={toggleWattHours}
            text={`${roundIfNeeded(capacity)}Wh`}
            description={`${t('batteryCharge')} (Wh)`}
          />
        )
      }
      return (
        <Gauge
          onClick={toggleWattHours}
          percentage={+vars['battery.charge']?.value}
          warningAt={+vars['battery.charge.warning']?.value}
          lowAt={+vars['battery.charge.low']?.value}
          title={`${t('batteryCharge')} (%)`}
        />
      )
    } else {
      return <Kpi text='N/A' description={t('batteryCharge')} />
    }
  }, [vars, wattHours, toggleWattHours, t])

  const renderSection = useCallback(
    (key: string) => {
      if (!vars || !data?.device) return null

      const ups = data.device

      switch (key) {
        case 'KPIS':
          return (
            <div className='grid grid-flow-row grid-cols-1 gap-x-6 md:grid-cols-2 lg:grid-cols-3'>
              <div className='mb-4'>{currentLoad}</div>
              <div className='mb-4'>{currentWh}</div>
              <div className='mb-4'>
                <Runtime
                  runtime={+vars['battery.runtime']?.value}
                  batteryCapacity={+vars['battery.capacity']?.value}
                  batteryVoltage={+vars['battery.voltage']?.value}
                  batteryCharge={+vars['battery.charge']?.value}
                  upsLoad={+vars['ups.load']?.value}
                  upsRealpowerNominal={+vars['ups.realpower.nominal']?.value}
                />
              </div>
            </div>
          )
        case 'CHARTS':
          return (
            <ChartsContainer vars={vars} data={data} name={ups.name} getChartHistoryAction={getChartHistoryAction} />
          )
        case 'VARIABLES':
          return (
            <div>
              <MemoizedGrid data={ups} onRefetchAction={refetch} />
            </div>
          )
        case 'OUTLETS':
          return (
            <Outlets
              key={JSON.stringify(data.commandTarget)}
              target={data.commandTarget}
              server={ups.server}
              vars={vars}
              commands={ups.commands}
              runCommandAction={runCommandAction}
              onRefetch={async () => {
                const result = await refetch({ throwOnError: true })
                if (result.data?.device?.vars['ups.status']?.value === upsStatus.DEVICE_UNREACHABLE) {
                  throw new Error(upsStatus.DEVICE_UNREACHABLE)
                }
              }}
            />
          )
        case 'CLIENTS':
          return <Clients clients={ups.clients} names={ups.clientNames} />
        default:
          return null
      }
    },
    [currentLoad, currentWh, data, vars, refetch, runCommandAction, getChartHistoryAction]
  )

  if (isLoading) {
    return loadingWrapper
  }
  // Only take over the full page when there is no cached device to show: a
  // failed background refresh keeps isError set while data is retained, and
  // unmounting here would also kill the auto-refresh timer in NavBarControls.
  if (isError && !data?.device) {
    return (
      <PageStatus
        testId='error-wrapper'
        controls={
          <div className='flex justify-end space-x-2'>
            <DayNightSwitch />
            <LanguageSwitcher />
          </div>
        }
        action={
          <Button variant='default' title={t('refresh')} className='shadow-none' onClick={() => refetch()}>
            {t('refresh')}
          </Button>
        }
      >
        <HiOutlineExclamationCircle className='text-destructive mb-4 text-8xl' />
        <p>{t('error')}</p>
        {error instanceof Error ? <p className='text-muted-foreground mt-2 text-sm'>{error.message}</p> : null}
      </PageStatus>
    )
  }
  if (!data?.device) {
    return (
      <PageStatus
        testId='empty-wrapper'
        controls={
          <div className='flex justify-end space-x-2'>
            <DayNightSwitch />
            <LanguageSwitcher />
            <Button
              variant='ghost'
              size='lg'
              className='px-3'
              title={t('sidebar.settings')}
              aria-label={t('sidebar.settings')}
              onClick={() => push('/settings')}
            >
              <TbSettings className='size-6! stroke-[1.5px]' />
            </Button>
          </div>
        }
        action={
          <Button
            variant='default'
            title={t('sidebar.settings')}
            className='shadow-none'
            onClick={() => push('/settings')}
          >
            <TbSettings className='size-6! stroke-[1.5px]' />
          </Button>
        }
      >
        <HiQuestionMarkCircle className='text-destructive mb-4 text-8xl' />
        <p>{t('noDevicesError')}</p>
      </PageStatus>
    )
  }

  const ups = data.device
  if (!vars) {
    return loadingWrapper
  }

  return (
    <div data-testid='wrapper' className='bg-background flex h-full min-h-screen flex-col'>
      <Toaster position='top-center' theme={theme as 'light' | 'dark' | 'system'} richColors />
      <NavBar>
        <NavBarControls
          disableRefresh={isLoading}
          onRefreshClick={() => refetch()}
          onRefetch={() => refetch()}
          onLogout={logoutAction}
        />
      </NavBar>
      <div className='flex grow justify-center px-3'>
        <div className='container'>
          <div className='mb-4 flex flex-row justify-between'>
            <div>
              {vars['ups.mfr']?.value || vars['ups.model']?.value ? (
                <>
                  <p className='m-0'>
                    {t('manufacturer')}: {vars['ups.mfr']?.value}
                  </p>
                  <p className='m-0'>
                    {t('model')}: {vars['ups.model']?.value}
                  </p>
                </>
              ) : (
                <p className='m-0'>
                  {t('device')}: {ups.description}
                </p>
              )}
              <p>
                {t('serial')}: {vars['device.serial']?.value}
              </p>
              <p className='text-muted-foreground text-sm'>
                {t('server')}: {ups.server}
              </p>
            </div>
            <div>
              <p className='text-2xl font-semibold'>
                {getStatus(vars['ups.status']?.value)}
                &nbsp;
                {(vars['ups.status']?.value &&
                  typeof vars['ups.status'].value === 'string' &&
                  parseUpsStatus(vars['ups.status'].value)) ||
                  (!vars['ups.status']?.value || vars['ups.status']?.value === '0' ? '' : vars['ups.status']?.value)}
              </p>
              <div className='flex justify-end'>
                <Actions commands={ups.commands} device={ups.id} runCommandAction={runCommandAction} vars={vars} />
              </div>
            </div>
          </div>
          {sections
            .filter((s) => s.enabled)
            .map((s) => (
              <div key={s.key} className='mb-4'>
                {renderSection(s.key)}
              </div>
            ))}
        </div>
      </div>
      <div className='flex justify-center px-3'>
        <div className='container'>
          <Footer updated={data.updated} />
        </div>
      </div>
    </div>
  )
}
