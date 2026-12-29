import { Calendar } from 'lucide-react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Icon } from './Icon'

describe('Icon', () => {
  it('draws on the shared grid with the agreed stroke and the text color', () => {
    const html = renderToStaticMarkup(<Icon icon={Calendar} />)
    expect(html).toContain('viewBox="0 0 24 24"')
    expect(html).toContain('stroke-width="1.75"')
    expect(html).toContain('stroke="currentColor"')
    expect(html).toContain('aria-hidden="true"')
  })

  it.each([
    ['small', 16],
    ['standard', 20],
    ['training', 24],
  ] as const)('draws the %s size at %i px', (size, pixels) => {
    const html = renderToStaticMarkup(<Icon icon={Calendar} size={size} />)
    expect(html).toContain(`width="${pixels}" height="${pixels}"`)
  })
})
