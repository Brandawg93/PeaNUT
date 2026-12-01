import WebSocket from 'ws'

export function createTestWebSocket(baseURL: string | undefined, path: string): WebSocket {
  if (!baseURL) throw new Error('Playwright baseURL is required for WebSocket tests')
  const url = new URL(path, baseURL)
  url.protocol = 'ws:'
  return new WebSocket(url)
}

export async function receiveWebSocketMessage(baseURL: string | undefined, path: string): Promise<string> {
  const socket = createTestWebSocket(baseURL, path)
  try {
    return await new Promise<string>((resolve, reject) => {
      socket.on('message', (data) => resolve(data.toString()))
      socket.on('error', reject)
      socket.on('close', () => reject(new Error('WebSocket closed before the error message')))
    })
  } finally {
    socket.terminate()
  }
}
