'use client'

import { useContext, useMemo, useRef, useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/client/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/client/components/ui/button'
import { Card } from '@/client/components/ui/card'
import { LanguageContext } from '@/client/context/language'
import type { DeviceCommandTarget, VARS } from '@/common/types'
import { PowerIcon, RotateCcwIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

type OutletsProps = Readonly<{
  target: DeviceCommandTarget
  server: string
  vars: VARS
  commands: string[]
  runCommandAction: (target: DeviceCommandTarget, command: string) => Promise<{ error?: string }>
  onRefetch: () => Promise<void>
}>

type OutletProps = OutletsProps & Readonly<{ index: number }>

function Outlet({ index, target, server, vars, commands, runCommandAction, onRefetch }: OutletProps) {
  const language = useContext(LanguageContext)
  const { t } = useTranslation(language)
  const [pending, setPending] = useState(false)
  const commandPending = useRef(false)

  const prefix = `outlet.${index}`
  const name = String(vars[`${prefix}.name`]?.value ?? '').trim() || String(vars[`${prefix}.desc`]?.value ?? '').trim()
  const outletNumber = t('outlets.number', { number: index })
  const outlet = name ? t('outlets.namedOutlet', { number: index, name }) : outletNumber
  const rawStatus = String(vars[`${prefix}.status`]?.value ?? '')
    .trim()
    .toLowerCase()
  const status = rawStatus === 'on' || rawStatus === 'off' ? rawStatus : 'unknown'
  const switchable =
    String(vars[`${prefix}.switchable`]?.value ?? '')
      .trim()
      .toLowerCase() !== 'no'
  const canRun = (action: 'on' | 'off' | 'cycle') => switchable && commands.includes(`${prefix}.load.${action}`)

  const executeCommand = async (action: 'on' | 'off' | 'cycle') => {
    if (commandPending.current) return
    commandPending.current = true
    setPending(true)
    const toastId = toast.loading(t('outlets.sending', { outlet }))
    try {
      const { error } = await runCommandAction(target, `${prefix}.load.${action}`)
      if (error) throw new Error(error)
      toast.success(t('outlets.sent', { outlet }), { id: toastId })

      try {
        await onRefetch()
      } catch {
        toast.warning(t('outlets.refreshFailed', { outlet }), { id: toastId })
      }
    } catch (error) {
      toast.error(t('outlets.failed', { outlet, error: error instanceof Error ? error.message : String(error) }), {
        id: toastId,
      })
    } finally {
      commandPending.current = false
      setPending(false)
    }
  }

  const disruptiveActions = [
    { action: 'off', visible: status === 'on' && canRun('off'), icon: PowerIcon },
    { action: 'cycle', visible: canRun('cycle'), icon: RotateCcwIcon },
  ] as const

  return (
    <div className='flex min-w-0 flex-col gap-3 rounded-md border p-3'>
      <div className='flex flex-wrap items-start justify-between gap-x-3 gap-y-1'>
        <div className='min-w-0'>
          <h3 className='font-medium wrap-break-word'>{name || outletNumber}</h3>
          {name && <p className='text-muted-foreground text-sm'>{outletNumber}</p>}
        </div>
        <p className='text-muted-foreground text-sm'>{t('outlets.status', { status: t(`outlets.${status}`) })}</p>
      </div>
      <div className='flex flex-wrap gap-2 empty:hidden' aria-busy={pending}>
        {status === 'off' && canRun('on') && (
          <Button variant='secondary' size='sm' disabled={pending} onClick={() => void executeCommand('on')}>
            <PowerIcon className='size-4' />
            {t('outlets.turnOn')}
          </Button>
        )}
        {disruptiveActions
          .filter(({ visible }) => visible)
          .map(({ action, icon: Icon }) => {
            const label = t(action === 'off' ? 'outlets.turnOff' : 'outlets.powerCycle')
            return (
              <AlertDialog key={action}>
                <AlertDialogTrigger asChild>
                  <Button variant='outline' size='sm' disabled={pending}>
                    <Icon className='size-4' />
                    {label}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t('outlets.confirmTitle', { action: label, outlet })}</AlertDialogTitle>
                    <AlertDialogDescription>
                      {t(action === 'off' ? 'outlets.confirmOff' : 'outlets.confirmCycle', {
                        outlet,
                        device: target.name,
                        server,
                      })}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                    <AlertDialogAction
                      className={buttonVariants({ variant: 'destructive' })}
                      disabled={pending}
                      onClick={() => void executeCommand(action)}
                    >
                      {label}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )
          })}
      </div>
    </div>
  )
}

export default function Outlets(props: OutletsProps) {
  const { vars, commands } = props
  const language = useContext(LanguageContext)
  const { t } = useTranslation(language)

  const outlets = useMemo(() => {
    const indices = new Set<number>()
    for (const key of [...Object.keys(vars), ...commands]) {
      const match = /^outlet\.([1-9]\d*)\./.exec(key)
      if (match) indices.add(Number(match[1]))
    }
    return [...indices].sort((a, b) => a - b)
  }, [vars, commands])

  if (!outlets.length) return null

  return (
    <Card className='p-4 shadow-none'>
      <h2 className='text-xl font-bold'>{t('outlets.title')}</h2>
      <div className='grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3'>
        {outlets.map((index) => (
          <Outlet key={index} index={index} {...props} />
        ))}
      </div>
    </Card>
  )
}
