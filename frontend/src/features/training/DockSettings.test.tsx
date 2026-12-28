import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { DockSettings } from './TrainingPages'
import { defaultTrainingPreferences } from './storage'

// Only the settings dialog is rendered. Modules imported with the page read
// browser globals on import: bare window and document targets are enough for them, and the theme
// bootstrap, which styles the document, is replaced.
vi.hoisted(() => {
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', new EventTarget())
})
vi.mock('../../app/theme/bootstrap', () => ({ themeStore: {} }))

const ergSetting = (markup: string) =>
  markup.match(/<input[^>]*>(?=Use ERG for workout targets)/)?.[0] ?? ''

test.each([
  [true, true],
  [false, false],
])(
  'the workout ERG setting is disabled while a trainer Stop is pending: %s',
  (ergStopping, disabled) => {
    const markup = renderToStaticMarkup(
      <DockSettings
        freeRide={false}
        allowTrainer
        preferences={defaultTrainingPreferences}
        ergOn={false}
        ergStopping={ergStopping}
        setWorkoutErg={async () => {}}
        onClose={() => {}}
      />,
    )
    const input = ergSetting(markup)
    expect(input).toContain('type="checkbox"')
    expect(input.includes('disabled=""')).toBe(disabled)
  },
)

test('the workout ERG setting shows the saved choice when ERG is off', () => {
  const markup = renderToStaticMarkup(
    <DockSettings
      freeRide={false}
      allowTrainer
      preferences={{ ...defaultTrainingPreferences, ergForTargets: false }}
      ergOn={false}
      ergStopping={false}
      setWorkoutErg={async () => {}}
      onClose={() => {}}
    />,
  )
  expect(ergSetting(markup)).not.toContain('checked')
})
