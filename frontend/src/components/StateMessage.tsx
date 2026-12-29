import type { ReactNode } from 'react'
import { Button, ButtonLink } from './Button'
import './stateMessage.css'

type State =
  | {
      kind: 'loading'
      /** What is loading, such as "Loading rides…". */
      message: string
    }
  | {
      kind: 'error'
      /** The failed request, or text to show instead of its message. */
      error: Error | string
      /** What is still available, when the page shows part of its content. */
      note?: string
      onRetry: () => void
    }
  | {
      kind: 'empty'
      title: string
      /** One sentence. */
      message: ReactNode
      /** A button, when there is something to do about it. */
      action?: ReactNode
      /** Use 3 below a section heading. */
      headingLevel?: 2 | 3
    }

/** Shown in place of content that is loading, failed to load or does not exist yet. The page header stays above it. */
export function StateMessage({
  inset = false,
  ...state
}: State & {
  /** Inside a card or dialog, which already has a border and padding. */
  inset?: boolean
}) {
  const className = `state-message${inset ? ' state-message--inset' : ''}`
  if (state.kind === 'loading')
    return (
      <div className={className} role="status">
        <p>{state.message}</p>
      </div>
    )
  if (state.kind === 'error') {
    const { error } = state
    const signedOut =
      typeof error !== 'string' && 'status' in error && error.status === 401
    return (
      <div className={`${className} state-message--error`} role="alert">
        <p>{typeof error === 'string' ? error : error.message}</p>
        {state.note && <p className="state-message__note">{state.note}</p>}
        <div className="state-message__actions">
          <Button type="button" variant="secondary" onClick={state.onRetry}>
            Try again
          </Button>
          {signedOut && (
            <ButtonLink variant="secondary" to="/login">
              Sign in
            </ButtonLink>
          )}
        </div>
      </div>
    )
  }
  const Heading = `h${state.headingLevel ?? 2}` as 'h2' | 'h3'
  return (
    <div className={className} role="status">
      <Heading className="state-message__title">{state.title}</Heading>
      <p>{state.message}</p>
      {state.action && (
        <div className="state-message__actions">{state.action}</div>
      )}
    </div>
  )
}
