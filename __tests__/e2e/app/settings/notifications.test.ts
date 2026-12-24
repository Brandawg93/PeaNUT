import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test('delivers a PeaNUT test notification to an authenticated ntfy subscriber', async ({ page, request }) => {
  const serverUrl = process.env.NTFY_SERVER_URL
  const password = process.env.PEANUT_TEST_NTFY_PASSWORD
  if (!serverUrl || !password) throw new Error('Start the ntfy fixture with the end-to-end test runner.')

  const username = 'peanut-test'
  const topic = `peanut-test-${randomUUID()}`
  await page.goto('/settings')
  await page.getByRole('tab', { name: 'Notifications' }).click()
  await page.getByRole('checkbox', { name: 'ntfy', exact: true }).check()
  const url = page.getByRole('textbox', { name: 'ntfy server URL' })
  await expect(url).toHaveValue(serverUrl)
  await expect(url).not.toBeEditable()
  await page.getByRole('textbox', { name: 'Topic', exact: true }).fill(topic)
  await page.getByLabel('Authentication').selectOption('password')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(`${password}-invalid`)
  await page.getByRole('button', { name: 'Send test' }).click()
  await expect(page.getByText('Could not send the test.', { exact: false })).toBeVisible()

  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Send test' }).click()
  await expect(page.getByText('ntfy accepted the test notification.')).toBeVisible()

  const response = await request.get(new URL(`${topic}/json?poll=1`, serverUrl).href, {
    headers: { Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` },
  })
  await expect(response).toBeOK()
  const messages = (await response.text())
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter(({ event }) => event === 'message')
  expect(messages).toEqual([
    expect.objectContaining({
      topic,
      title: 'PeaNUT test notification',
      message: 'PeaNUT can send alerts to this ntfy topic.',
    }),
  ])
})
