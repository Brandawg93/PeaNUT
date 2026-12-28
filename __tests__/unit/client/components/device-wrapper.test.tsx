import React from 'react'
import { screen, waitFor, fireEvent, act, within } from '@testing-library/react'
import { toast } from 'sonner'
import { QueryClient } from '@tanstack/react-query'
import DeviceWrapper from '@/client/components/device-wrapper'
import { renderWithProviders, waitForSettings } from '../../../utils/test-utils'
import { threePhaseVars } from '../../../__mocks__/chartData'

jest.mock('lucide-react', () => jest.requireActual('lucide-react'))
jest.mock('react-i18next', () => {
  const i18n = jest.requireActual<typeof import('i18next')>('i18next').createInstance()
  const { outlets, clients, cancel } = jest.requireActual('@/client/i18n/locales/en/translation.json')
  void i18n.init({
    lng: 'en',
    initAsync: false,
    interpolation: { escapeValue: false },
    resources: { en: { translation: { outlets, clients, cancel } } },
  })

  return {
    initReactI18next: { type: '3rdParty', init: jest.fn() },
    useTranslation: () => ({ t: i18n.t.bind(i18n), i18n }),
  }
})

// Mock the next/navigation
jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: jest.fn(),
  }),
}))

globalThis.fetch = jest.fn(() =>
  Promise.resolve({
    json: () => Promise.resolve([{ name: '1.0.0' }]),
  })
) as jest.Mock

// Mock localStorage
const localStorageMock = (() => {
  let store: { [key: string]: string } = {}
  return {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, value: string) => {
      store[key] = value.toString()
    },
    clear: () => {
      store = {}
    },
  }
})()

Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
})

// Mock window.matchMedia for next-themes
Object.defineProperty(globalThis, 'matchMedia', {
  writable: true,
  value: jest.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: jest.fn(), // deprecated
    removeListener: jest.fn(), // deprecated
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    dispatchEvent: jest.fn(),
  })),
})

const mockDeviceData = {
  device: {
    name: 'test-ups',
    description: 'Test UPS',
    commands: ['test.command'],
    vars: {
      'ups.mfr': { value: 'Test Manufacturer' },
      'ups.model': { value: 'Test Model' },
      'device.serial': { value: '123456' },
      'ups.status': { value: 'OL' },
      'ups.load': { value: '50' },
      'ups.realpower.nominal': { value: '1000' },
      'battery.charge': { value: '75' },
      'battery.runtime': { value: '3600' },
    },
  },
  updated: new Date().toISOString(),
}

const mockGetDeviceAction = jest.fn()
const mockRunCommandAction = jest.fn()
const mockLogoutAction = jest.fn()

