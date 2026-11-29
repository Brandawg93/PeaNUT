'use server'

import { canManageSettings } from '@/server/settings-access'
import {
  getNtfyServerUrl,
  notificationConfigSchema,
  ntfyConfigSchema,
  ntfyDraftSchema,
  readNotificationConfig,
  resolveNtfyCredential,
  type NotificationActionResult,
  type NotificationSettingsView,
} from '@/server/notifications/config'
import { sendNtfy } from '@/server/notifications/ntfy'
import { YamlSettings } from '@/server/settings'

const settingsFile = process.env.SETTINGS_FILE || './config/settings.yml'

export async function loadNotifications(): Promise<NotificationSettingsView | null> {
  if (!(await canManageSettings())) return null

  const settings = new YamlSettings(settingsFile)
  const { config, invalid } = readNotificationConfig(settings.get('NOTIFICATIONS'))
  const servers = settings
    .get('NUT_SERVERS')
    .filter((server) => !server.DISABLED)
    .map((server) => {
      const address = `${server.HOST}:${server.PORT}`
      return { address, name: server.NAME ? `${server.NAME} (${address})` : address }
    })

  return {
    config: { ...config, ntfy: config.ntfy && { ...config.ntfy, credential: '' } },
    ntfyServerUrl: getNtfyServerUrl(),
    hasCredential: !!config.ntfy?.credential,
    invalid,
    servers: Array.from(new Map(servers.map((server) => [server.address, server])).values()),
  }
}

export async function saveNotifications(input: unknown): Promise<NotificationActionResult> {
  if (!(await canManageSettings())) return { ok: false, error: 'notifications.unauthorized' }
  if (!input || typeof input !== 'object' || !('ntfy' in input)) {
    return { ok: false, error: 'notifications.invalid' }
  }

  const draft = ntfyDraftSchema.nullable().safeParse(input.ntfy)
  if (!draft.success) return { ok: false, error: 'notifications.invalidDestination' }
  if (draft.data && draft.data.url !== getNtfyServerUrl()) {
    return { ok: false, error: 'notifications.untrustedDestination' }
  }
  const settings = new YamlSettings(settingsFile)
  const saved = readNotificationConfig(settings.get('NOTIFICATIONS')).config
  const ntfy = draft.data && resolveNtfyCredential(draft.data, saved.ntfy)
  const result = notificationConfigSchema.safeParse({ ...input, ntfy })
  if (!result.success) return { ok: false, error: 'notifications.invalid' }
  if (!settings.set('NOTIFICATIONS', result.data)) return { ok: false, error: 'notifications.notSaved' }
  return { ok: true }
}

export async function testNotification(input: unknown): Promise<NotificationActionResult> {
  if (!(await canManageSettings())) return { ok: false, error: 'notifications.unauthorized' }
  const draft = ntfyDraftSchema.safeParse(input)
  if (!draft.success) return { ok: false, error: 'notifications.invalidDestination' }
  if (draft.data.url !== getNtfyServerUrl()) return { ok: false, error: 'notifications.untrustedDestination' }

  const settings = new YamlSettings(settingsFile)
  const saved = readNotificationConfig(settings.get('NOTIFICATIONS')).config
  const result = ntfyConfigSchema.safeParse(resolveNtfyCredential(draft.data, saved.ntfy))
  if (!result.success) return { ok: false, error: 'notifications.invalidDestination' }

  try {
    await sendNtfy(result.data, {
      title: 'PeaNUT test notification',
      message: 'PeaNUT can send alerts to this ntfy topic.',
    })
    return { ok: true }
  } catch {
    return { ok: false, error: 'notifications.testFailed' }
  }
}
