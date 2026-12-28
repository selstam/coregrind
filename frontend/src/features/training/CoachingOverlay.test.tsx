import { createRef } from 'react'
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
const dock = createRef<HTMLElement>()
const pauseButton = createRef<HTMLButtonElement>()

test.each(['small', 'medium', 'large'] as const)(
  'renders workout messages at the %s size',
  (size) => {
    const markup = renderToStaticMarkup(
      <CoachingOverlay
        dock={dock}
        pauseButton={pauseButton}
        prompt={prompt}
        size={size}
      />,
    )
    expect(markup).toContain(`training-coaching-overlay--${size}`)
    expect(markup).toContain('Hold this effort and stay relaxed')
  },
)

test('uses the medium message size by default', () => {
  const markup = renderToStaticMarkup(
    <CoachingOverlay dock={dock} pauseButton={pauseButton} prompt={prompt} />,
  )
  expect(markup).toContain('training-coaching-overlay--medium')
})
