import { handlers } from '@/auth' // Referring to the auth.ts we just created
import { NextResponse, type NextRequest } from 'next/server'

export const { GET } = handlers

const CREDENTIALS_CALLBACK_PATH = '/api/auth/callback/credentials'
const FAILED_SIGN_IN_MARKER = 'error=CredentialsSignin'

// Auth.js answers a failed credentials sign-in with a redirect (or a JSON
// body) pointing at the login page with `error=CredentialsSignin`, using a
// 200/302 status either way. External security tools such as fail2ban key
// on the status code, so translate a failed sign-in on the credentials
// callback into a real 401. Successful sign-ins and every other auth route
// pass through untouched.
async function isFailedSignIn(response: Response): Promise<boolean> {
  const location = response.headers.get('location')
  if (location?.includes(FAILED_SIGN_IN_MARKER)) {
    return true
  }
  if (response.status === 200 && response.headers.get('content-type')?.includes('application/json')) {
    try {
      const body = (await response.clone().json()) as { url?: unknown }
      return typeof body?.url === 'string' && body.url.includes(FAILED_SIGN_IN_MARKER)
    } catch {
      return false
    }
  }
  return false
}

export async function POST(request: NextRequest) {
  const response = await handlers.POST(request)

  if (!request.nextUrl.pathname.endsWith(CREDENTIALS_CALLBACK_PATH)) {
    return response
  }
  if (!(await isFailedSignIn(response))) {
    return response
  }

  const unauthorized = NextResponse.json({ error: 'CredentialsSignin' }, { status: 401 })
  // Keep any cookies Auth.js set on the failure response (e.g. CSRF).
  const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
  for (const cookie of setCookies) {
    unauthorized.headers.append('set-cookie', cookie)
  }
  return unauthorized
}
