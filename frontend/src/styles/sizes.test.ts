import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const source = fileURLToPath(new URL('../', import.meta.url))
// The print page keeps its own sizes in points.
const stylesheets = (readdirSync(source, { recursive: true }) as string[]).filter(
  (path) => path.endsWith('.css') && !path.endsWith('planPrint.css') && !path.endsWith('tokens.css'),
)
const declarations = (path: string, property: string) =>
  [...readFileSync(join(source, path), 'utf8').matchAll(new RegExp(`(?<=[{;\\s])${property}: ([^;}]+)`, 'g'))].map(
    (match) => match[1],
  )

test('finds the stylesheets', () => {
  expect(stylesheets.length).toBeGreaterThan(20)
})

test.each(stylesheets)('%s uses the size tokens', (path) => {
  // Fluid sizes are only for large numbers and training messages, which have no agreed value.
  expect(declarations(path, 'font-size').filter((value) => /^[\d.]+(px|rem|pt)$/.test(value))).toEqual([])
  // Smaller corners are hairline details, such as chart bars.
  expect(
    declarations(path, 'border-radius').filter((value) =>
      [...value.matchAll(/([\d.]+)(px|rem)/g)].some(([, size, unit]) => Number(size) * (unit === 'rem' ? 16 : 1) >= 4),
    ),
  ).toEqual([])
})
