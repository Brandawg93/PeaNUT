import { expect, test } from '@playwright/test'
import { createTestWebSocket, receiveWebSocketMessage } from '../../helpers/websocket'

test.describe('WebSocket', () => {
  test('should handle websocket connection', async ({ request }) => {
    const response = await request.get('/api/ws')

    expect(response.status()).toBe(426) // WebSocket upgrade status
  })

  test('forwards commands to the configured NUT server', async ({ baseURL }) => {
    const socket = createTestWebSocket(baseURL, '/api/ws')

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
    const message = await receiveWebSocketMessage(baseURL, '/api/ws?nutHost=not-allowed.invalid&nutPort=3493')
    expect(JSON.parse(message)).toEqual({ type: 'error', message: 'Connection to this server is not allowed' })
  })
})
