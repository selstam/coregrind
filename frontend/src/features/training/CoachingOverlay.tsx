import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import type { WorkoutSession } from '@coregrind/workout-core'
import {
  defaultWorkoutMessageSize,
  type WorkoutMessageSize,
} from './workoutMessageSize'

const minimumFitPercent = 40
const fitStepPercent = 5

/**
 * Shrink the message below its chosen size only when wrapping alone cannot
 * keep it inside the overlay's height limit.
 */
function fitMessage(overlay: HTMLElement, message: HTMLElement) {
  let fitPercent = 100
  message.style.setProperty('--cg-coaching-fit', '100%')
  while (
    message.offsetHeight > overlay.clientHeight + 1 &&
    fitPercent > minimumFitPercent
  ) {
    fitPercent -= fitStepPercent
    message.style.setProperty('--cg-coaching-fit', `${fitPercent}%`)
  }
}

function positionMessage(
  overlay: HTMLElement,
  dock: HTMLElement,
  pause: HTMLElement,
) {
  const frame = dock.getBoundingClientRect()
  const button = pause.getBoundingClientRect()
  const borderBottom = Number.parseFloat(
    getComputedStyle(dock).borderBottomWidth,
  )
  const gap = frame.bottom - button.bottom
  const messageBottom = button.top - gap
  const inset = frame.bottom - borderBottom - messageBottom
  const height = Math.max(0, messageBottom + window.scrollY)
  if (
    overlay.style.bottom === `${inset}px` &&
    overlay.style.getPropertyValue('--cg-coaching-space') === `${height}px`
  )
    return false

  overlay.style.bottom = `${inset}px`
  overlay.style.setProperty('--cg-coaching-space', `${height}px`)
  return true
}

/** Retain the last message while its overlay fades out, without affecting layout. */
export function CoachingOverlay({
  dock,
  pauseButton,
  prompt,
  size = defaultWorkoutMessageSize,
}: {
  dock: RefObject<HTMLElement | null>
  pauseButton: RefObject<HTMLButtonElement | null>
  prompt: WorkoutSession['activePrompt']
  size?: WorkoutMessageSize
}) {
  const [displayed, setDisplayed] = useState(prompt)
  const [visible, setVisible] = useState(Boolean(prompt))
  const overlay = useRef<HTMLDivElement>(null)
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
  useLayoutEffect(() => {
    if (
      overlay.current &&
      message.current &&
      dock.current &&
      pauseButton.current &&
      positionMessage(overlay.current, dock.current, pauseButton.current)
    ) {
      fitMessage(overlay.current, message.current)
    }
  })
  useLayoutEffect(() => {
    const frame = dock.current
    const button = pauseButton.current
    const cue = message.current
    if (!frame || !button || !cue) return

    const fit = () => {
      if (overlay.current && message.current) {
        positionMessage(overlay.current, frame, button)
        fitMessage(overlay.current, message.current)
      }
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(frame)
    if (button.parentElement) observer.observe(button.parentElement)
    observer.observe(button)
    observer.observe(cue)
    window.addEventListener('resize', fit)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [dock, pauseButton, text, hasCountdown, size, displayed?.key])
  return (
    <div
      ref={overlay}
      className={`training-coaching-overlay training-coaching-overlay--${size}${visible ? ' is-visible' : ''}`}
      aria-hidden={!prompt || !visible}
    >
      <div role="status" aria-live="polite" aria-atomic="true">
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
