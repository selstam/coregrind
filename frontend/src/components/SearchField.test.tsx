import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { SearchField } from './SearchField'

const render = (value: string, disabled = false) =>
  renderToStaticMarkup(
    <SearchField
      label="Search plans"
      value={value}
      disabled={disabled}
      onChange={() => {}}
    />,
  )

it('uses the label as its name and placeholder', () => {
  const html = render('')
  expect(html).toContain('type="search"')
  expect(html).toContain('aria-label="Search plans"')
  expect(html).toContain('placeholder="Search plans"')
})

it('offers to clear only when there is text to clear', () => {
  expect(render('')).not.toContain('Clear search')
  expect(render('tempo')).toContain('aria-label="Clear search"')
  expect(render('tempo', true)).not.toContain('Clear search')
})
