import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import SettingsWrapper from '@/client/components/settings-wrapper'
import { LanguageContext } from '@/client/context/language'
import { SettingsContext } from '@/client/context/settings'
import { TEST_USERNAME, TEST_PASSWORD, TEST_HOSTNAME } from '../../../utils/test-constants'
// import { useRouter } from 'next/navigation'

globalThis.fetch = jest.fn(() =>
  Promise.resolve({
    json: () => Promise.resolve([{ name: '1.0.0' }]),
  })
) as jest.Mock

const mockCheckSettingsAction = jest.fn()
const mockGetSettingsAction = jest.fn()
const mockSetSettingsAction = jest.fn()
const mockExportSettingsAction = jest.fn()
const mockImportSettingsAction = jest.fn()
const mockDeleteSettingsAction = jest.fn()
const mockUpdateServersAction = jest.fn()
const mockTestConnectionAction = jest.fn().mockResolvedValue('success')
const mockTestInfluxConnectionAction = jest.fn()

const settingsWrapper = () => (
  <LanguageContext.Provider value='en'>
    <SettingsWrapper
      checkSettingsAction={mockCheckSettingsAction}
      getSettingsAction={mockGetSettingsAction}
      setSettingsAction={mockSetSettingsAction}
      exportSettingsAction={mockExportSettingsAction}
      importSettingsAction={mockImportSettingsAction}
      deleteSettingsAction={mockDeleteSettingsAction}
      updateServersAction={mockUpdateServersAction}
      testConnectionAction={mockTestConnectionAction}
      testInfluxConnectionAction={mockTestInfluxConnectionAction}
      notificationActions={{
        loadNotifications: jest.fn(),
        saveNotifications: jest.fn(),
        testNotification: jest.fn(),
      }}
    />
  </LanguageContext.Provider>
)

