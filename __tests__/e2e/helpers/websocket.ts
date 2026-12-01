import WebSocket from 'ws'

export async function receiveWebSocketMessage(baseURL: string | undefined, path: string): Promise<string> {
  const url = new URL(path, baseURL)
  url.protocol = 'ws:'
  const socket = new WebSocket(url)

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
