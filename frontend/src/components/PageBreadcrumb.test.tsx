import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, test } from 'vitest'
import { PageBreadcrumb } from './PageBreadcrumb'

test('links to home and the parent section from a nested page', () => {
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <PageBreadcrumb
        current="Personal profile"
        parent={{ label: 'Settings', to: '/settings', compactLabel: 'All settings' }}
      />
    </MemoryRouter>,
  )

  expect(markup).toContain('aria-label="Breadcrumb"')
  expect(markup).toMatch(/href="\/"[^>]*>CoreGrind<\/a>/)
  expect(markup).toContain('href="/settings"')
  expect(markup).toContain('All settings')
  expect(markup).toContain('aria-current="page">Personal profile')
})

test('marks CoreGrind as current on Dashboard', () => {
  const markup = renderToStaticMarkup(
    <MemoryRouter>
      <PageBreadcrumb current="CoreGrind" home />
    </MemoryRouter>,
  )

  expect(markup).toContain('aria-current="page">CoreGrind')
  expect(markup).not.toContain('href=')
})
