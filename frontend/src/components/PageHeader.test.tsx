import { createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, test } from 'vitest'
import { PageHeader } from './PageHeader'

const render = (header: React.ReactNode) =>
  renderToStaticMarkup(<MemoryRouter>{header}</MemoryRouter>)

test('shows breadcrumb, title, subtitle and actions in that order', () => {
  const markup = render(
    <PageHeader
      title="Winter base"
      parent={{ label: 'Plans', to: '/plans' }}
      subtitle="Eight weeks"
      actions={<button>Start plan</button>}
    />,
  )

  const order = ['Breadcrumb', '<h1', 'Eight weeks', 'Start plan'].map((part) =>
    markup.indexOf(part),
  )
  expect(order).not.toContain(-1)
  expect(order).toEqual([...order].sort((a, b) => a - b))
  expect(markup).toContain('href="/plans"')
  expect(markup).toContain('aria-current="page">Winter base')
})

test('leaves out the subtitle and actions a page does not have', () => {
  const markup = render(<PageHeader title="Devices" />)

  expect(markup).not.toContain('page-header__subtitle')
  expect(markup).not.toContain('page-header__actions')
  expect(markup).not.toContain('tabindex')
})

test('lets only a page that moves focus to its title make the title focusable', () => {
  const markup = render(<PageHeader title="Users" titleRef={createRef()} />)

  expect(markup).toMatch(/<h1[^>]*tabindex="-1"[^>]*>Users<\/h1>/)
})

test('replaces the breadcrumb with a status line when there is nothing to go back to', () => {
  const markup = render(
    <PageHeader title="Quick openers" overline="Workout completed" />,
  )

  expect(markup).toContain('Workout completed')
  expect(markup).not.toContain('Breadcrumb')
})
