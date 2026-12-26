/**
 * The [...nextauth] route wraps the Auth.js POST handler so a failed
 * credentials sign-in answers 401 instead of a 200/302 that points at the
 * login page with an error flag (issue #504). Everything else, including
 * successful sign-ins, passes through untouched.
 */

jest.mock('@/auth', () => ({
  handlers: { GET: jest.fn(), POST: jest.fn() },
}))

// Mock next/server to work in Jest (no Edge Runtime), mirroring verify.test.ts
jest.mock('next/server', () => {
  class MockNextResponse {
    status: number
    headers: Headers
    private _data: unknown

    constructor(body: unknown, init?: { status?: number }) {
      this._data = body
      this.status = init?.status ?? 200
      this.headers = new Headers()
    }

    static json(data: unknown, init?: { status?: number }) {
      const response = new MockNextResponse(data, init)
      response.headers.set('content-type', 'application/json')
      return response
    }

    json() {
      return Promise.resolve(this._data)
    }
  }

  return { NextResponse: MockNextResponse }
})

import { POST } from '@/app/api/auth/[...nextauth]/route'
import { handlers } from '@/auth'

const mockHandlersPost = jest.mocked(handlers.POST)

function authResponse(init: { status: number; location?: string; body?: unknown; setCookie?: string[] }): Response {
  const headers = new Headers()
  if (init.location) {
    headers.set('location', init.location)
  }
  if (init.body !== undefined) {
    headers.set('content-type', 'application/json')
  }
  if (init.setCookie) {
    for (const cookie of init.setCookie) {
      headers.append('set-cookie', cookie)
    }
    ;(headers as unknown as { getSetCookie: () => string[] }).getSetCookie = () => init.setCookie as string[]
  }
  const response: Record<string, unknown> = {
    status: init.status,
    headers,
    clone: () => response,
    json: () => Promise.resolve(init.body),
  }
  return response as unknown as Response
}

function makeRequest(path: string) {
  return {
    nextUrl: new URL(`http://localhost:3000${path}`),
    url: `http://localhost:3000${path}`,
  } as never
}

const FAILED_LOCATION = 'http://localhost:3000/login?error=CredentialsSignin&callbackUrl=%2F'

describe('POST /api/auth/[...nextauth]', () => {
  test('returns 401 when a credentials sign-in fails with a redirect', async () => {
    mockHandlersPost.mockResolvedValue(authResponse({ status: 302, location: FAILED_LOCATION }))

    const response = (await POST(makeRequest('/api/auth/callback/credentials'))) as unknown as {
      status: number
      json: () => Promise<unknown>
    }

    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toEqual({ error: 'CredentialsSignin' })
  })

  test('returns 401 when a credentials sign-in fails with a JSON body', async () => {
    mockHandlersPost.mockResolvedValue(
      authResponse({ status: 200, body: { url: 'http://localhost:3000/login?error=CredentialsSignin' } })
    )

    const response = (await POST(makeRequest('/api/auth/callback/credentials'))) as unknown as { status: number }

    expect(response.status).toBe(401)
  })

  test('returns 401 under a base path prefix', async () => {
    mockHandlersPost.mockResolvedValue(authResponse({ status: 302, location: FAILED_LOCATION }))

    const response = (await POST(makeRequest('/peanut/api/auth/callback/credentials'))) as unknown as {
      status: number
    }

    expect(response.status).toBe(401)
  })

  test('keeps cookies Auth.js set on the failure response', async () => {
    mockHandlersPost.mockResolvedValue(
      authResponse({
        status: 302,
        location: FAILED_LOCATION,
        setCookie: ['authjs.csrf-token=abc123; Path=/; HttpOnly; SameSite=Lax'],
      })
    )

    const response = (await POST(makeRequest('/api/auth/callback/credentials'))) as unknown as {
      headers: Headers
    }

    const cookies =
      typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : [response.headers.get('set-cookie')]
    expect(cookies.join(' ')).toContain('authjs.csrf-token=abc123')
  })

  test('passes a successful sign-in through untouched', async () => {
    const inner = authResponse({ status: 302, location: 'http://localhost:3000/' })
    mockHandlersPost.mockResolvedValue(inner)

    const response = await POST(makeRequest('/api/auth/callback/credentials'))

    expect(response).toBe(inner)
  })

  test('passes a successful sign-in through when the marker only appears inside callbackUrl', async () => {
    const inner = authResponse({
      status: 302,
      location: 'http://localhost:3000/login?callbackUrl=%2Flogin%3Ferror%3DCredentialsSignin',
    })
    mockHandlersPost.mockResolvedValue(inner)

    const response = await POST(makeRequest('/api/auth/callback/credentials'))

    expect(response).toBe(inner)
  })

  test('passes a successful JSON sign-in through when the marker only appears inside callbackUrl', async () => {
    const inner = authResponse({
      status: 200,
      body: { url: 'http://localhost:3000/login?callbackUrl=%2Flogin%3Ferror%3DCredentialsSignin' },
    })
    mockHandlersPost.mockResolvedValue(inner)

    const response = await POST(makeRequest('/api/auth/callback/credentials'))

    expect(response).toBe(inner)
  })

  test('passes other auth routes through untouched, even with an error location', async () => {
    const inner = authResponse({ status: 302, location: FAILED_LOCATION })
    mockHandlersPost.mockResolvedValue(inner)

    const response = await POST(makeRequest('/api/auth/signout'))

    expect(response).toBe(inner)
  })
})
