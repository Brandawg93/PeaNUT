/**
 * The InfluxDB client build that the server uses, not the browser one that jsdom selects:
 * @jest-environment-options {"customExportConditions": ["node"]}
 */
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http'
import { AddressInfo } from 'node:net'
import InfluxWriter from '@/server/influxdb'

// The real client against a local HTTP server that answers like InfluxDB 2.x.
let server: Server
let url: string
let requests: Array<{ method?: string; url?: string; authorization?: string; body: string }>
let respondToWrite: (response: ServerResponse) => void

const influxError = (status: number, code: string, message: string) => (response: ServerResponse) =>
  response
    .writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
    .end(JSON.stringify({ code, message }))

beforeAll(async () => {
  server = createServer((request: IncomingMessage, response) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization, body })
      if (request.url?.startsWith('/ping')) response.writeHead(204).end()
      else respondToWrite(response)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

beforeEach(() => {
  requests = []
  respondToWrite = (response) => response.writeHead(204).end()
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
})

const testConnection = (writeUrl = url, org = 'my-org', bucket = 'my-bucket') =>
  new InfluxWriter(writeUrl, 'my-token', org, bucket).testConnection()

describe('InfluxWriter.testConnection', () => {
  it('pings, then sends an empty write with the token to the org and bucket', async () => {
    await expect(testConnection()).resolves.toBeUndefined()
    expect(requests.map((r) => r.url?.split('?')[0])).toEqual(['/ping', '/api/v2/write'])
    const write = requests[1]
    expect(write.method).toBe('POST')
    expect(write.authorization).toBe('Token my-token')
    expect(write.body).toBe('')
    expect(Object.fromEntries(new URL(write.url!, url).searchParams)).toEqual({
      org: 'my-org',
      bucket: 'my-bucket',
      precision: 's',
    })
  })

  it('escapes the org and bucket names in the write URL', async () => {
    await testConnection(url, 'a&b=c', 'my bucket/1')
    const params = new URL(requests[1].url!, url).searchParams
    expect(params.get('org')).toBe('a&b=c')
    expect(params.get('bucket')).toBe('my bucket/1')
  })

  it.each([
    ['a wrong token', 401, 'unauthorized', 'unauthorized access'],
    ['a token that cannot write', 403, 'forbidden', 'insufficient permissions for write'],
    ['a bucket that does not exist', 404, 'not found', 'bucket "my-bucket" not found'],
  ])('fails with InfluxDB’s message for %s', async (_case, status, code, message) => {
    respondToWrite = influxError(status, code, message)
    await expect(testConnection()).rejects.toMatchObject({ statusCode: status, message })
  })

  it('fails without trying to write when nothing answers the ping', async () => {
    const closed = createServer()
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve))
    const closedUrl = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`
    await new Promise((resolve) => closed.close(resolve))

    await expect(testConnection(closedUrl)).rejects.toThrow()
    expect(requests).toEqual([])
  })
})
