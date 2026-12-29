import { Pencil } from 'lucide-react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { ActionMenu, type ActionMenuItem } from './ActionMenu'

const render = (items: (ActionMenuItem | false)[]) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <ActionMenu label="Actions for Endurance" items={items} />
    </MemoryRouter>,
  )
const onSelect = () => {}

describe('ActionMenu', () => {
  it('names the button and the closed menu', () => {
    const html = render([{ label: 'Edit', onSelect }])
    expect(html).toMatch(
      /<button[^>]*aria-label="Actions for Endurance"[^>]*aria-haspopup="menu" aria-expanded="false"/,
    )
    expect(html).toMatch(
      /role="menu" aria-label="Actions for Endurance"[^>]*hidden=""/,
    )
  })

  it('puts destructive items last, after one divider', () => {
    const html = render([
      { label: 'Delete', danger: true, onSelect },
      false,
      { label: 'Edit', icon: Pencil, onSelect },
      { label: 'Move', onSelect },
    ])
    expect(
      [...html.matchAll(/<hr|>(Edit|Move|Delete)</g)].map((m) => m[1] ?? '—'),
    ).toEqual(['Edit', 'Move', '—', 'Delete'])
    expect(html).toMatch(/action-menu__item--danger"[^>]*>Delete</)
  })

  it('has no divider when every item is destructive or none is', () => {
    expect(render([{ label: 'Unfriend', danger: true, onSelect }])).not.toContain('<hr')
    expect(render([{ label: 'Edit', onSelect }])).not.toContain('<hr')
  })

  it('renders pages and downloads as links and announces a note', () => {
    const html = render([
      { label: 'Edit workout', to: '/library/1/edit' },
      { label: 'Download FIT', href: '/fit' },
      { label: 'Copy link', note: 'Published', onSelect },
    ])
    expect(html).toMatch(/<a role="menuitem"[^>]*href="\/library\/1\/edit"/)
    expect(html).toMatch(/<a role="menuitem"[^>]*href="\/fit" download/)
    expect(html).toContain('role="group" aria-label="Published"')
  })
})
