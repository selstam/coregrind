import { describe, expect, it } from 'vitest'
import { resolveLogo } from './logos'
import { resolveTheme, themeFamilyIds } from '../theme/themes'

describe('supplied logo selection', () => {
  for (const variant of ['full', 'plain'] as const) {
    const suffix = variant === 'plain' ? '-plain' : ''
    it.each(themeFamilyIds)(
      `uses light artwork for the light %s theme (${variant})`,
      (family) => {
        expect(resolveLogo(family, 'light', variant)).toEqual({
          src: expect.stringContaining(`coregrind-logo-light${suffix}.png`),
          width: 546,
          height: 150,
        })
      },
    )
    it.each([
      { family: 'coregrind', name: 'dark', width: 1276, height: 353 },
      { family: 'alpine', name: 'alpine', width: 546, height: 150 },
      { family: 'industrial', name: 'industrial', width: 543, height: 150 },
    ] as const)(
      `uses matching dark $family artwork (${variant})`,
      ({ family, name, width, height }) => {
        expect(resolveLogo(family, 'dark', variant)).toEqual({
          src: expect.stringContaining(`coregrind-logo-${name}${suffix}.png`),
          width,
          height,
        })
      },
    )
  }

  it.each(themeFamilyIds)(
    'uses the supplied compact symbols in both modes for %s',
    (family) => {
      expect(resolveLogo(family, 'dark', 'symbol')).toEqual({
        src: expect.stringContaining('coregrind-symbol-dark.png'),
        width: 348,
        height: 353,
      })
      expect(resolveLogo(family, 'light', 'symbol')).toEqual({
        src: expect.stringContaining('coregrind-symbol-light.png'),
        width: 146,
        height: 150,
      })
    },
  )

  it.each(['light', 'dark'] as const)(
    'uses resolved %s appearance when following the system',
    (systemMode) => {
      const theme = resolveTheme(
        { family: 'alpine', appearance: 'system' },
        systemMode,
      )
      expect(resolveLogo(theme.family, theme.mode, 'full').src).toContain(
        `coregrind-logo-${systemMode === 'light' ? 'light' : 'alpine'}.png`,
      )
    },
  )
})
