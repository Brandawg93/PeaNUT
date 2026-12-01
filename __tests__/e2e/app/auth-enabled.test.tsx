import { expect, test } from '@playwright/test'
import WebSocket from 'ws'

const hostname = process.env.HOSTNAME ?? 'localhost'
const port = process.env.PORT ?? '3000'

test.describe('Auth Enabled', () => {
  test('redirects to login when accessing protected routes', async ({ page }) => {
    await page.goto(`http://${hostname}:${port}/`)

    expect(page.url()).toContain('/login')
    await expect(page.locator('[data-testid="login-wrapper"]')).toBeAttached()
  })

  test('redirects to login when accessing settings', async ({ page }) => {
    await page.goto(`http://${hostname}:${port}/settings`)

    expect(page.url()).toContain('/login')
    await expect(page.locator('[data-testid="login-wrapper"]')).toBeAttached()
  })

  test('allows access to login page directly', async ({ page }) => {
    await page.goto(`http://${hostname}:${port}/login`)

    expect(page.url()).toContain('/login')
    await expect(page.locator('[data-testid="login-wrapper"]')).toBeAttached()
  })

  test('rejects unauthenticated WebSocket connections', async ({ baseURL }) => {
    const url = new URL('/api/ws', baseURL)
    url.protocol = 'ws:'
    const socket = new WebSocket(url)

    try {
      const message = await new Promise<string>((resolve, reject) => {
        socket.on('message', (data) => resolve(data.toString()))
        socket.on('error', reject)
        socket.on('close', () => reject(new Error('WebSocket closed before the error message')))
      })

      expect(JSON.parse(message)).toEqual({ type: 'error', message: 'Unauthorized' })
    } finally {
      socket.terminate()
    }
  })
})
