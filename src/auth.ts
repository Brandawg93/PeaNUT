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

function logFailedLogin(username: string, request: unknown) {
  // One line per failed attempt so external tools such as fail2ban can
  // pick failures out of the server log. Never log the password.
  console.warn(`[auth] Failed login attempt for user "${username}" from IP ${getClientIp(request)}`)
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      async authorize(credentials, request) {
        const parsedCredentials = z.object({ username: z.string(), password: z.string().min(5) }).safeParse(credentials)

        if (parsedCredentials.success) {
          const { username, password } = parsedCredentials.data
          const user = authStorage.getAuthUser()
          if (user && username === user.username && (await authStorage.verifyPassword(password))) {
            return { name: username }
          }
          logFailedLogin(username, request)
        }

        return null
      },
    }),
  ],
})