const renderComponent = () => render(settingsWrapper())
describe('SettingsWrapper', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('renders the settings wrapper component', async () => {
    mockCheckSettingsAction.mockResolvedValue(true)
    mockGetSettingsAction.mockResolvedValueOnce([{ server: { HOST: TEST_HOSTNAME, PORT: 8080 }, saved: true }])

    renderComponent()

    await waitFor(() => {
      expect(screen.getByTestId('settings-wrapper')).toBeInTheDocument()
    })
  })

  it('loads server settings if settings check passes', async () => {
    mockCheckSettingsAction.mockResolvedValue(true)
    mockGetSettingsAction.mockResolvedValueOnce([{ HOST: TEST_HOSTNAME, PORT: 8080, DISABLED: false }])

    renderComponent()

    await waitFor(() => {
      expect(screen.getAllByText('settings.manageServers').length).toBeGreaterThan(0)
    })
  })

  it('handles server change correctly', async () => {
    mockCheckSettingsAction.mockResolvedValue(true)
    const servers = [
      { HOST: TEST_HOSTNAME, PORT: 8080, USERNAME: TEST_USERNAME, PASSWORD: TEST_PASSWORD, DISABLED: false },
    ]
    mockGetSettingsAction.mockResolvedValueOnce(servers)
    mockGetSettingsAction.mockResolvedValueOnce('influxHost')
    mockGetSettingsAction.mockResolvedValueOnce('influxToken')
    mockGetSettingsAction.mockResolvedValueOnce('influxOrg')
    mockGetSettingsAction.mockResolvedValueOnce('influxBucket')

    renderComponent()

    await waitFor(() => {
      expect(screen.getByTestId('server')).toBeInTheDocument()
    })

    const serverInput = screen.getByTestId('server')
    fireEvent.change(serverInput, { target: { value: 'newhost' } })

    await waitFor(() => {
      expect(screen.getByDisplayValue('newhost')).toBeInTheDocument()
    })
  })

  it('persists DISABLED flag when saving servers', async () => {
    mockCheckSettingsAction.mockResolvedValue(true)
    const servers = [
      { HOST: TEST_HOSTNAME, PORT: 8080, USERNAME: TEST_USERNAME, PASSWORD: TEST_PASSWORD, DISABLED: true },
    ]
    mockGetSettingsAction.mockResolvedValueOnce(servers)
    mockGetSettingsAction.mockResolvedValueOnce('influxHost')
    mockGetSettingsAction.mockResolvedValueOnce('influxToken')
    mockGetSettingsAction.mockResolvedValueOnce('influxOrg')
    mockGetSettingsAction.mockResolvedValueOnce('influxBucket')
    mockGetSettingsAction.mockResolvedValueOnce(10)
    mockGetSettingsAction.mockResolvedValueOnce('MM/DD/YYYY')
    mockGetSettingsAction.mockResolvedValueOnce('12-hour')
    mockGetSettingsAction.mockResolvedValueOnce('celsius')
    mockGetSettingsAction.mockResolvedValueOnce([
      { key: 'KPIS', enabled: true },
      { key: 'CHARTS', enabled: true },
      { key: 'VARIABLES', enabled: true },
    ])
    mockGetSettingsAction.mockResolvedValueOnce(false)

    renderComponent()

    await waitFor(() => {
      expect(screen.getByTestId('settings-wrapper')).toBeInTheDocument()
    })

    // Click apply in servers tab
    const applyButtons = await screen.findAllByText('settings.apply')
    const serversApply = applyButtons[0]
    serversApply.click()

    await waitFor(() => {
      expect(mockUpdateServersAction).toHaveBeenCalledWith([
        { HOST: TEST_HOSTNAME, PORT: 8080, USERNAME: TEST_USERNAME, PASSWORD: TEST_PASSWORD, DISABLED: true },
      ])
    })
  })

  describe('chart history switch', () => {
    const refreshSettings = jest.fn()

    const openInfluxTab = async (readHistory?: boolean) => {
      const settings: Record<string, unknown> = {
        INFLUX_HOST: 'http://influx',
        INFLUX_TOKEN: 'token',
        INFLUX_ORG: 'org',
        INFLUX_BUCKET: 'bucket',
        INFLUX_INTERVAL: 10,
        INFLUX_READ_HISTORY: readHistory,
      }
      mockCheckSettingsAction.mockResolvedValue(true)
      mockGetSettingsAction.mockReset().mockImplementation(async (key: string) => settings[key])
      mockTestInfluxConnectionAction.mockResolvedValue(undefined)
      render(
        <SettingsContext.Provider value={{ settings: {}, refreshSettings }}>
          {settingsWrapper()}
        </SettingsContext.Provider>
      )
      await waitFor(() => expect(mockGetSettingsAction).toHaveBeenCalled())
      fireEvent.mouseDown(screen.getByText('settings.influxDb'), { button: 0 })
      return screen.findByTestId('influx-read-history')
    }

    it('is off by default, and testing the connection does not test reading', async () => {
      expect(await openInfluxTab()).not.toBeChecked()
      fireEvent.click(screen.getByText('connect.test'))
      await waitFor(() =>
        expect(mockTestInfluxConnectionAction).toHaveBeenCalledWith('http://influx', 'token', 'org', 'bucket', false)
      )
    })

    it('tests reading when on, even before it is saved', async () => {
      fireEvent.click(await openInfluxTab())
      fireEvent.click(screen.getByText('connect.test'))
      await waitFor(() =>
        expect(mockTestInfluxConnectionAction).toHaveBeenCalledWith('http://influx', 'token', 'org', 'bucket', true)
      )
    })

    it('is saved with the connection, and the pages already open pick it up', async () => {
      fireEvent.click(await openInfluxTab())
      fireEvent.click(screen.getByText('settings.apply'))
      await waitFor(() => expect(refreshSettings).toHaveBeenCalled())
      expect(mockSetSettingsAction).toHaveBeenCalledWith('INFLUX_READ_HISTORY', true)
      expect(mockSetSettingsAction).toHaveBeenCalledWith('INFLUX_HOST', 'http://influx')
    })

    it('shows the saved value, and is turned off by Clear', async () => {
      const readHistory = await openInfluxTab(true)
      expect(readHistory).toBeChecked()
      fireEvent.click(screen.getByText('connect.clear'))
      expect(readHistory).not.toBeChecked()
      expect(mockDeleteSettingsAction).toHaveBeenCalledWith('INFLUX_READ_HISTORY')
    })
  })
})
