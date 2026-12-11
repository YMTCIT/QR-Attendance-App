/**
 * Integration test for the scanner page with a fake html5-qrcode camera.
 * Proves the camera session is started ONCE and is never stopped/restarted,
 * that rapid duplicate decodes send ONE request, that a successful check-in
 * goes straight to the top of the attendance log (highlighted, no full-screen
 * overlay), that duplicate check-ins show a notice below the camera controls,
 * and that a connection error is never displayed as success.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScanOutcome } from '../src/types/attendance'

// ---- fake camera ----------------------------------------------------------
const camera = vi.hoisted(() => ({
  starts: 0,
  stops: 0,
  constructed: 0,
  lastSelector: null as unknown,
  lastConfig: null as null | Record<string, unknown>,
  onSuccess: null as null | ((text: string) => void),
}))

vi.mock('html5-qrcode', () => {
  class FakeHtml5Qrcode {
    isScanning = false
    private readonly id: string
    constructor(id: string) {
      this.id = id
      camera.constructed++
    }
    async start(selector: { facingMode?: { exact: string } }, config: Record<string, unknown>, onSuccess: (t: string) => void) {
      camera.starts++
      camera.lastSelector = selector
      camera.lastConfig = config
      camera.onSuccess = onSuccess
      const facingMode = selector.facingMode?.exact ?? 'user'
      const video = document.createElement('video')
      const track = {
        label: facingMode === 'user' ? 'camera2 1, facing front' : 'camera2 0, facing back',
        readyState: 'live',
        getSettings: () => ({ facingMode }),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }
      Object.defineProperty(video, 'srcObject', { value: { getVideoTracks: () => [track] } })
      document.getElementById(this.id)?.appendChild(video)
      this.isScanning = true
      return null
    }
    async stop() {
      camera.stops++
      this.isScanning = false
    }
    clear() {
      const el = document.getElementById(this.id)
      if (el) el.innerHTML = ''
    }
  }
  return { Html5Qrcode: FakeHtml5Qrcode, Html5QrcodeSupportedFormats: { QR_CODE: 0 } }
})

// ---- fake app services ------------------------------------------------------
type LogResult = { entries: { key: string; name: string; scanned_at: string }[]; total: number }
const submitCheckIn = vi.hoisted(() => vi.fn<(code: string) => Promise<ScanOutcome>>())
const fetchCheckInLog = vi.hoisted(() => vi.fn<(limit: number) => Promise<LogResult>>())
const fetchEventLogo = vi.hoisted(() => vi.fn<(id: number) => Promise<string | null>>())
const activeEvent = vi.hoisted(() => ({ logoVersion: null as string | null }))
vi.mock('../src/features/events/api', () => ({ fetchEventLogo }))
vi.mock('../src/features/attendance/api', () => ({
  submitCheckIn,
  fetchCheckInLog,
  checkInLogKey: (name: string, scannedAt: string) => `${name}|${Date.parse(scannedAt)}`,
}))
const logEntry = (name: string, scannedAt: string) => ({ key: `${name}|${Date.parse(scannedAt)}`, name, scanned_at: scannedAt })

vi.mock('../src/hooks/useAuth', () => ({
  useAuth: () => ({ role: 'scanner', email: 'staff@example.test', signOut: vi.fn(async () => undefined) }),
}))

vi.mock('../src/hooks/useActiveEvent', () => ({
  useActiveEvent: () => ({
    event: { id: 1, name: 'CIT University Event', date: '2026-12-01', venue: 'Gym', logo_version: activeEvent.logoVersion },
    loading: false,
    error: null,
    realtime: 'connected',
    lastChecked: new Date(),
    refresh: vi.fn(async () => undefined),
  }),
}))

beforeAll(() => {
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn(), enumerateDevices: vi.fn(async () => []) },
    configurable: true,
  })
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

beforeEach(() => {
  camera.starts = 0
  camera.stops = 0
  camera.constructed = 0
  camera.onSuccess = null
  camera.lastConfig = null
  localStorage.clear()
  submitCheckIn.mockReset()
  fetchCheckInLog.mockReset()
  fetchEventLogo.mockReset()
  activeEvent.logoVersion = null
  fetchCheckInLog.mockResolvedValue({ entries: [logEntry('Pedro Reyes', '2026-12-01T00:30:00Z')], total: 1 })
})

function logRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.checkin-log__row'))
}

afterEach(() => cleanup())

async function renderScanner() {
  const { default: ScannerPage } = await import('../src/pages/ScannerPage')
  const page = () => createElement(MemoryRouter, null, createElement(ScannerPage))
  const { rerender } = render(page())
  await waitFor(() => expect(camera.onSuccess).not.toBeNull())
  await screen.findByText('Ready to Scan')
  return () => rerender(page())
}

function decode(text: string) {
  act(() => camera.onSuccess!(text))
}

describe('ScannerPage (front camera, continuous session)', () => {
  it('requests the FRONT camera with an exact facingMode constraint and decodes the whole frame', async () => {
    await renderScanner()
    expect(camera.lastSelector).toEqual({ facingMode: { exact: 'user' } })
    // No centre-only decode region: a code is read anywhere in view.
    expect(camera.lastConfig?.qrbox).toBeUndefined()
    expect(camera.lastConfig?.fps).toBe(15)
    expect(document.querySelector('.scanner-reader--mirror')).not.toBeNull()
    // The header pill updates one render after the camera reports "running".
    expect(await screen.findByText('Front camera')).toBeTruthy()
    expect(screen.getByText('Attendance Log')).toBeTruthy()
    expect(screen.queryByText('Present Your QR Code')).toBeNull()
    expect(screen.getByText('CIT University Event')).toBeTruthy()
    // The log loads the active event's check-ins from the server.
    expect(await screen.findByText('Pedro Reyes')).toBeTruthy()
    expect(screen.getByText('8:30 AM')).toBeTruthy()
  })

  it('positions controls and log below the camera and shows a logo only when the active event has one', async () => {
    const updatePage = await renderScanner()
    const preview = document.querySelector('.scanner-viewport')
    const controls = screen.getByRole('button', { name: /Use back camera/ }).parentElement
    const log = screen.getByRole('region', { name: 'Attendance log' })
    const citLogo = screen.getByRole('img', { name: 'CIT University' })
    expect(citLogo.getAttribute('src')).toBe('/brand/cit-logo.svg')
    expect(controls?.previousElementSibling).toBe(preview)
    expect(log.previousElementSibling).toBe(preview?.parentElement)
    expect(fetchEventLogo).not.toHaveBeenCalled()
    expect(screen.queryByRole('img', { name: 'CIT University Event logo' })).toBeNull()

    const src = 'data:image/png;base64,iVBORw0KGgo='
    fetchEventLogo.mockResolvedValueOnce(src)
    activeEvent.logoVersion = 'new-logo'
    updatePage()
    const logo = await screen.findByRole('img', { name: 'CIT University Event logo' })
    expect(logo.getAttribute('src')).toBe(src)
    expect(logo.className).toBe(citLogo.className)
    expect(fetchEventLogo).toHaveBeenCalledWith(1)

    activeEvent.logoVersion = null
    updatePage()
    expect(screen.queryByRole('img', { name: 'CIT University Event logo' })).toBeNull()
    expect(camera.starts).toBe(1)
  })

  it('caps the scrollable list at 20 even when a new check-in is added locally', async () => {
    const entries = Array.from({ length: 24 }, (_, i) =>
      logEntry(`Attendee ${i + 1}`, new Date(Date.UTC(2026, 11, 1, 0, 35 - i)).toISOString()),
    )
    fetchCheckInLog.mockResolvedValue({ entries, total: 24 })
    await renderScanner()
    const list = await screen.findByRole('list', { name: 'Recent check-ins' })
    expect(list.tabIndex).toBe(0)
    expect(fetchCheckInLog).toHaveBeenCalledWith(20)
    expect(logRows()).toHaveLength(20)
    expect(screen.getByText('24')).toBeTruthy()

    submitCheckIn.mockResolvedValue({
      status: 'ok', name: 'New attendee', event_name: 'CIT University Event', scanned_at: '2026-12-01T00:45:00Z',
    })
    decode('NEW')
    await screen.findByText('New attendee')
    expect(logRows()[0].textContent).toContain('New attendee')
    expect(logRows()).toHaveLength(20)
    expect(screen.queryByText('Attendee 20')).toBeNull()

    const newerEntries = Array.from({ length: 20 }, (_, i) =>
      logEntry(`Later attendee ${i + 1}`, new Date(Date.UTC(2026, 11, 1, 1, 35 - i)).toISOString()),
    )
    fetchCheckInLog.mockResolvedValue({ entries: newerEntries, total: 45 })
    act(() => window.dispatchEvent(new Event('online')))
    await screen.findByText('45')
    expect(screen.queryByText('New attendee')).toBeNull()
    expect(logRows()).toHaveLength(20)
  })

  it('sends one request for a burst of decodes and puts the name at the top of the log, highlighted, with no overlay', async () => {
    submitCheckIn.mockResolvedValue({
      status: 'ok',
      name: 'Juan Dela Cruz',
      event_name: 'CIT University Event',
      scanned_at: '2026-12-01T00:35:00Z',
    })
    await renderScanner()
    await screen.findByText('Pedro Reyes')
    const startsBefore = camera.starts

    for (let i = 0; i < 8; i++) decode('ABC001')
    expect(submitCheckIn).toHaveBeenCalledTimes(1)
    expect(submitCheckIn).toHaveBeenCalledWith('ABC001')

    // Newest first, highlighted; older entry below it.
    await waitFor(() => expect(logRows()[0]?.textContent).toContain('Juan Dela Cruz'))
    expect(logRows()[0].className).toContain('checkin-log__row--new')
    expect(logRows()[0].textContent).toContain('8:35 AM')
    expect(logRows()[1].textContent).toContain('Pedro Reyes')
    expect(logRows()[1].className).not.toContain('checkin-log__row--new')
    expect(screen.getByText('2')).toBeTruthy() // "2 checked in"

    // No full-screen success overlay.
    expect(screen.queryByText('WELCOME!')).toBeNull()
    expect(screen.queryByRole('alertdialog')).toBeNull()

    // The log re-syncs with the server right after a local success.
    await waitFor(() => expect(fetchCheckInLog.mock.calls.length).toBeGreaterThanOrEqual(2))

    // Holding the same code in view never triggers a second request.
    decode('ABC001')
    expect(submitCheckIn).toHaveBeenCalledTimes(1)

    // After the scan cooldown (500 ms) the next attendee is accepted on the SAME camera session.
    submitCheckIn.mockResolvedValueOnce({ status: 'already', name: 'Maria Santos', scanned_at: '2026-12-01T00:20:00Z' })
    await waitFor(
      () => {
        decode('ABC002')
        expect(submitCheckIn).toHaveBeenCalledTimes(2)
      },
      { timeout: 3000, interval: 100 },
    )
    const notice = (await screen.findByText('ALREADY CHECKED IN')).closest('[role="status"]')
    const controls = screen.getByRole('button', { name: /Use back camera/ }).parentElement
    expect(notice?.previousElementSibling).toBe(controls)
    expect(notice?.textContent).toContain('Maria Santos')
    expect(notice?.textContent).toContain('Checked in at: 8:20 AM')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(logRows()).toHaveLength(2)

    expect(camera.starts).toBe(startsBefore)
    expect(camera.stops).toBe(0)
    expect(document.querySelector('#camera-reader video')).not.toBeNull()
  }, 15_000)

  it('keeps a just-confirmed check-in visible even if a slower, older log sync finishes afterwards', async () => {
    submitCheckIn.mockResolvedValue({ status: 'ok', name: 'Ana Lim', event_name: 'E', scanned_at: '2026-12-01T00:40:00Z' })
    // The initial log load is slow: it starts BEFORE the scan and resolves after it.
    let resolveStale: (v: LogResult) => void = () => undefined
    fetchCheckInLog.mockImplementationOnce(() => new Promise((r) => (resolveStale = r)))
    await renderScanner()

    // Later syncs (after the scan) include the new row, as the server would.
    fetchCheckInLog.mockResolvedValue({
      entries: [logEntry('Ana Lim', '2026-12-01T00:40:00Z'), logEntry('Pedro Reyes', '2026-12-01T00:30:00Z')],
      total: 2,
    })
    decode('ABC009')
    await waitFor(() => expect(logRows()[0]?.textContent).toContain('Ana Lim'))

    await act(async () => resolveStale({ entries: [logEntry('Pedro Reyes', '2026-12-01T00:30:00Z')], total: 1 }))
    expect(logRows()[0].textContent).toContain('Ana Lim')
    expect(logRows()[0].className).toContain('checkin-log__row--new')
  })

  it('switches to the BACK camera and back, remembering the choice', async () => {
    await renderScanner()
    expect(await screen.findByText('Front camera')).toBeTruthy()
    const startsBefore = camera.starts

    act(() => screen.getByRole('button', { name: /Use back camera/ }).click())
    await waitFor(() => expect(camera.lastSelector).toEqual({ facingMode: { exact: 'environment' } }))
    expect(await screen.findByText('Back camera')).toBeTruthy()
    expect(camera.stops).toBe(1) // the front camera was closed first
    expect(camera.starts).toBe(startsBefore + 1)
    expect(document.querySelector('.scanner-reader--mirror')).toBeNull() // back camera is not mirrored
    expect(localStorage.getItem('cit-qr:camera')).toBe('back')

    // Scanning still works on the back camera.
    submitCheckIn.mockResolvedValue({ status: 'ok', name: 'Back Cam Person', event_name: 'E', scanned_at: '2026-12-01T00:50:00Z' })
    await screen.findByText('Ready to Scan')
    decode('ABC777')
    await waitFor(() => expect(logRows()[0]?.textContent).toContain('Back Cam Person'))

    act(() => screen.getByRole('button', { name: /Use front camera/ }).click())
    await waitFor(() => expect(camera.lastSelector).toEqual({ facingMode: { exact: 'user' } }))
    expect(await screen.findByText('Front camera')).toBeTruthy()
    expect(localStorage.getItem('cit-qr:camera')).toBe('front')
  })

  it('full screen hides the header, keeps the scanner and log, and requests browser fullscreen', async () => {
    let fsElement: Element | null = null
    const requestFullscreen = vi.fn(async () => {
      fsElement = document.documentElement
    })
    const exitFullscreen = vi.fn(async () => {
      fsElement = null
    })
    Object.defineProperty(document, 'fullscreenElement', { get: () => fsElement, configurable: true })
    Object.defineProperty(document.documentElement, 'requestFullscreen', { value: requestFullscreen, configurable: true })
    Object.defineProperty(document, 'exitFullscreen', { value: exitFullscreen, configurable: true })

    try {
      await renderScanner()
      await screen.findByText('Pedro Reyes')
      expect(screen.getByText('CIT QR Attendance')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Log out' })).toBeTruthy()

      await act(async () => screen.getByRole('button', { name: /^.?\s*Full screen$/ }).click())
      expect(requestFullscreen).toHaveBeenCalledTimes(1)
      // Header (title, sound, dashboard, log out) is gone…
      expect(screen.queryByText('CIT QR Attendance')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Log out' })).toBeNull()
      expect(screen.queryByRole('button', { name: /Sound/ })).toBeNull()
      // …the scanner, the log and the toggle remain, and the camera was not restarted.
      expect(document.querySelector('#camera-reader video')).not.toBeNull()
      expect(screen.getByText('Attendance Log')).toBeTruthy()
      expect(screen.getByText('Pedro Reyes')).toBeTruthy()
      expect(camera.stops).toBe(0)

      // Toggle off again.
      await act(async () => screen.getByRole('button', { name: /Exit full screen/ }).click())
      expect(exitFullscreen).toHaveBeenCalledTimes(1)
      expect(screen.getByText('CIT QR Attendance')).toBeTruthy()

      // Leaving browser fullscreen another way (Esc / back) also restores the header.
      await act(async () => screen.getByRole('button', { name: /^.?\s*Full screen$/ }).click())
      expect(screen.queryByText('CIT QR Attendance')).toBeNull()
      fsElement = null
      act(() => {
        document.dispatchEvent(new Event('fullscreenchange'))
      })
      expect(screen.getByText('CIT QR Attendance')).toBeTruthy()
    } finally {
      delete (document as unknown as Record<string, unknown>).fullscreenElement
      delete (document.documentElement as unknown as Record<string, unknown>).requestFullscreen
      delete (document as unknown as Record<string, unknown>).exitFullscreen
    }
  })

  it('full screen still works when the browser refuses real fullscreen', async () => {
    await renderScanner()
    await act(async () => screen.getByRole('button', { name: /^.?\s*Full screen$/ }).click())
    expect(screen.queryByText('CIT QR Attendance')).toBeNull()
    expect(screen.getByRole('button', { name: /Exit full screen/ })).toBeTruthy()
  })

  it('starts on the back camera when this device chose it before', async () => {
    localStorage.setItem('cit-qr:camera', 'back')
    await renderScanner()
    expect(camera.lastSelector).toEqual({ facingMode: { exact: 'environment' } })
    expect(await screen.findByText('Back camera')).toBeTruthy()
  })

  it('never shows success for a connection error', async () => {
    submitCheckIn.mockResolvedValue({ status: 'network_error', detail: 'timeout' })
    await renderScanner()
    decode('ABC003')
    expect(await screen.findByText('CONNECTION ERROR')).toBeTruthy()
    expect(screen.getByText('Attendance could not be confirmed.')).toBeTruthy()
    expect(screen.queryByText('WELCOME!')).toBeNull()
    expect(screen.queryByText('Attendance Recorded')).toBeNull()
  })

  it.each([
    [{ status: 'invalid' } as ScanOutcome, 'INVALID QR CODE', 'This QR code is not registered.'],
    [{ status: 'wrong_event' } as ScanOutcome, 'NOT REGISTERED FOR THIS EVENT', 'This QR code is not registered for the active event.'],
    [{ status: 'no_event' } as ScanOutcome, 'NO ACTIVE EVENT', 'Please contact the administrator.'],
  ])('shows the %s overlay', async (outcome, title, line) => {
    submitCheckIn.mockResolvedValue(outcome)
    await renderScanner()
    decode('ZZZ')
    expect(await screen.findByText(title)).toBeTruthy()
    expect(screen.getAllByText(line).length).toBeGreaterThan(0)
  })
})
