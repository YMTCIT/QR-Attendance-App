import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventsPanel } from '../src/features/events/EventsPanel'
import type { EventWithCount } from '../src/features/events/api'

const rpc = vi.hoisted(() => vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: string | null; error: null }>>())
vi.mock('../src/lib/supabase', () => ({ supabase: { rpc } }))

const png = readFileSync(join(import.meta.dirname, '../public/icons/icon-192.png'))
const event: EventWithCount = {
  id: 3, name: 'Event A', date: '2026-12-01', venue: null, active: true,
  created_at: '2026-11-30T00:00:00Z', updated_at: '2026-11-30T00:00:00Z', registrants: 0,
}

beforeEach(() => {
  rpc.mockReset()
  rpc.mockResolvedValue({ data: null, error: null })
  vi.stubGlobal('Image', class {
    src = ''
    async decode() {}
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('event logo field', () => {
  it('previews an uploaded PNG and saves it together with the new event', async () => {
    const onChanged = vi.fn()
    render(<EventsPanel events={[]} loading={false} error={null} onChanged={onChanged} />)
    fireEvent.click(screen.getByRole('button', { name: /Create event/ }))
    fireEvent.change(screen.getByLabelText(/Event name/), { target: { value: 'Event with logo' } })
    const file = new File([Uint8Array.from(png)], 'event.png', { type: 'image/png' })
    fireEvent.change(screen.getByLabelText('Event logo (PNG)'), { target: { files: [file] } })
    expect((await screen.findByRole('img', { name: 'Event logo preview' })).getAttribute('src')).toBe(
      'data:image/png;base64,' + png.toString('base64'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(rpc).toHaveBeenCalledWith('save_event', {
      p_event_id: null, p_name: 'Event with logo', p_date: expect.any(String), p_venue: null,
      p_logo_base64: png.toString('base64'), p_remove_logo: false,
    })
  })

  it('loads the current logo in Edit Event and can remove it on save', async () => {
    rpc.mockResolvedValueOnce({ data: png.toString('base64'), error: null })
    const onChanged = vi.fn()
    render(<EventsPanel events={[event]} loading={false} error={null} onChanged={onChanged} />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await screen.findByRole('img', { name: 'Event logo preview' })
    expect(rpc).toHaveBeenCalledWith('get_event_logo', { p_event_id: 3 })
    fireEvent.click(screen.getByRole('button', { name: 'Remove logo' }))
    expect(screen.queryByRole('img', { name: 'Event logo preview' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(rpc).toHaveBeenCalledWith('save_event', {
      p_event_id: 3, p_name: 'Event A', p_date: '2026-12-01', p_venue: null,
      p_logo_base64: null, p_remove_logo: true,
    })
  })

  it('rejects a file that is not a PNG while allowing an event with no logo', async () => {
    const onChanged = vi.fn()
    render(<EventsPanel events={[]} loading={false} error={null} onChanged={onChanged} />)
    fireEvent.click(screen.getByRole('button', { name: /Create event/ }))
    fireEvent.change(screen.getByLabelText(/Event name/), { target: { value: 'Plain event' } })
    const file = new File(['invalid'], 'fake.png', { type: 'image/png' })
    fireEvent.change(screen.getByLabelText('Event logo (PNG)'), { target: { files: [file] } })
    expect((await screen.findByRole('alert')).textContent).toBe('Choose a valid PNG image.')
    expect(screen.queryByRole('img', { name: 'Event logo preview' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(rpc).toHaveBeenCalledWith('save_event', {
      p_event_id: null, p_name: 'Plain event', p_date: expect.any(String), p_venue: null,
      p_logo_base64: null, p_remove_logo: false,
    })
  })
})