describe('DeviceWrapper', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
    })
    localStorage.clear()
  })

  afterEach(() => {
    mockGetDeviceAction.mockReset()
    mockRunCommandAction.mockReset()
    jest.clearAllMocks()
  })

  const renderComponent = async (settings = {}) => {
    const result = renderWithProviders(
      <DeviceWrapper
        device='test-ups'
        getDeviceAction={mockGetDeviceAction}
        runCommandAction={mockRunCommandAction}
        logoutAction={mockLogoutAction}
      />,
      { queryClient, settings }
    )
    await waitForSettings()
    return result
  }

  it('should show loading state initially', async () => {
    mockGetDeviceAction.mockImplementation(() => new Promise(() => {}))
    await renderComponent()
    expect(screen.getByTestId('loading-wrapper')).toBeInTheDocument()
  })

  it('should show empty state when no device data is available', async () => {
    mockGetDeviceAction.mockResolvedValue({ device: null })
    await renderComponent()
    await waitFor(() => {
      expect(screen.getByTestId('empty-wrapper')).toBeInTheDocument()
    })
  })

  it('should show error state instead of loading forever when the action rejects (#470)', async () => {
    mockGetDeviceAction.mockRejectedValue(new Error('ERR INVALID-ARGUMENT\n'))
    await renderComponent()
    await waitFor(() => {
      expect(screen.getByTestId('error-wrapper')).toBeInTheDocument()
    })
    expect(screen.queryByTestId('loading-wrapper')).not.toBeInTheDocument()
  })

  it('should keep showing the cached device when a background refresh fails', async () => {
    mockGetDeviceAction.mockResolvedValueOnce(mockDeviceData).mockRejectedValueOnce(new Error('boom'))
    await renderComponent()
    await waitFor(() => {
      expect(screen.getByTestId('wrapper')).toBeInTheDocument()
    })
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ['deviceData'] })
    })
    expect(screen.getByTestId('wrapper')).toBeInTheDocument()
    expect(screen.queryByTestId('error-wrapper')).not.toBeInTheDocument()
  })

  it('should display device information when data is available', async () => {
    mockGetDeviceAction.mockResolvedValue(mockDeviceData)
    await renderComponent()
    await waitFor(() => {
      expect(screen.getByText('Test Manufacturer')).toBeInTheDocument()
      expect(screen.getByText('Test Model')).toBeInTheDocument()
      expect(screen.getByText('123456')).toBeInTheDocument()
    })
  })

  it('should display correct status icon for OL status', async () => {
    mockGetDeviceAction.mockResolvedValue(mockDeviceData)
    await renderComponent()
    await waitFor(() => {
      expect(screen.getByTestId('check-icon')).toBeInTheDocument()
    })
  })

  it('should display correct status icon for OB status', async () => {
    const obStatusData = {
      ...mockDeviceData,
      device: {
        ...mockDeviceData.device,
        vars: {
          ...mockDeviceData.device.vars,
          'ups.status': { value: 'OB' },
        },
      },
    }
    mockGetDeviceAction.mockResolvedValue(obStatusData)
    await renderComponent()
    await waitFor(() => {
      expect(screen.getByTestId('triangle-icon')).toBeInTheDocument()
    })
  })

  it('should display correct status icon for LB status', async () => {
    const lbStatusData = {
      ...mockDeviceData,
      device: {
        ...mockDeviceData.device,
        vars: {
          ...mockDeviceData.device.vars,
          'ups.status': { value: 'LB' },
        },
      },
    }
    mockGetDeviceAction.mockResolvedValue(lbStatusData)
    await renderComponent()
    await waitFor(() => {
      expect(screen.getByTestId('exclamation-icon')).toBeInTheDocument()
    })
  })

  it('displays a numeric zero load and toggles to zero watts', async () => {
    mockGetDeviceAction.mockResolvedValue({
      ...mockDeviceData,
      device: {
        ...mockDeviceData.device,
        vars: { ...mockDeviceData.device.vars, 'ups.load': { value: 0 }, 'output.realpower': { value: 0 } },
      },
    })
    await renderComponent()
    await waitFor(() => expect(screen.getAllByTestId('gauge')).toHaveLength(2))
    fireEvent.click(screen.getAllByTestId('gauge')[0])
    expect(screen.getByText('0W')).toBeInTheDocument()
  })

  it('uses total phase watts when toggling three-phase load and battery displays', async () => {
    mockGetDeviceAction.mockResolvedValue({
      ...mockDeviceData,
      device: {
        ...mockDeviceData.device,
        vars: {
          ...threePhaseVars,
          'battery.charge': { value: 100 },
          'battery.runtime': { value: 3600 },
        },
      },
    })
    await renderComponent()
    await waitFor(() => expect(screen.getAllByTestId('gauge')).toHaveLength(2))
    const gauges = screen.getAllByTestId('gauge')
    fireEvent.click(gauges[0])
    expect(screen.getByText('16600W')).toBeInTheDocument()
    fireEvent.click(gauges[1])
    expect(screen.getByText('16600Wh')).toBeInTheDocument()
  })

  it('keeps the phase load gauge when total wattage is unavailable', async () => {
    localStorage.setItem('wattsOrPercent', 'true')
    const vars = { ...threePhaseVars }
    delete vars['output.L2.realpower']
    mockGetDeviceAction.mockResolvedValue({
      ...mockDeviceData,
      device: { ...mockDeviceData.device, vars },
    })
    await renderComponent()
    await waitFor(() => expect(screen.getByTestId('gauge')).toBeInTheDocument())
    expect(screen.queryByText('19800W')).not.toBeInTheDocument()
  })

  describe('clients', () => {
    const clientsOnly = { DASHBOARD_SECTIONS: [{ key: 'CLIENTS', enabled: true }] }
    const withClients = (clients: string[]) => ({ ...mockDeviceData, device: { ...mockDeviceData.device, clients } })

    it('lists the logged-in clients sorted, without duplicates, and marks local ones', async () => {
      mockGetDeviceAction.mockResolvedValue(withClients(['192.168.1.16', '::1', '192.168.1.2', '192.168.1.2']))
      await renderComponent(clientsOnly)

      expect(await screen.findByRole('heading', { name: 'Clients (3)' })).toBeInTheDocument()
      const items = within(screen.getByTestId('clients-list')).getAllByRole('listitem')
      expect(items.map((item) => item.textContent)).toEqual(['::1local', '192.168.1.2', '192.168.1.16'])
    })

    it('shows the host name above the address when reverse DNS has one', async () => {
      const data = withClients(['192.168.1.16', '192.168.1.2'])
      mockGetDeviceAction.mockResolvedValue({
        ...data,
        device: { ...data.device, clientNames: { '192.168.1.2': 'dns.example.lan' } },
      })
      await renderComponent(clientsOnly)

      const items = within(await screen.findByTestId('clients-list')).getAllByRole('listitem')
      // Still sorted by address; only the named one gets a second line.
      expect(items.map((item) => item.textContent)).toEqual(['dns.example.lan192.168.1.2', '192.168.1.16'])
      expect(within(items[0]).getByText('dns.example.lan')).toHaveClass('font-medium')
    })

    it('renders nothing when no client is reported', async () => {
      mockGetDeviceAction.mockResolvedValue(withClients([]))
      await renderComponent({
        DASHBOARD_SECTIONS: [{ key: 'VARIABLES', enabled: true }, ...clientsOnly.DASHBOARD_SECTIONS],
      })

      expect(await screen.findAllByText('Test Manufacturer', { exact: false })).not.toHaveLength(0)
      expect(screen.queryByTestId('clients-list')).not.toBeInTheDocument()
    })

    it('is hidden when the Clients section is turned off', async () => {
      mockGetDeviceAction.mockResolvedValue(withClients(['192.168.1.2']))
      await renderComponent({
        DASHBOARD_SECTIONS: [
          { key: 'VARIABLES', enabled: true },
          { key: 'CLIENTS', enabled: false },
        ],
      })

      expect(await screen.findAllByText('Test Manufacturer', { exact: false })).not.toHaveLength(0)
      expect(screen.queryByTestId('clients-list')).not.toBeInTheDocument()
    })
  })

  describe('outlets with the other dashboard sections hidden', () => {
    const sections = { DASHBOARD_SECTIONS: [{ key: 'OUTLETS', enabled: true }] }
    const commandTarget = { host: '192.168.1.20', port: 3493, name: 'test-ups' }
    const outletDeviceData = {
      ...mockDeviceData,
      commandTarget,
      device: {
        ...mockDeviceData.device,
        server: 'Rack B',
        commands: ['outlet.1.load.on', 'outlet.1.load.off', 'outlet.1.load.cycle', 'outlet.group.1.load.off'],
        vars: {
          ...mockDeviceData.device.vars,
          'outlet.1.name': { value: 'NAS' },
          'outlet.1.status': { value: 'on' },
          'outlet.2.status': { value: 'off' },
          'outlet.3.switchable': { value: 'yes' },
          'outlet.group.1.name': { value: 'Bank A' },
        },
      },
    }

    beforeEach(() => {
      toast.dismiss()
      mockGetDeviceAction.mockResolvedValue(outletDeviceData)
      mockRunCommandAction.mockResolvedValue({})
    })

    it('shows reported states independently of controls and ignores outlet groups', async () => {
      await renderComponent(sections)

      expect(await screen.findByRole('heading', { name: 'NAS' })).toBeInTheDocument()
      expect(screen.getByText('Status: On')).toBeInTheDocument()
      expect(screen.getByText('Status: Off')).toBeInTheDocument()
      expect(screen.getByText('Status: Unknown')).toBeInTheDocument()
      expect(screen.queryByText('Bank A')).not.toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: 'Turn off' })).toHaveLength(1)
      expect(screen.queryByRole('button', { name: 'Turn on' })).not.toBeInTheDocument()
    })

    it.each([
      ['Turn off', 'outlet.1.load.off'],
      ['Power cycle', 'outlet.1.load.cycle'],
    ])('confirms %s with the specific outlet, UPS and server', async (label, command) => {
      await renderComponent(sections)
      const trigger = await screen.findByRole('button', { name: label })
      fireEvent.click(trigger)
      let dialog = await screen.findByRole('alertdialog', { name: `${label} Outlet 1 (NAS)?` })
      expect(within(dialog).getByText(/Outlet 1 \(NAS\) on test-ups \(Rack B\) will/)).toBeInTheDocument()
      expect(mockRunCommandAction).not.toHaveBeenCalled()

      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(mockRunCommandAction).not.toHaveBeenCalled()

      fireEvent.click(trigger)
      dialog = await screen.findByRole('alertdialog')
      fireEvent.click(within(dialog).getByRole('button', { name: label }))

      expect(await screen.findByText('Command sent to Outlet 1 (NAS)')).toBeInTheDocument()
      expect(screen.getByText('Status: On')).toBeInTheDocument()
      expect(mockRunCommandAction).toHaveBeenCalledTimes(1)
      expect(mockRunCommandAction).toHaveBeenCalledWith(commandTarget, command)
      expect(mockGetDeviceAction).toHaveBeenLastCalledWith('test-ups', {
        host: commandTarget.host,
        port: commandTarget.port,
      })
    })

    it('shows a rejected command with only Outlets enabled and skips the refresh', async () => {
      mockRunCommandAction.mockResolvedValueOnce({ error: 'Access denied' })
      await renderComponent(sections)

      fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }))
      const dialog = await screen.findByRole('alertdialog')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }))

      expect(await screen.findByText('Command failed for Outlet 1 (NAS): Access denied')).toBeInTheDocument()
      expect(mockGetDeviceAction).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: 'Turn off' })).toBeEnabled()
    })

    it('reports an unavailable refresh after NUT accepts the command', async () => {
      mockGetDeviceAction.mockResolvedValueOnce(outletDeviceData).mockRejectedValueOnce(new Error('Server offline'))
      await renderComponent(sections)

      fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }))
      const dialog = await screen.findByRole('alertdialog')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }))

      expect(
        await screen.findByText('Command sent to Outlet 1 (NAS). Could not refresh outlet status.')
      ).toBeInTheDocument()
      expect(screen.getByText('Status: On')).toBeInTheDocument()
    })

    it('blocks duplicate and overlapping commands until the same outlet is refreshed', async () => {
      const poweredOff = {
        ...outletDeviceData,
        device: {
          ...outletDeviceData.device,
          vars: { ...outletDeviceData.device.vars, 'outlet.1.status': { value: 'off' } },
        },
      }
      let completeCommand!: (value: { error?: string }) => void
      let completeRefresh!: (value: typeof outletDeviceData) => void
      mockRunCommandAction.mockReturnValueOnce(
        new Promise((resolve) => {
          completeCommand = resolve
        })
      )
      mockGetDeviceAction.mockResolvedValueOnce(poweredOff).mockReturnValueOnce(
        new Promise((resolve) => {
          completeRefresh = resolve
        })
      )

      await renderComponent(sections)
      const turnOn = await screen.findByRole('button', { name: 'Turn on' })
      const powerCycle = screen.getByRole('button', { name: 'Power cycle' })
      fireEvent.click(turnOn)
      fireEvent.click(turnOn)
      fireEvent.click(powerCycle)
      expect(mockRunCommandAction).toHaveBeenCalledTimes(1)
      expect(mockRunCommandAction).toHaveBeenCalledWith(commandTarget, 'outlet.1.load.on')
      expect(turnOn).toBeDisabled()
      expect(powerCycle).toBeDisabled()
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

      await act(async () => completeCommand({}))
      expect(await screen.findByText('Command sent to Outlet 1 (NAS)')).toBeInTheDocument()
      expect(turnOn).toBeDisabled()
      expect(powerCycle).toBeDisabled()

      await act(async () => completeRefresh(outletDeviceData))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Turn off' })).toBeEnabled())
      expect(screen.getByText('Status: On')).toBeInTheDocument()
      expect(powerCycle).toBeEnabled()
    })
  })

  // Helper for toggle tests
  function testToggleGauge({
    describeName,
    gaugeIndex,
    localStorageKey,
    missingVars = [],
    initialValueTrue = 'true',
    initialValueFalse = 'false',
  }: {
    describeName: string
    gaugeIndex: number
    localStorageKey: string
    missingVars?: string[]
    initialValueTrue?: string
    initialValueFalse?: string
  }) {
    it(`${describeName}: should toggle localStorage preference when gauge is clicked`, async () => {
      mockGetDeviceAction.mockResolvedValue(mockDeviceData)
      await renderComponent()
      await waitFor(() => {
        expect(screen.getByTestId('wrapper')).toBeInTheDocument()
      })
      const gauges = screen.getAllByTestId('gauge')
      expect(gauges.length).toBeGreaterThan(gaugeIndex)
      fireEvent.click(gauges[gaugeIndex])
      await waitFor(() => {
        expect(localStorage.getItem(localStorageKey)).toBe(initialValueTrue)
      })
    })

    it(`${describeName}: should initialize with localStorage preference for true`, async () => {
      localStorage.setItem(localStorageKey, initialValueTrue)
      mockGetDeviceAction.mockResolvedValue(mockDeviceData)
      await renderComponent()
      await waitFor(() => {
        expect(screen.getByTestId('wrapper')).toBeInTheDocument()
        expect(localStorage.getItem(localStorageKey)).toBe(initialValueTrue)
      })
    })

    it(`${describeName}: should initialize with localStorage preference for false`, async () => {
      localStorage.setItem(localStorageKey, initialValueFalse)
      mockGetDeviceAction.mockResolvedValue(mockDeviceData)
      await renderComponent()
      await waitFor(() => {
        expect(screen.getByTestId('wrapper')).toBeInTheDocument()
        expect(localStorage.getItem(localStorageKey)).toBe(initialValueFalse)
      })
    })

    for (const missingVar of missingVars) {
      it(`${describeName}: should handle missing ${missingVar} gracefully`, async () => {
        const dataWithoutVar = {
          ...mockDeviceData,
          device: {
            ...mockDeviceData.device,
            vars: {
              ...mockDeviceData.device.vars,
              [missingVar]: undefined,
            },
          },
        }
        mockGetDeviceAction.mockResolvedValue(dataWithoutVar)
        await renderComponent()
        await waitFor(() => {
          expect(screen.getByTestId('wrapper')).toBeInTheDocument()
        })
        // If missingVar affects display, check for N/A
        if (['ups.load', 'battery.charge'].includes(missingVar)) {
          const naElements = screen.getAllByText('N/A')
          expect(naElements.length).toBeGreaterThan(0)
          // Don't test toggle functionality for these critical variables
          return
        }
        // Only click and assert if the gauge exists
        const gauges = screen.queryAllByTestId('gauge')
        if (gauges.length > gaugeIndex) {
          fireEvent.click(gauges[gaugeIndex])
          await waitFor(() => {
            expect(localStorage.getItem(localStorageKey)).toBe(initialValueTrue)
          })
        }
        // If gauge doesn't exist, don't assert localStorage value
      })
    }
  }

  testToggleGauge({
    describeName: 'toggleWattsOrPercent',
    gaugeIndex: 0,
    localStorageKey: 'wattsOrPercent',
    missingVars: ['ups.realpower.nominal', 'ups.load'],
  })

  testToggleGauge({
    describeName: 'toggleWattHours',
    gaugeIndex: 1,
    localStorageKey: 'wattHours',
    missingVars: ['battery.charge', 'ups.load', 'ups.realpower.nominal', 'battery.runtime'],
  })

  describe('toggle functions integration', () => {
    it('should persist both preferences independently in localStorage', async () => {
      mockGetDeviceAction.mockResolvedValue(mockDeviceData)
      await renderComponent()

      await waitFor(() => {
        expect(screen.getByTestId('wrapper')).toBeInTheDocument()
      })

      // Toggle both to their alternative displays
      const gauges = screen.getAllByTestId('gauge')
      fireEvent.click(gauges[0]) // Toggle load to watts
      fireEvent.click(gauges[1]) // Toggle battery to watt-hours

      await waitFor(() => {
        expect(localStorage.getItem('wattsOrPercent')).toBe('true')
        expect(localStorage.getItem('wattHours')).toBe('true')
      })
    })
  })
})
