import { isIP } from 'node:net'
import { Resolver } from 'node:dns/promises'
import { createDebugLogger } from '@/server/debug'

// Host names for NUT client addresses, from reverse DNS (PTR records).
//
// The device page must not hang on DNS: a misconfigured resolver can take seconds to fail. So
// getClientNames() waits at most WAIT_MS for addresses it has no answer for yet (a working resolver
// answers in milliseconds, so names show on the first load), and lets slower lookups finish in the
// background, for a later refresh. Results are cached per address, failures too, so a broken
// resolver delays a page by at most WAIT_MS, once per address per NEGATIVE_TTL_MS.

const POSITIVE_TTL_MS = 10 * 60 * 1000
const NEGATIVE_TTL_MS = 5 * 60 * 1000
const LOOKUP_TIMEOUT_MS = 1000
const WAIT_MS = 250
const MAX_ENTRIES = 256

type Entry = { name?: string; expires: number }

type ReverseResolver = Pick<Resolver, 'reverse'>

const debug = createDebugLogger('CLIENT_NAMES')
const cache = new Map<string, Entry>()
const pending = new Map<string, Promise<void>>()
let resolver: ReverseResolver = new Resolver({ timeout: LOOKUP_TIMEOUT_MS, tries: 1 })

// Loopback clients are the NUT server's own upsmon: the page marks them "local" instead.
const isLoopback = (address: string) => address === '::1' || address.startsWith('127.')

const toName = (names: string[]) => names[0]?.replace(/\.$/, '') || undefined

function store(address: string, entry: Entry) {
  cache.delete(address)
  cache.set(address, entry)
  // Map keeps insertion order: drop the oldest entries beyond the limit.
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string)
}

function lookup(address: string): Promise<void> {
  const running = pending.get(address)
  if (running) return running

  const task = resolver
    .reverse(address)
    .then(
      (names) => {
        const name = toName(names)
        store(address, { name, expires: Date.now() + (name ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS) })
      },
      (error: unknown) => {
        debug.debug('Reverse DNS lookup failed', {
          address,
          error: error instanceof Error ? error.message : String(error),
        })
        store(address, { expires: Date.now() + NEGATIVE_TTL_MS })
      }
    )
    .finally(() => pending.delete(address))
  pending.set(address, task)
  return task
}

/**
 * Host names for the given client addresses, keyed by address; addresses without one are left out.
 * Expired entries are refreshed in the background while their cached name is still returned.
 * Addresses never looked up are waited for, up to WAIT_MS in total.
 */
export async function getClientNames(addresses: Array<string>, waitMs = WAIT_MS): Promise<Record<string, string>> {
  const now = Date.now()
  const unknown: Array<Promise<void>> = []
  const candidates = [...new Set(addresses)].filter((address) => isIP(address) && !isLoopback(address))
  for (const address of candidates) {
    const entry = cache.get(address)
    if (!entry) unknown.push(lookup(address))
    else if (entry.expires <= now) void lookup(address)
  }

  if (unknown.length) {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      Promise.all(unknown),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs)
      }),
    ])
    clearTimeout(timer)
  }

  const names: Record<string, string> = {}
  for (const address of candidates) {
    const name = cache.get(address)?.name
    if (name) names[address] = name
  }
  return names
}

/** Test helpers: replace the resolver, wait for background lookups, and reset state. */
export const clientNamesForTests = {
  setResolver(next: ReverseResolver) {
    resolver = next
  },
  async settle() {
    await Promise.all(pending.values())
  },
  reset() {
    cache.clear()
    pending.clear()
    resolver = new Resolver({ timeout: LOOKUP_TIMEOUT_MS, tries: 1 })
  },
}
