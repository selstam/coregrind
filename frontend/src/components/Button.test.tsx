import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import { Button, ButtonLink } from './Button'

it('does not submit a form unless asked to', () => {
  expect(renderToStaticMarkup(<Button variant="secondary">Copy</Button>)).toBe(
    '<button type="button" class="button button--secondary">Copy</button>',
  )
  expect(
    renderToStaticMarkup(<Button variant="primary" size="large" type="submit" />),
  ).toBe('<button type="submit" class="button button--primary button--large"></button>')
})

it('fills only the confirming danger button', () => {
  expect(renderToStaticMarkup(<Button variant="danger" />)).not.toContain('confirm')
  expect(renderToStaticMarkup(<Button variant="danger" confirm />)).toContain(
    'button--danger button--confirm',
  )
})

it('links to pages in the app and to files', () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <ButtonLink variant="primary" to="/plans">Plans</ButtonLink>
      <ButtonLink variant="secondary" href="/ride.fit" download className="extra">FIT</ButtonLink>
    </MemoryRouter>,
  )
  expect(html).toMatch(/<a class="button button--primary" href="\/plans"[^>]*>Plans<\/a>/)
  expect(html).toContain('<a class="button button--secondary extra" href="/ride.fit" download="">FIT</a>')
})
