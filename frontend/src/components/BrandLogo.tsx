import { resolveLogo, type LogoVariant } from '../app/brand/logos'
import { useTheme } from '../hooks/useTheme'

export function BrandLogo({
  variant = 'plain',
  decorative = false,
}: {
  variant?: LogoVariant
  decorative?: boolean
}) {
  const theme = useTheme()
  const asset = resolveLogo(theme.family, theme.mode, variant)
  return (
    <img
      className={`brand-logo brand-logo--${variant}`}
      src={asset.src}
      width={asset.width}
      height={asset.height}
      alt={
        decorative
          ? ''
          : variant === 'full'
            ? 'CoreGrind — Earn every watt.'
            : 'CoreGrind'
      }
      aria-hidden={decorative || undefined}
      draggable={false}
    />
  )
}
