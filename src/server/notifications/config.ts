import { z } from 'zod'

function normalizeNtfyUrl(value: string): string | null {
  try {
    const url = new URL(value)
    if (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    ) {
      return url.href
    }
  } catch {
    return null
  }

  return null
}

export function getNtfyServerUrl(): string | null {
  return normalizeNtfyUrl(process.env.NTFY_SERVER_URL ?? 'https://ntfy.sh')
}

const ntfyFields = {
  url: z.string().transform((value, ctx) => {
    const url = normalizeNtfyUrl(value)
    if (url) return url
    ctx.addIssue({ code: 'custom', message: 'Invalid ntfy server URL.' })
    return z.NEVER
  }),
  topic: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, 'Enter a valid ntfy topic.'),
  authMethod: z.enum(['none', 'token', 'password']).default('none'),
  username: z.string().default(''),
  credential: z.string().default(''),
}

export const ntfyDraftSchema = z.object(ntfyFields)

export const ntfyConfigSchema = ntfyDraftSchema.refine(
  ({ authMethod, username, credential }) =>
    authMethod === 'none' || (credential.trim() !== '' && (authMethod === 'token' || username.trim() !== '')),
  'Enter an ntfy access token or both a username and password.'
)

const monitoringSchema = z.object({
  enabled: z.boolean().default(false),
  stdout: z.boolean().default(false),
  server: z.string().default(''),
  power: z.boolean().default(true),
  reachability: z.boolean().default(true),
  lowRuntimeMinutes: z.number().int().positive().max(1440).nullable().default(5),
})

export const notificationConfigSchema = monitoringSchema
  .extend({ ntfy: ntfyConfigSchema.nullable().default(null) })
  .refine(({ enabled, stdout, ntfy }) => !enabled || stdout || ntfy !== null, 'Choose a notification destination.')
  .refine(
    ({ enabled, power, reachability, lowRuntimeMinutes }) =>
      !enabled || power || reachability || lowRuntimeMinutes !== null,
    'Choose at least one alert.'
  )

export type NotificationConfig = z.output<typeof notificationConfigSchema>
export type NtfyConfig = z.output<typeof ntfyConfigSchema>

export function readNotificationConfig(value: unknown) {
  const monitoring = monitoringSchema.safeParse(value)
  const ntfyValue = value && typeof value === 'object' && 'ntfy' in value ? value.ntfy : null
  const parsedNtfy = ntfyConfigSchema.nullish().safeParse(ntfyValue)
  const ntfy = parsedNtfy.success ? parsedNtfy.data : null
  const disallowedDestination = !!ntfy && ntfy.url !== getNtfyServerUrl()
  return {
    config: {
      ...(monitoring.success ? monitoring.data : monitoringSchema.parse({})),
      ntfy: disallowedDestination ? null : (ntfy ?? null),
    },
    invalid: !monitoring.success || !parsedNtfy.success || disallowedDestination,
  }
}

export function resolveNtfyCredential(input: NtfyConfig, saved: NtfyConfig | null): NtfyConfig {
  if (input.authMethod === 'none') return { ...input, username: '', credential: '' }

  // A blank field retains a saved secret only for the same destination and account.
  const credential =
    !input.credential &&
    input.url === saved?.url &&
    input.topic === saved.topic &&
    input.authMethod === saved.authMethod &&
    input.username === saved.username
      ? saved.credential
      : input.credential
  return { ...input, credential }
}

export type NotificationSettingsView = {
  config: NotificationConfig
  ntfyServerUrl: string | null
  hasCredential: boolean
  invalid: boolean
  servers: { address: string; name: string }[]
}

export type NotificationActionResult = { ok: true } | { ok: false; error: string }
