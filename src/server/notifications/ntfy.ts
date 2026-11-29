import type { NtfyConfig } from './config'

export type Notification = { title: string; message: string }

export async function sendNtfy(config: NtfyConfig, notification: Notification): Promise<void> {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (config.authMethod === 'token') {
    headers.set('Authorization', `Bearer ${config.credential}`)
  } else if (config.authMethod === 'password') {
    headers.set('Authorization', `Basic ${Buffer.from(`${config.username}:${config.credential}`).toString('base64')}`)
  }

  const response = await fetch(config.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ topic: config.topic, ...notification }),
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
    cache: 'no-store',
  })
  await response.body?.cancel()
  if (!response.ok) throw new Error(`ntfy returned HTTP ${response.status}.`)
}
