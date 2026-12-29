import { describe, expect, it } from 'vitest'
import { resolveTheme, themeFamilies, themeFamilyIds } from './themes'
import type { ThemeTokens } from './themes'

describe('theme resolution', () => {
  it.each(themeFamilyIds)('resolves both variants of %s', (family) => {
    for (const mode of ['light', 'dark'] as const) {
      const theme = resolveTheme(
        { family, appearance: mode },
        mode === 'dark' ? 'light' : 'dark',
      )
      expect(theme.family).toBe(family)
      expect(theme.mode).toBe(mode)
      expect(theme.tokens).toBe(themeFamilies[family].variants[mode])
    }
  })

  it.each([
    undefined,
    null,
    [],
    'alpine',
    { family: 'constructor' },
    { family: '__proto__' },
  ])('safely falls back for unsupported selection %j', (selection) => {
    expect(resolveTheme(selection, 'light')).toMatchObject({
      family: 'coregrind',
      appearance: 'dark',
      mode: 'dark',
    })
  })

  it('keeps a valid family while falling back to dark appearance', () => {
    expect(
      resolveTheme({ family: 'alpine', appearance: 'sepia' }, 'light'),
    ).toMatchObject({ family: 'alpine', appearance: 'dark', mode: 'dark' })
  })

  it('resolves system appearance without changing the family', () => {
    expect(
      resolveTheme({ family: 'industrial', appearance: 'system' }, 'light')
        .mode,
    ).toBe('light')
    expect(
      resolveTheme({ family: 'industrial', appearance: 'system' }, 'dark').mode,
    ).toBe('dark')
  })
})

function channels(hex: string) {
  return hex
    .slice(1)
    .match(/../g)!
    .map((part) => parseInt(part, 16) / 255)
}

function contrast(foreground: string, background: string) {
  const luminance = (hex: string) =>
    channels(hex)
      .map((channel) =>
        channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4,
      )
      .reduce(
        (sum, channel, index) =>
          sum + channel * [0.2126, 0.7152, 0.0722][index],
        0,
      )
  const a = luminance(foreground)
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function tint(primary: string, background: string) {
  return (
    '#' +
    channels(primary)
      .map((value, i) =>
        Math.round((value * 0.04 + channels(background)[i] * 0.96) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}

describe('built-in shell contrast', () => {
  for (const family of themeFamilyIds) {
    it.each(['light', 'dark'] as const)(
      `${family} %s keeps text and focus readable`,
      (mode) => {
        const tokens = themeFamilies[family].variants[mode]
        const surfaces: (keyof ThemeTokens)[] = [
          'surface-background',
          'surface-panel',
          'surface-sidebar',
          'surface-raised',
          'surface-muted',
        ]
        for (const surface of surfaces) {
          for (const text of [
            'text-primary',
            'text-secondary',
            'text-muted',
          ] as const) {
            expect(
              contrast(tokens[text], tokens[surface]),
              `${text} on ${surface}`,
            ).toBeGreaterThanOrEqual(4.5)
          }
          expect(
            contrast(tokens['focus-ring'], tokens[surface]),
            `focus on ${surface}`,
          ).toBeGreaterThanOrEqual(3)
        }
        for (const surface of ['surface-panel', 'surface-sidebar'] as const) {
          expect(
            contrast(
              tokens['color-primary'],
              tint(tokens['color-primary'], tokens[surface]),
            ),
            `accent on ${surface}`,
          ).toBeGreaterThanOrEqual(4.5)
        }
        expect(
          contrast(tokens['color-on-primary'], tokens['color-primary']),
        ).toBeGreaterThanOrEqual(4.5)
        for (const surface of surfaces)
          expect(
            contrast(tokens['status-error'], tokens[surface]),
            `danger button on ${surface}`,
          ).toBeGreaterThanOrEqual(4.5)
        expect(
          contrast(tokens['status-on-error'], tokens['status-error']),
          'danger confirm label',
        ).toBeGreaterThanOrEqual(4.5)
      },
    )
  }
})
