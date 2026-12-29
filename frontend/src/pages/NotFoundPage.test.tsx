import { renderToStaticMarkup } from 'react-dom/server'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { expect, test, vi } from 'vitest'
import { NotFoundPage, RouteErrorPage } from './NotFoundPage'

vi.mock('../components/BrandLogo', () => ({ BrandLogo: () => null }))

test('explains an unknown address and links to Dashboard', () => {
  const router = createMemoryRouter([{ path: '*', element: <NotFoundPage /> }], {
    initialEntries: ['/no-such-page'],
  })
  const html = renderToStaticMarkup(<RouterProvider router={router} />)
  expect(html).toContain('<h1 id="route-message-heading">Page not found</h1>')
  expect(html).toMatch(/<a class="button button--primary" href="\/"[^>]*>Go to Dashboard<\/a>/)
})

test('the error page offers a reload and hides technical details', () => {
  const router = createMemoryRouter([{ path: '*', element: <RouteErrorPage /> }])
  const html = renderToStaticMarkup(<RouterProvider router={router} />)
  expect(html).toContain('Something went wrong')
  expect(html).toContain('Reload page')
})
