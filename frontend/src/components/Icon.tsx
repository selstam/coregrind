import type { LucideIcon } from 'lucide-react'

const sizes = {
  /** Beside small text and in status chips. */
  small: 16,
  /** Navigation and buttons. */
  standard: 20,
  /** The training screen. */
  training: 24,
  /** Decorative tiles and empty states, not controls. */
  tile: 32,
}

/**
 * Draws an interface icon: `<Icon icon={Calendar} />`, with the icon imported by name from `lucide-react`.
 * Icons are always hidden from screen readers, so an icon-only control needs its own `aria-label`.
 */
export function Icon({
  icon: Glyph,
  size = 'standard',
  className,
}: {
  icon: LucideIcon
  size?: keyof typeof sizes
  className?: string
}) {
  return (
    <Glyph
      size={sizes[size]}
      strokeWidth={1.75}
      className={className ? `icon ${className}` : 'icon'}
      aria-hidden="true"
      focusable="false"
    />
  )
}
