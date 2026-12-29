import { useRef, type ReactNode } from 'react'
import { useFittedMessage } from './fitMessage'

/** A Ready, countdown or Paused message, kept inside the training stage. */
export function StageMessage({
  countdown = false,
  live,
  content,
  children,
}: {
  countdown?: boolean
  live?: 'polite' | 'assertive'
  /** Changes whenever the text does, so that it is fitted again. */
  content: string
  children: ReactNode
}) {
  const message = useRef<HTMLDivElement>(null)
  useFittedMessage(message, content)
  return (
    <div
      className={`training-message-area training-state-overlay${countdown ? ' training-state-overlay--countdown' : ''}`}
      role={live && 'status'}
      aria-live={live}
    >
      <div
        ref={message}
        className={countdown ? 'training-countdown' : 'training-coaching'}
      >
        {children}
      </div>
    </div>
  )
}
