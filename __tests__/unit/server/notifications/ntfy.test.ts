import { ntfyConfigSchema, resolveNtfyCredential } from '@/server/notifications/config'
import { sendNtfy } from '@/server/notifications/ntfy'

const config = {
  url: 'https://ntfy.example.test',
  topic: 'alerts',
  authMethod: 'token' as const,
  username: '',
  credential: 'example-token',
}
const event = { title: 'UPS on battery', message: 'Main UPS' }

describe('ntfy delivery', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test('publishes without optional fields, does not follow redirects, and bounds the request', async () => {
    const fetch = jest.fn().mockResolvedValue({ ok: true })
    globalThis.fetch = fetch
    await sendNtfy(config, event)

    const [url, options] = fetch.mock.calls[0]
    expect(url).toBe(config.url)
    expect(options.method).toBe('POST')
    expect(options.redirect).toBe('error')
    expect(options.signal).toBeInstanceOf(AbortSignal)
    expect(options.headers.get('Authorization')).toBe('Bearer example-token')
    expect(JSON.parse(options.body)).toEqual({ topic: config.topic, ...event })
  })

  test('rejects an HTTP error without interpreting the response body', async () => {
    const json = jest.fn().mockResolvedValue({ error: 'Service unavailable' })
    globalThis.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503, json })
    await expect(sendNtfy(config, event)).rejects.toThrow('HTTP 503')
    expect(json).not.toHaveBeenCalled()
  })

  test('retains existing credentials only for the same account and topic', () => {
    const draft = { ...config, credential: '' }
    expect(resolveNtfyCredential(draft, config)).toEqual(config)
    expect(resolveNtfyCredential({ ...draft, topic: 'other-topic' }, config).credential).toBe('')
    expect(resolveNtfyCredential({ ...draft, url: 'https://other.example.test' }, config).credential).toBe('')
    expect(ntfyConfigSchema.safeParse({ ...config, url: 'https://name:password@ntfy.example.test' }).success).toBe(
      false
    )
  })
})
