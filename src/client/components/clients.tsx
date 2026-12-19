'use client'

import { useContext, useMemo } from 'react'
import { Card } from '@/client/components/ui/card'
import { LanguageContext } from '@/client/context/language'
import { MonitorIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

type ClientsProps = Readonly<{
  clients: string[]
}>

// Addresses of the host upsd itself runs on: a upsmon on the NUT server, not a remote machine.
const isLoopback = (address: string) => address === '::1' || address.startsWith('127.')

const collator = new Intl.Collator(undefined, { numeric: true })

export default function Clients({ clients }: ClientsProps) {
  const language = useContext(LanguageContext)
  const { t } = useTranslation(language)

  const sorted = useMemo(() => [...new Set(clients)].sort((a, b) => collator.compare(a, b)), [clients])

  // An empty list can also mean the NUT server doesn't support LIST CLIENT, so show nothing
  // rather than claim that no client is connected.
  if (!sorted.length) return null

  return (
    <Card className='p-4 shadow-none'>
      <div>
        <h2 className='text-xl font-bold'>{t('clients.title', { count: sorted.length })}</h2>
        <p className='text-muted-foreground text-sm'>{t('clients.description')}</p>
      </div>
      <ul className='grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3' data-testid='clients-list'>
        {sorted.map((address) => (
          <li key={address} className='flex min-w-0 items-center gap-3 rounded-md border p-3'>
            <MonitorIcon className='text-muted-foreground size-4 shrink-0' aria-hidden='true' />
            <span className='font-mono break-all'>{address}</span>
            {isLoopback(address) && <span className='text-muted-foreground text-sm'>{t('clients.local')}</span>}
          </li>
        ))}
      </ul>
    </Card>
  )
}
