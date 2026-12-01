import { getNtfyServerUrl, type NtfyConfig } from './config'

export type Notification = { title: string; message: string }

export async function sendNtfy(config: NtfyConfig, notification: Notification): Promise<void> {
  // Only the deployment settings can choose the outbound endpoint.
  const serverUrl = getNtfyServerUrl()
  if (!serverUrl || config.url !== serverUrl) throw new Error('ntfy destination does not match NTFY_SERVER_URL.')

  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (config.authMethod === 'token') {
    headers.set('Authorization', `Bearer ${config.credential}`)
  } else if (config.authMethod === 'password') {
    const credentials = Buffer.from(`${config.username}:${config.credential}`).toString('base64')
    headers.set('Authorization', `Basic ${credentials}`)
  }

  const response = await fetch(serverUrl, {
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
