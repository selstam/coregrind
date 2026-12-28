import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ActivityDelivery } from '../../api/integrations'
import { StravaSyncButton, stravaButtonState } from './Integrations'

vi.mock('../account/SessionProvider', () => ({ useSession: () => ({ session: { id: 'rider' } }) }))

const delivery = (state: ActivityDelivery['state'], failureReason: string | null = null): ActivityDelivery => ({
  destination: 'strava', available: true, state, connection: 'connected', activityUrl: null,
  checkingExistingUpload: false, failureReason,
})
const render = (state: ActivityDelivery['state'], sending = false, failureReason: string | null = null) =>
  renderToStaticMarkup(
    <StravaSyncButton delivery={delivery(state, failureReason)} sending={sending} sendError={null} onSend={() => {}} />,
  )

describe('Strava sync button', () => {
  it('walks the happy path in the button: Sync → Queued → Uploading → Success', () => {
    expect(stravaButtonState('notSent', false, null)).toEqual({ label: 'Sync to Strava', disabled: false })
    expect(stravaButtonState('notSent', true, null)).toMatchObject({ label: 'Queued', disabled: true })
    expect(stravaButtonState('queued', false, null)).toMatchObject({ label: 'Queued', disabled: true })
    expect(stravaButtonState('submitting', false, null)).toMatchObject({ label: 'Uploading', disabled: true })
    expect(stravaButtonState('processing', true, null)).toMatchObject({ label: 'Uploading', disabled: true })
    expect(stravaButtonState('sent', false, 'success')).toMatchObject({ label: 'Success', disabled: true })
  })

  it('walks the failure path: Failure, then Retry', () => {
    expect(stravaButtonState('failed', false, 'failure')).toMatchObject({ label: 'Failure', disabled: true })
    expect(stravaButtonState('failed', false, null)).toEqual({ label: 'Retry', disabled: false })
    expect(stravaButtonState('failed', true, null)).toMatchObject({ label: 'Queued', disabled: true })
    expect(stravaButtonState('needsConnection', false, null)).toEqual({ label: 'Retry', disabled: false })
  })

  it('does not offer a retry when Strava may already have the ride', () => {
    expect(stravaButtonState('unconfirmed', false, null)).toMatchObject({ label: 'Not confirmed', disabled: true })
  })

  it('shows no status text beside the button', () => {
    const html = render('failed', false, 'Strava rejected the file.')
    expect(html).toMatch(/^<button[^>]*title="Strava rejected the file\."[^>]*>Retry<\/button>$/)
    expect(render('submitting')).toMatch(/^<button[^>]*disabled=""[^>]*>Uploading<\/button>$/)
  })

  it('shows the synced badge once sent', () => {
    expect(render('sent')).toContain('Synced to Strava')
    expect(render('sent')).not.toContain('<button')
  })
})
