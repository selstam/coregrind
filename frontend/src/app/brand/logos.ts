import dark from '../../assets/brand/coregrind-logo-dark.png'
import darkPlain from '../../assets/brand/coregrind-logo-dark-plain.png'
import light from '../../assets/brand/coregrind-logo-light.png'
import lightPlain from '../../assets/brand/coregrind-logo-light-plain.png'
import alpine from '../../assets/brand/coregrind-logo-alpine.png'
import alpinePlain from '../../assets/brand/coregrind-logo-alpine-plain.png'
import industrial from '../../assets/brand/coregrind-logo-industrial.png'
import industrialPlain from '../../assets/brand/coregrind-logo-industrial-plain.png'
import symbolDark from '../../assets/brand/coregrind-symbol-dark.png'
import symbolLight from '../../assets/brand/coregrind-symbol-light.png'
import type { ThemeFamilyId, ThemeMode } from '../theme/themes'

export type LogoVariant = 'full' | 'plain' | 'symbol'

const artwork = {
  light: { full: light, plain: lightPlain, width: 546, height: 150 },
  coregrind: { full: dark, plain: darkPlain, width: 1276, height: 353 },
  alpine: { full: alpine, plain: alpinePlain, width: 546, height: 150 },
  industrial: {
    full: industrial,
    plain: industrialPlain,
    width: 543,
    height: 150,
  },
} as const

// The supplied Alpine/Industrial lockups have white lettering for dark surfaces.
// All light themes use the supplied light artwork; never recolor raster logos.
export function resolveLogo(
  family: ThemeFamilyId,
  mode: ThemeMode,
  variant: LogoVariant,
) {
  if (variant === 'symbol')
    return mode === 'dark'
      ? { src: symbolDark, width: 348, height: 353 }
      : { src: symbolLight, width: 146, height: 150 }
  const asset = mode === 'light' ? artwork.light : artwork[family]
  return { src: asset[variant], width: asset.width, height: asset.height }
}
