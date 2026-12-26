import NextAuth from 'next-auth'
import Credentials from 'next-auth/providers/credentials'
import { authConfig } from './auth.config'
import { z } from 'zod'
import { authStorage } from './server/auth-storage'

// Best-effort client IP for a request. Behind a reverse proxy the address
// comes from the forwarding headers, so it is only as trustworthy as the
// proxy chain in front of the app. Used for logging failed logins only.
function getClientIp(request: unknown): string {
  const headers = (request as { headers?: Headers } | undefined)?.headers
  const forwardedFor = headers?.get?.('x-forwarded-for')
  if (forwardedFor) {
    return forwardedFor.split(',')[0].trim()
  }
  return headers?.get?.('x-real-ip') ?? 'unknown'
}

// The username and the forwarded IP are request-controlled strings, so
// strip control characters (CR/LF in particular) and cap the length: the
// failure record must stay a single line that cannot be split or forged
// into extra log entries.
function sanitizeForLog(value: string): string {
  let result = ''
  for (const char of value.slice(0, 128)) {
    const code = char.codePointAt(0) ?? 0
    result += code < 0x20 || code === 0x7f ? ' ' : char
  }
  return result
}

function logFailedLogin(username: string, request: unknown) {
  // One line per failed attempt so external tools such as fail2ban can
  // pick failures out of the server log. Never log the password.
  const safeUsername = sanitizeForLog(username)
  const safeIp = sanitizeForLog(getClientIp(request))
  console.warn(`[auth] Failed login attempt for user "${safeUsername}" from IP ${safeIp}`)
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      async authorize(credentials, request) {
        const rawUsername = (credentials as { username?: unknown } | undefined)?.username
        const attemptedUsername = typeof rawUsername === 'string' ? rawUsername : 'unknown'
        const parsedCredentials = z.object({ username: z.string(), password: z.string().min(5) }).safeParse(credentials)

        if (parsedCredentials.success) {
          const { username, password } = parsedCredentials.data
          const user = authStorage.getAuthUser()
          if (user && username === user.username && (await authStorage.verifyPassword(password))) {
            return { name: username }
          }
        }

        // Log every unsuccessful attempt, including submissions that fail
        // schema validation, so fail2ban sees them all.
        logFailedLogin(attemptedUsername, request)
        return null
      },
    }),
  ],
})
