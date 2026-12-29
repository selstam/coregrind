import { useEffect, useRef, useState } from 'react'
import type { WorkoutSession } from '@coregrind/workout-core'
import {
  defaultWorkoutMessageSize,
  type WorkoutMessageSize,
} from './workoutMessageSize'
import { useFittedMessage } from './fitMessage'

/**
 * A coaching message at the bottom of the training stage, between the numbers
 * and the controls. The last message is kept while its overlay fades out.
 */
export function CoachingOverlay({
  prompt,
  size = defaultWorkoutMessageSize,
}: {
  prompt: WorkoutSession['activePrompt']
  size?: WorkoutMessageSize
}) {
  const [displayed, setDisplayed] = useState(prompt)
  const [visible, setVisible] = useState(Boolean(prompt))
  const message = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!prompt) {
      setVisible(false)
      return
    }
    if (!displayed || displayed.key === prompt.key) {
      setDisplayed(prompt)
      setVisible(true)
      return
    }
    setVisible(false)
    const timer = window.setTimeout(() => {
      setDisplayed(prompt)
      setVisible(true)
    }, 240)
    return () => window.clearTimeout(timer)
  }, [prompt, displayed?.key])
  const text = displayed?.visible ? displayed.prompt.text : ''
  const hasCountdown =
    displayed?.countdownSeconds != null && displayed.countdownSeconds > 0
  useFittedMessage(
    message,
    `${displayed?.key}|${text}|${hasCountdown}|${size}`,
  )
  return (
    <div
      className={`training-coaching-overlay training-coaching-overlay--${size}${visible ? ' is-visible' : ''}`}
      aria-hidden={!prompt || !visible}
    >
      <div
        className="training-message-area"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {displayed && (
          <div className="training-coaching" key={displayed.key} ref={message}>
            {displayed.visible && <span>{displayed.prompt.text}</span>}
            {displayed.countdownSeconds !== null &&
              displayed.countdownSeconds > 0 && (
                <strong>{Math.ceil(displayed.countdownSeconds)}</strong>
              )}
          </div>
        )}
      </div>
    </div>
  )
}
