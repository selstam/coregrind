import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  EmailPreferencesLoadState,
  EmailPreferenceSwitches,
} from './EmailPreferences'
import type { EmailPreferences as EmailPreferencesState } from '../../api/emailPreferences'

vi.mock('../account/SessionProvider', () => ({
  useSession: () => ({ session: { id: 'test-owner' }, update: vi.fn() }),
}))

const allOn: EmailPreferencesState = {
  accountSecurity: true,
  trainingMilestones: true,
  trainingReminders: true,
  coreGrindNews: true,
}

describe('email preference switches', () => {
  it('renders four named switches with default enabled states and only security locked', () => {
    const markup = renderToStaticMarkup(
      <EmailPreferenceSwitches
        preferences={{ ...allOn, accountSecurity: false }}
        onChange={vi.fn()}
      />,
    )
    expect(markup.match(/role="switch"/g)).toHaveLength(4)
    expect(markup).toContain('Account &amp; security')
    expect(markup).toContain('Training milestones')
    expect(markup).toContain('Training reminders')
    expect(markup).toContain('CoreGrind news')
    expect(markup.match(/checked=""/g)).toHaveLength(4)
    expect(markup.match(/disabled=""/g)).toHaveLength(1)
    const securitySwitch = markup.match(/<input id="email-preference-accountSecurity"[^>]*>/)?.[0]
    expect(securitySwitch).toContain('checked=""')
    expect(securitySwitch).toContain('disabled=""')
    expect(markup).not.toContain('Always on')
    expect(markup.match(/>On</g)).toHaveLength(4)
    expect(markup).toContain('aria-describedby="email-preference-trainingMilestones-description"')
  })

  it('shows an opted-out preference as unchecked and Off', () => {
    const markup = renderToStaticMarkup(
      <EmailPreferenceSwitches
        preferences={{ ...allOn, trainingReminders: false }}
        onChange={vi.fn()}
      />,
    )
    expect(markup).toContain('id="email-preference-trainingReminders" class="email-preference__switch" type="checkbox" role="switch" aria-describedby="email-preference-trainingReminders-description"/>')
    expect(markup).toContain('>Off</span>')
  })

  it('marks available switches busy without removing keyboard focus', () => {
    const markup = renderToStaticMarkup(
      <EmailPreferenceSwitches preferences={allOn} saving onChange={vi.fn()} />,
    )
    expect(markup.match(/aria-disabled="true"/g)).toHaveLength(3)
    expect(markup.match(/aria-busy="true"/g)).toHaveLength(4)
    expect(markup.match(/disabled=""/g)).toHaveLength(1)
  })

  it('shows no preference values while loading or after a load error', () => {
    const loading = renderToStaticMarkup(<EmailPreferencesLoadState loading />)
    const error = renderToStaticMarkup(<EmailPreferencesLoadState onRetry={vi.fn()} />)
    expect(loading).toContain('Loading saved email preferences')
    expect(loading).not.toContain('role="switch"')
    expect(loading).not.toContain('>On<')
    expect(error).toContain('role="alert"')
    expect(error).toContain('Try again')
    expect(error).not.toContain('role="switch"')
    expect(error).not.toContain('>On<')
  })
})
