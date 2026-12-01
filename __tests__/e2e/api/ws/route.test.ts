import { expect, test } from '@playwright/test'
import WebSocket from 'ws'

test.describe('WebSocket', () => {
  test('should handle websocket connection', async ({ request }) => {
    const response = await request.get('/api/ws')

    expect(response.status()).toBe(426) // WebSocket upgrade status
  })

  test('forwards commands to the configured NUT server', async ({ baseURL }) => {
    const url = new URL('/api/ws', baseURL)
    url.protocol = 'ws:'
    const socket = new WebSocket(url)

    try {
      const response = await new Promise<string>((resolve, reject) => {
        let received = ''
        socket.on('open', () => socket.send('LIST UPS\r'))
        socket.on('message', (message) => {
          received += message.toString()
          if (received.includes('END LIST UPS')) resolve(received)
        })
        socket.on('error', reject)
        socket.on('close', () => reject(new Error('WebSocket closed before the NUT response')))
      })

      expect(response).toContain('BEGIN LIST UPS')
      expect(response).toContain('END LIST UPS')
    } finally {
      socket.terminate()
    }
  })

  test('rejects connections to servers outside the allow-list', async ({ baseURL }) => {
    const url = new URL('/api/ws?nutHost=not-allowed.invalid&nutPort=3493', baseURL)
    url.protocol = 'ws:'
    const socket = new WebSocket(url)

    try {
      const message = await new Promise<string>((resolve, reject) => {
        socket.on('message', (data) => resolve(data.toString()))
        socket.on('error', reject)
        socket.on('close', () => reject(new Error('WebSocket closed before the error message')))
      })

      expect(JSON.parse(message)).toEqual({ type: 'error', message: 'Connection to this server is not allowed' })
    } finally {
      socket.terminate()
    }
  })
})
