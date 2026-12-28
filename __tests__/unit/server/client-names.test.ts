import { getClientNames, clientNamesForTests } from '@/server/client-names'

const reverse = jest.fn<Promise<string[]>, [string]>()

beforeEach(() => {
  clientNamesForTests.reset()
  reverse.mockReset()
  clientNamesForTests.setResolver({ reverse })
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('getClientNames', () => {
  it('returns names on the first call when the resolver answers quickly', async () => {
    reverse.mockResolvedValue(['nas.example.lan.'])

    // Trailing dot of the PTR name removed.
    expect(await getClientNames(['192.168.1.2'])).toEqual({ '192.168.1.2': 'nas.example.lan' })
    expect(await getClientNames(['192.168.1.2'])).toEqual({ '192.168.1.2': 'nas.example.lan' })
    expect(reverse).toHaveBeenCalledTimes(1)
  })

  it('does not wait longer than the limit for a slow resolver, and uses its answer later', async () => {
    let resolve!: (names: string[]) => void
    reverse.mockReturnValue(new Promise((r) => (resolve = r)))

    const started = Date.now()
    expect(await getClientNames(['192.168.1.2'], 20)).toEqual({})
    expect(Date.now() - started).toBeLessThan(1000)

    resolve(['nas.example.lan'])
    await clientNamesForTests.settle()
    expect(await getClientNames(['192.168.1.2'], 20)).toEqual({ '192.168.1.2': 'nas.example.lan' })
    expect(reverse).toHaveBeenCalledTimes(1)
  })

  it('does not look up loopback addresses or anything that is not an IP address', async () => {
    expect(await getClientNames(['::1', '127.0.0.1', 'not-an-address', ''])).toEqual({})
    expect(reverse).not.toHaveBeenCalled()
  })

  it('caches failures, so a broken resolver is asked once per address', async () => {
    reverse.mockRejectedValue(Object.assign(new Error('queryPtr ESERVFAIL'), { code: 'ESERVFAIL' }))

    for (let i = 0; i < 3; i++) {
      expect(await getClientNames(['192.168.1.2'])).toEqual({})
    }
    expect(reverse).toHaveBeenCalledTimes(1)
  })

  it('treats an empty answer like a failure', async () => {
    reverse.mockResolvedValue([])
    expect(await getClientNames(['192.168.1.2'])).toEqual({})
    expect(await getClientNames(['192.168.1.2'])).toEqual({})
    expect(reverse).toHaveBeenCalledTimes(1)
  })

  it('shares one lookup between concurrent refreshes and duplicate addresses', async () => {
    reverse.mockResolvedValue(['nas.example.lan'])

    const results = await Promise.all([getClientNames(['192.168.1.2', '192.168.1.2']), getClientNames(['192.168.1.2'])])

    expect(reverse).toHaveBeenCalledTimes(1)
    expect(results).toEqual([{ '192.168.1.2': 'nas.example.lan' }, { '192.168.1.2': 'nas.example.lan' }])
  })

  it('serves an expired name without waiting while it refreshes in the background', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
    reverse.mockResolvedValueOnce(['old.example.lan'])
    await getClientNames(['192.168.1.2'])

    // Still fresh: no new lookup.
    now.mockReturnValue(1_000_000 + 9 * 60 * 1000)
    expect(await getClientNames(['192.168.1.2'])).toEqual({ '192.168.1.2': 'old.example.lan' })
    expect(reverse).toHaveBeenCalledTimes(1)

    // Expired: the old name comes back right away, even though the refresh hasn't answered yet.
    let resolve!: (names: string[]) => void
    reverse.mockReturnValueOnce(new Promise((r) => (resolve = r)))
    now.mockReturnValue(1_000_000 + 11 * 60 * 1000)
    expect(await getClientNames(['192.168.1.2'])).toEqual({ '192.168.1.2': 'old.example.lan' })

    resolve(['new.example.lan'])
    await clientNamesForTests.settle()
    expect(await getClientNames(['192.168.1.2'])).toEqual({ '192.168.1.2': 'new.example.lan' })
    expect(reverse).toHaveBeenCalledTimes(2)
  })

  it('retries a failed lookup after the negative cache expires', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
    reverse.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(['nas.example.lan'])
    expect(await getClientNames(['192.168.1.2'])).toEqual({})

    // Expired failures are retried in the background (the old answer, none, is returned meanwhile).
    now.mockReturnValue(1_000_000 + 6 * 60 * 1000)
    await getClientNames(['192.168.1.2'])
    await clientNamesForTests.settle()
    expect(await getClientNames(['192.168.1.2'])).toEqual({ '192.168.1.2': 'nas.example.lan' })
  })
})
