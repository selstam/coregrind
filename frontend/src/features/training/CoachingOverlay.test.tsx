import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import type { WorkoutSession } from '@coregrind/workout-core'
import { CoachingOverlay } from './CoachingOverlay'

const prompt = {
  key: 'message-1',
  visible: true,
  countdownSeconds: null,
  prompt: { text: 'Hold this effort and stay relaxed' },
} as unknown as WorkoutSession['activePrompt']

test.each(['small', 'medium', 'large'] as const)(
  'renders workout messages at the %s size',
  (size) => {
    const markup = renderToStaticMarkup(
      <CoachingOverlay prompt={prompt} size={size} />,
    )
    expect(markup).toContain(`training-coaching-overlay--${size}`)
    expect(markup).toContain('Hold this effort and stay relaxed')
  },
)

test('uses the medium message size by default', () => {
  const markup = renderToStaticMarkup(
    <CoachingOverlay prompt={prompt} />,
  )
  expect(markup).toContain('training-coaching-overlay--medium')
})
