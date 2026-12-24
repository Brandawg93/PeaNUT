import { UPGRADE } from '@/app/api/ws/route'
import { getToken } from 'next-auth/jwt'
import { getSettings } from '@/app/actions'

jest.mock('next-auth/jwt', () => ({ getToken: jest.fn() }))
jest.mock('@/app/actions', () => ({ getSettings: jest.fn() }))

const mockedGetToken = jest.mocked(getToken)
const mockedGetSettings = jest.mocked(getSettings)

const makeClient = () =>
  ({
    send: jest.fn(),
    close: jest.fn(),
    on: jest.fn(),
    readyState: 1,
  }) as any

const makeRequest = () =>
  ({
    headers: new Headers(),
    nextUrl: new URL('http://localhost:3000/api/ws?nutHost=localhost&nutPort=3493'),
    url: 'http://localhost:3000/api/ws?nutHost=localhost&nutPort=3493',
  }) as any

describe('UPGRADE auth gate', () => {
  const env = { ...process.env }

  beforeEach(() => {
    jest.clearAllMocks()
    delete process.env.WEB_USERNAME
    delete process.env.WEB_PASSWORD
    delete process.env.AUTH_DISABLED
    mockedGetSettings.mockResolvedValue([] as any)
  })

  afterAll(() => {
    process.env = env
  })

  it('rejects an unauthenticated connection when no WEB_USERNAME/WEB_PASSWORD are set', async () => {
    mockedGetToken.mockResolvedValue(null)
    const client = makeClient()

    await UPGRADE(client, {} as any, makeRequest())

    expect(client.send).toHaveBeenCalledWith(expect.stringContaining('Unauthorized'))
    expect(client.close).toHaveBeenCalled()
    expect(mockedGetSettings).not.toHaveBeenCalled()
  })

  it('skips the token check when AUTH_DISABLED=true', async () => {
    process.env.AUTH_DISABLED = 'true'
    const client = makeClient()

    await UPGRADE(client, {} as any, makeRequest())

    // Past the auth gate: it reaches the allow-list check and stops there instead
    expect(mockedGetToken).not.toHaveBeenCalled()
    expect(mockedGetSettings).toHaveBeenCalled()
    expect(client.send).toHaveBeenCalledWith(expect.stringContaining('not allowed'))
  })

  it('passes the gate with a valid session token', async () => {
    mockedGetToken.mockResolvedValue({ sub: '1' } as any)
    const client = makeClient()

    await UPGRADE(client, {} as any, makeRequest())

    expect(mockedGetSettings).toHaveBeenCalled()
    expect(client.send).toHaveBeenCalledWith(expect.stringContaining('not allowed'))
  })
})
