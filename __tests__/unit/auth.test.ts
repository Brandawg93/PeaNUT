/**
 * Verifies the Credentials provider `authorize` callback wired up in src/auth.ts.
 *
 * The next-auth mock at __tests__/__mocks__/next-auth.ts (applied via the
 * jest config moduleNameMapper) replaces the default export for both
 * `next-auth` and `next-auth/providers/credentials` with a single jest.fn.
 * That means when src/auth.ts evaluates:
 *
 *   NextAuth({ providers: [Credentials({ authorize })] })
 *
 * both inner calls are recorded on the same mock. The first recorded call
 * (index 0) corresponds to `Credentials({ authorize })`, so we can pull the
 * authorize callback off it and drive it directly with crafted credentials.
 */

const mockGetAuthUser = jest.fn()
const mockVerifyPassword = jest.fn()

jest.mock('@/server/auth-storage', () => ({
  authStorage: {
    getAuthUser: mockGetAuthUser,
    verifyPassword: mockVerifyPassword,
  },
}))

import { TEST_USERNAME, TEST_PASSWORD } from '../utils/test-constants'
import mockedNextAuth from 'next-auth'

describe('src/auth.ts Credentials authorize', () => {
  let authorize: (credentials: unknown) => Promise<unknown>

  beforeAll(async () => {
    // Importing the module triggers the NextAuth and Credentials calls.
    await import('@/auth')
    const calls = (mockedNextAuth as unknown as jest.Mock).mock.calls
    // First call records the Credentials({ authorize }) config object.
    authorize = calls[0][0].authorize
  })

  beforeEach(() => {
    mockGetAuthUser.mockReset()
    mockVerifyPassword.mockReset()
  })

  test('returns null when credentials are missing required fields', async () => {
    const result = await authorize({})
    expect(result).toBeNull()
    expect(mockGetAuthUser).not.toHaveBeenCalled()
  })

  test('returns null when password is too short to pass zod schema', async () => {
    const result = await authorize({ username: TEST_USERNAME, password: 'abc' })
    expect(result).toBeNull()
    expect(mockGetAuthUser).not.toHaveBeenCalled()
  })

  test('returns null when no auth user is configured', async () => {
    mockGetAuthUser.mockReturnValue(null)
    const result = await authorize({ username: TEST_USERNAME, password: TEST_PASSWORD })
    expect(result).toBeNull()
    expect(mockVerifyPassword).not.toHaveBeenCalled()
  })

  test('returns null when username does not match stored user', async () => {
    mockGetAuthUser.mockReturnValue({ username: 'other-user' })
    const result = await authorize({ username: TEST_USERNAME, password: TEST_PASSWORD })
    expect(result).toBeNull()
    expect(mockVerifyPassword).not.toHaveBeenCalled()
  })

  test('returns null when verifyPassword resolves false', async () => {
    mockGetAuthUser.mockReturnValue({ username: TEST_USERNAME })
    mockVerifyPassword.mockResolvedValue(false)
    const result = await authorize({ username: TEST_USERNAME, password: TEST_PASSWORD })
    expect(result).toBeNull()
    expect(mockVerifyPassword).toHaveBeenCalledWith(TEST_PASSWORD)
  })

  test('returns { name } on successful authentication', async () => {
    mockGetAuthUser.mockReturnValue({ username: TEST_USERNAME })
    mockVerifyPassword.mockResolvedValue(true)
    const result = await authorize({ username: TEST_USERNAME, password: TEST_PASSWORD })
    expect(result).toEqual({ name: TEST_USERNAME })
  })

  describe('failed login logging', () => {
    const authorizeWithRequest = (credentials: unknown, request?: unknown) =>
      (authorize as (c: unknown, r?: unknown) => Promise<unknown>)(credentials, request)
    let warnSpy: jest.SpyInstance

    beforeEach(() => {
      warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
      warnSpy.mockRestore()
    })

    test('logs the client IP from x-forwarded-for on a failed login', async () => {
      mockGetAuthUser.mockReturnValue({ username: TEST_USERNAME })
      mockVerifyPassword.mockResolvedValue(false)
      const request = { headers: new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }) }

      const result = await authorizeWithRequest({ username: TEST_USERNAME, password: TEST_PASSWORD }, request)

      expect(result).toBeNull()
      expect(warnSpy).toHaveBeenCalledTimes(1)
      const message = warnSpy.mock.calls[0][0] as string
      expect(message).toContain(TEST_USERNAME)
      expect(message).toContain('203.0.113.7')
      expect(message).not.toContain(TEST_PASSWORD)
    })

    test('falls back to x-real-ip, then to unknown when no request is given', async () => {
      mockGetAuthUser.mockReturnValue({ username: TEST_USERNAME })
      mockVerifyPassword.mockResolvedValue(false)

      await authorizeWithRequest(
        { username: TEST_USERNAME, password: TEST_PASSWORD },
        { headers: new Headers({ 'x-real-ip': '198.51.100.23' }) }
      )
      expect(warnSpy.mock.calls[0][0] as string).toContain('198.51.100.23')

      await authorizeWithRequest({ username: TEST_USERNAME, password: TEST_PASSWORD })
      expect(warnSpy.mock.calls[1][0] as string).toContain('unknown')
    })

    test('logs attempts that fail schema validation (short password)', async () => {
      const request = { headers: new Headers({ 'x-forwarded-for': '203.0.113.7' }) }

      const result = await authorizeWithRequest({ username: TEST_USERNAME, password: 'abc' }, request)

      expect(result).toBeNull()
      expect(mockGetAuthUser).not.toHaveBeenCalled()
      expect(warnSpy).toHaveBeenCalledTimes(1)
      const message = warnSpy.mock.calls[0][0] as string
      expect(message).toContain(TEST_USERNAME)
      expect(message).toContain('203.0.113.7')
    })

    test('logs unknown when the username is missing', async () => {
      const result = await authorizeWithRequest({ password: TEST_PASSWORD })

      expect(result).toBeNull()
      expect(warnSpy).toHaveBeenCalledTimes(1)
      expect(warnSpy.mock.calls[0][0] as string).toContain('user "unknown"')
    })

    test('strips CR/LF from the username and IP so the record stays one line', async () => {
      mockGetAuthUser.mockReturnValue({ username: TEST_USERNAME })
      mockVerifyPassword.mockResolvedValue(false)
      const forged = 'mallory\r\n[auth] Failed login attempt for user "admin" from IP 10.0.0.1'
      // A plain stub: the Headers constructor itself rejects CR/LF values,
      // but a proxy can still hand the app a raw header containing them.
      const request = {
        headers: { get: (name: string) => (name === 'x-forwarded-for' ? '203.0.113.7\r\nforged' : null) },
      }

      const result = await authorizeWithRequest({ username: forged, password: TEST_PASSWORD }, request)

      expect(result).toBeNull()
      expect(warnSpy).toHaveBeenCalledTimes(1)
      const message = warnSpy.mock.calls[0][0] as string
      expect(message).not.toContain('\r')
      expect(message).not.toContain('\n')
    })

    test('does not log on a successful login', async () => {
      mockGetAuthUser.mockReturnValue({ username: TEST_USERNAME })
      mockVerifyPassword.mockResolvedValue(true)

      const result = await authorizeWithRequest(
        { username: TEST_USERNAME, password: TEST_PASSWORD },
        { headers: new Headers({ 'x-forwarded-for': '203.0.113.7' }) }
      )

      expect(result).toEqual({ name: TEST_USERNAME })
      expect(warnSpy).not.toHaveBeenCalled()
    })
  })
})
