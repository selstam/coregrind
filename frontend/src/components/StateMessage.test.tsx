import { isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, test, vi } from 'vitest'
import { Button } from './Button'
import { StateMessage } from './StateMessage'

const render = (message: ReactNode) =>
  renderToStaticMarkup(<MemoryRouter>{message}</MemoryRouter>)

test('says what is loading', () => {
  const markup = render(<StateMessage kind="loading" message="Loading rides…" />)

  expect(markup).toContain('role="status"')
  expect(markup).toContain('Loading rides…')
  expect(markup).not.toContain('<button')
})

test('always offers to try again after an error', () => {
  const markup = render(
    <StateMessage kind="error" error={new Error('No connection.')} onRetry={() => {}} />,
  )

  expect(markup).toContain('role="alert"')
  expect(markup).toContain('No connection.')
  expect(markup).toContain('>Try again</button>')
  expect(markup).not.toContain('Sign in')
})

test('calls the retry of the page', () => {
  const onRetry = vi.fn()
  const find = (node: ReactNode): (() => void) | undefined => {
    if (Array.isArray(node)) return node.map(find).find(Boolean)
    if (!isValidElement<{ onClick?: () => void; children?: ReactNode }>(node))
      return undefined
    return node.props.onClick ?? find(node.props.children)
  }
  find(StateMessage({ kind: 'error', error: 'No connection.', onRetry }))?.()

  expect(onRetry).toHaveBeenCalledOnce()
})

test('also offers to sign in when the session has ended', () => {
  const error = Object.assign(new Error('Sign in again.'), { status: 401 })
  const markup = render(
    <StateMessage kind="error" error={error} onRetry={() => {}} />,
  )

  expect(markup).toContain('Try again')
  expect(markup).toMatch(/href="\/login"[^>]*>Sign in/)
})

test('gives an empty state a title, a sentence and its action', () => {
  const markup = render(
    <StateMessage
      kind="empty"
      title="No rides yet"
      message="Finished rides appear here."
      action={<Button variant="primary">Choose a workout</Button>}
    />,
  )

  expect(markup).toMatch(/<h2[^>]*>No rides yet<\/h2>/)
  expect(markup).toContain('Finished rides appear here.')
  expect(markup).toContain('>Choose a workout</button>')
})
