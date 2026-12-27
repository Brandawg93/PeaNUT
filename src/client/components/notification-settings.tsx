'use client'

import { useContext, useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/client/components/ui/button'
import { Card } from '@/client/components/ui/card'
import { Input } from '@/client/components/ui/input'
import { Label } from '@/client/components/ui/label'
import { LanguageContext } from '@/client/context/language'
import type {
  NotificationActionResult,
  NotificationConfig,
  NotificationSettingsView,
} from '@/server/notifications/config'

export type NotificationSettingsProps = {
  loadNotifications: () => Promise<NotificationSettingsView | null>
  saveNotifications: (config: NotificationConfig) => Promise<NotificationActionResult>
  testNotification: (config: NonNullable<NotificationConfig['ntfy']>) => Promise<NotificationActionResult>
}

export default function NotificationSettings({
  loadNotifications,
  saveNotifications,
  testNotification,
}: Readonly<NotificationSettingsProps>) {
  const { t } = useTranslation(useContext(LanguageContext))
  const id = useId()
  const [settings, setSettings] = useState<NotificationSettingsView | null>(null)
  const [draft, setDraft] = useState<NotificationConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    loadNotifications()
      .then((result) => {
        if (active && result) {
          setSettings(result)
          setDraft(result.config)
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [loadNotifications])

  if (!draft || !settings) {
    return (
      <Card className='p-4' role='status'>
        {t(loading ? 'notifications.loading' : 'notifications.loadFailed')}
      </Card>
    )
  }

  const { ntfy } = draft
  const { ntfyServerUrl } = settings
  const savedNtfy = settings.config.ntfy
  const keepsCredential =
    settings.hasCredential &&
    ntfy?.url === savedNtfy?.url &&
    ntfy?.topic === savedNtfy?.topic &&
    ntfy?.authMethod === savedNtfy?.authMethod &&
    ntfy?.username === savedNtfy?.username

  function update(patch: Partial<NotificationConfig>) {
    setDraft((current) => current && { ...current, ...patch })
  }

  function updateNtfy(patch: Partial<NonNullable<NotificationConfig['ntfy']>>) {
    setDraft((current) => (current?.ntfy ? { ...current, ntfy: { ...current.ntfy, ...patch } } : current))
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || !settings || busy) return
    setBusy(true)
    try {
      const result = await saveNotifications(draft)
      if (!result.ok) {
        toast.error(t(result.error))
        return
      }

      const sanitized = { ...draft, ntfy: ntfy && { ...ntfy, credential: '' } }
      setSettings({
        ...settings,
        config: sanitized,
        hasCredential: !!ntfy && ntfy.authMethod !== 'none' && (!!ntfy.credential || keepsCredential),
        invalid: false,
      })
      setDraft(sanitized)
      toast.success(t('settings.saved'))
    } catch {
      toast.error(t('notifications.notSaved'))
    } finally {
      setBusy(false)
    }
  }

  async function handleTest() {
    if (!ntfy || busy) return
    setBusy(true)
    try {
      const result = await testNotification(ntfy)
      if (result.ok) toast.success(t('notifications.testSent'))
      else toast.error(t(result.error))
    } catch {
      toast.error(t('notifications.testFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className='p-4 shadow-none'>
      <h2 className='text-xl font-bold'>{t('notifications.title')}</h2>
      {settings.invalid && <p role='alert'>{t('notifications.invalidSaved')}</p>}
      <form onSubmit={handleSave}>
        <fieldset disabled={busy} className='flex max-w-xl flex-col gap-5'>
          <label className='flex items-center gap-2'>
            <input
              type='checkbox'
              checked={draft.enabled}
              onChange={(event) => update({ enabled: event.target.checked })}
            />
            {t('notifications.enable')}
          </label>

          <fieldset className='space-y-3'>
            <legend className='mb-2 font-semibold'>{t('notifications.destinations')}</legend>
            <label className='flex items-center gap-2'>
              <input
                type='checkbox'
                checked={!!ntfy}
                disabled={!ntfyServerUrl}
                onChange={(event) =>
                  update({
                    ntfy:
                      event.target.checked && ntfyServerUrl
                        ? (savedNtfy ?? {
                            url: ntfyServerUrl,
                            topic: '',
                            authMethod: 'none',
                            username: '',
                            credential: '',
                          })
                        : null,
                  })
                }
              />
              <span>ntfy</span>
            </label>
            {!ntfyServerUrl && <p role='alert'>{t('notifications.invalidServerUrl')}</p>}
            {ntfy && (
              <div className='space-y-3 rounded-md border p-3'>
                <div className='space-y-1'>
                  <Label htmlFor={`${id}-url`}>{t('notifications.url')}</Label>
                  <Input id={`${id}-url`} type='url' readOnly value={ntfy.url} />
                  <p className='text-muted-foreground text-sm'>{t('notifications.configuredByDeployment')}</p>
                </div>
                <div className='space-y-1'>
                  <Label htmlFor={`${id}-topic`}>{t('notifications.topic')}</Label>
                  <Input
                    id={`${id}-topic`}
                    required
                    value={ntfy.topic}
                    onChange={(event) => updateNtfy({ topic: event.target.value })}
                  />
                </div>
                <div className='space-y-1'>
                  <Label htmlFor={`${id}-auth`}>{t('notifications.authentication')}</Label>
                  <select
                    id={`${id}-auth`}
                    className='border-input bg-background h-9 w-full rounded-md border px-3'
                    value={ntfy.authMethod}
                    onChange={(event) =>
                      updateNtfy({
                        authMethod: event.target.value as typeof ntfy.authMethod,
                        username: '',
                        credential: '',
                      })
                    }
                  >
                    <option value='none'>{t('notifications.noAuth')}</option>
                    <option value='token'>{t('notifications.token')}</option>
                    <option value='password'>{t('notifications.basicAuth')}</option>
                  </select>
                </div>
                {ntfy.authMethod === 'password' && (
                  <div className='space-y-1'>
                    <Label htmlFor={`${id}-username`}>{t('connect.username')}</Label>
                    <Input
                      id={`${id}-username`}
                      required
                      value={ntfy.username}
                      onChange={(event) => updateNtfy({ username: event.target.value, credential: '' })}
                    />
                  </div>
                )}
                {ntfy.authMethod !== 'none' && (
                  <div className='space-y-1'>
                    <Label htmlFor={`${id}-credential`}>
                      {t(ntfy.authMethod === 'token' ? 'notifications.token' : 'connect.password')}
                    </Label>
                    <Input
                      id={`${id}-credential`}
                      type='password'
                      autoComplete='new-password'
                      required={!keepsCredential}
                      placeholder={keepsCredential ? t('notifications.keepCredential') : undefined}
                      value={ntfy.credential}
                      onChange={(event) => updateNtfy({ credential: event.target.value })}
                    />
                  </div>
                )}
                <Button type='button' variant='outline' onClick={handleTest}>
                  {t('notifications.sendTest')}
                </Button>
              </div>
            )}
            <label className='flex items-center gap-2'>
              <input
                type='checkbox'
                checked={draft.stdout}
                onChange={(event) => update({ stdout: event.target.checked })}
              />
              {t('notifications.stdout')}
            </label>
          </fieldset>

          <fieldset className='space-y-3'>
            <legend className='mb-2 font-semibold'>{t('notifications.alerts')}</legend>
            <div className='space-y-1'>
              <Label htmlFor={`${id}-server`}>{t('notifications.server')}</Label>
              <select
                id={`${id}-server`}
                className='border-input bg-background h-9 w-full rounded-md border px-3'
                value={draft.server}
                onChange={(event) => update({ server: event.target.value })}
              >
                <option value=''>{t('notifications.allServers')}</option>
                {draft.server && !settings.servers.some(({ address }) => address === draft.server) && (
                  <option value={draft.server}>{t('notifications.serverUnavailable', { server: draft.server })}</option>
                )}
                {settings.servers.map(({ address, name }) => (
                  <option key={address} value={address}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <label className='flex items-center gap-2'>
              <input
                type='checkbox'
                checked={draft.power}
                onChange={(event) => update({ power: event.target.checked })}
              />
              {t('notifications.power')}
            </label>
            <label className='flex items-center gap-2'>
              <input
                type='checkbox'
                checked={draft.reachability}
                onChange={(event) => update({ reachability: event.target.checked })}
              />
              {t('notifications.reachability')}
            </label>
            <label className='flex items-center gap-2'>
              <input
                type='checkbox'
                checked={draft.lowRuntimeMinutes !== null}
                onChange={(event) => update({ lowRuntimeMinutes: event.target.checked ? 5 : null })}
              />
              {t('notifications.lowRuntime')}
            </label>
            {draft.lowRuntimeMinutes !== null && (
              <div className='space-y-1'>
                <Label htmlFor={`${id}-runtime`}>{t('notifications.runtimeMinutes')}</Label>
                <Input
                  id={`${id}-runtime`}
                  type='number'
                  min={1}
                  max={1440}
                  required
                  value={Number.isFinite(draft.lowRuntimeMinutes) ? draft.lowRuntimeMinutes : ''}
                  onChange={(event) => update({ lowRuntimeMinutes: event.target.valueAsNumber })}
                />
              </div>
            )}
          </fieldset>
          <Button className='self-end' type='submit'>
            {t('settings.apply')}
          </Button>
        </fieldset>
      </form>
    </Card>
  )
}
