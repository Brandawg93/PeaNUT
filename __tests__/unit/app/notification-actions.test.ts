import { loadNotifications, saveNotifications, testNotification } from '@/app/settings/notification-actions'
import { canManageSettings } from '@/server/settings-access'
import { YamlSettings } from '@/server/settings'
import { sendNtfy } from '@/server/notifications/ntfy'

jest.mock('@/server/settings-access')
jest.mock('@/server/settings')
jest.mock('@/server/notifications/ntfy')

const ntfy = {
  url: 'https://ntfy.sh/',
  topic: 'ups-alerts',
  authMethod: 'token' as const,
  username: '',
  credential: 'example-token',
}
const config = { enabled: true, ntfy }
const draft = { ...config, ntfy: { ...ntfy, credential: '' } }

beforeEach(() => {
  jest.mocked(canManageSettings).mockResolvedValue(true)
  jest.mocked(YamlSettings.prototype.get).mockImplementation((key) => (key === 'NOTIFICATIONS' ? config : []))
  jest.mocked(YamlSettings.prototype.set).mockReturnValue(true)
})

test('requires authorization to read, change, or test notifications', async () => {
  jest.mocked(canManageSettings).mockResolvedValue(false)
  await expect(loadNotifications()).resolves.toBeNull()
  await expect(saveNotifications(config)).resolves.toMatchObject({ ok: false })
  await expect(testNotification(ntfy)).resolves.toMatchObject({ ok: false })
  expect(YamlSettings).not.toHaveBeenCalled()
  expect(sendNtfy).not.toHaveBeenCalled()
})

test('keeps stored credentials on the server and retains them when saving the same destination', async () => {
  await expect(loadNotifications()).resolves.toMatchObject({ config: draft, hasCredential: true })
  await expect(saveNotifications(draft)).resolves.toEqual({ ok: true })
  expect(YamlSettings.prototype.set).toHaveBeenCalledWith('NOTIFICATIONS', expect.objectContaining(config))
  await expect(testNotification(draft.ntfy)).resolves.toEqual({ ok: true })
  expect(sendNtfy).toHaveBeenCalledWith(ntfy, expect.objectContaining({ title: 'PeaNUT test notification' }))
})

test('rejects invalid changes before persisting and reports a failed write', async () => {
  await expect(saveNotifications({ enabled: true, ntfy: null })).resolves.toMatchObject({ ok: false })
  await expect(saveNotifications({ ...draft, ntfy: { ...draft.ntfy, topic: 'changed' } })).resolves.toMatchObject({
    ok: false,
  })
  expect(YamlSettings.prototype.set).not.toHaveBeenCalled()

  jest.mocked(YamlSettings.prototype.set).mockReturnValue(false)
  await expect(saveNotifications(draft)).resolves.toEqual({ ok: false, error: 'notifications.notSaved' })
})

test('rejects a destination supplied by the client when it differs from the deployment endpoint', async () => {
  const differentDestination = { ...ntfy, url: 'https://other.example.test' }
  const expected = { ok: false, error: 'notifications.untrustedDestination' }

  await expect(saveNotifications({ ...draft, ntfy: differentDestination })).resolves.toEqual(expected)
  await expect(testNotification(differentDestination)).resolves.toEqual(expected)
  expect(YamlSettings.prototype.set).not.toHaveBeenCalled()
  expect(sendNtfy).not.toHaveBeenCalled()
})
