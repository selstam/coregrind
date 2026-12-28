export const themeFamilyIds = ['coregrind', 'alpine', 'industrial'] as const
export type ThemeFamilyId = (typeof themeFamilyIds)[number]
export type ThemeMode = 'light' | 'dark'
export type ThemeAppearance = ThemeMode | 'system'

export interface ThemeSelection {
  family: ThemeFamilyId
  appearance: ThemeAppearance
}

export const defaultThemeSelection = {
  family: 'coregrind',
  appearance: 'dark',
} as const satisfies ThemeSelection

type Color = `#${string}`

// Internal built-in resources, not the public JSON import contract.
export interface ThemeTokens {
  'color-primary': Color
  'color-on-primary': Color
  'color-secondary': Color
  'surface-background': Color
  'surface-panel': Color
  'surface-sidebar': Color
  'surface-raised': Color
  'surface-muted': Color
  border: Color
  'border-strong': Color
  'text-primary': Color
  'text-secondary': Color
  'text-muted': Color
  'focus-ring': Color
  'status-success': Color
  'status-warning': Color
  'status-error': Color
  'status-information': Color
  'status-idle': Color
  'status-erg-active': Color
  overlay: Color
  shadow: Color
  'telemetry-power': Color
  'telemetry-activity-power': Color
  'telemetry-target-power': Color
  'telemetry-heart-rate': Color
  'telemetry-cadence': Color
  'telemetry-speed': Color
  'telemetry-muscle-oxygen': Color
  'telemetry-core-temperature': Color
  'telemetry-elevation': Color
  'zone-1': Color
  'zone-2': Color
  'zone-3': Color
  'zone-4': Color
  'zone-5': Color
  'zone-6': Color
  'zone-7': Color
}

type Palette = Pick<
  ThemeTokens,
  | 'color-primary'
  | 'color-on-primary'
  | 'color-secondary'
  | 'surface-background'
  | 'surface-panel'
  | 'surface-sidebar'
  | 'surface-raised'
  | 'surface-muted'
  | 'border'
  | 'border-strong'
  | 'text-primary'
  | 'text-secondary'
  | 'text-muted'
>

function variant(mode: ThemeMode, palette: Palette): Readonly<ThemeTokens> {
  const dark = mode === 'dark'
  return Object.freeze({
    ...palette,
    'focus-ring': palette['color-primary'],
    'status-success': dark ? '#4ADE80' : '#166534',
    'status-warning': dark ? '#FBBF24' : '#92400E',
    'status-error': dark ? '#FCA5A5' : '#B91C1C',
    'status-information': palette['color-secondary'],
    'status-idle': palette['text-muted'],
    'status-erg-active': dark ? '#FDE047' : '#805500',
    overlay: dark ? '#00000099' : '#10182066',
    shadow: '#00000033',
    'telemetry-power': dark ? '#EAB308' : '#854D0E',
    'telemetry-activity-power': dark ? '#C3F451' : '#526D0A',
    'telemetry-target-power': dark ? '#94A3B8' : '#475569',
    'telemetry-heart-rate': dark ? '#F87171' : '#B91C1C',
    'telemetry-cadence': dark ? '#38BDF8' : '#0369A1',
    'telemetry-speed': dark ? '#2DD4BF' : '#0F766E',
    'telemetry-muscle-oxygen': dark ? '#C4B5FD' : '#6D28D9',
    'telemetry-core-temperature': dark ? '#FB923C' : '#C2410C',
    'telemetry-elevation': dark ? '#94A3B8' : '#475569',
    'zone-1': dark ? '#94A3B8' : '#475569',
    'zone-2': dark ? '#60A5FA' : '#1D4ED8',
    'zone-3': dark ? '#4ADE80' : '#15803D',
    'zone-4': dark ? '#FACC15' : '#854D0E',
    'zone-5': dark ? '#FB923C' : '#C2410C',
    'zone-6': dark ? '#F87171' : '#B91C1C',
    'zone-7': dark ? '#C084FC' : '#7E22CE',
  })
}

export const themeFamilies = {
  coregrind: {
    name: 'CoreGrind',
    description: 'Electric lime. Focused and energetic.',
    variants: {
      dark: variant('dark', {
        'color-primary': '#D5FA39',
        'color-on-primary': '#151719',
        'color-secondary': '#38BDF8',
        'surface-background': '#151719',
        'surface-panel': '#202427',
        'surface-sidebar': '#191C1E',
        'surface-raised': '#292F32',
        'surface-muted': '#1C2022',
        border: '#3B454C',
        'border-strong': '#87949E',
        'text-primary': '#F1F3F4',
        'text-secondary': '#B3BDC5',
        'text-muted': '#9DA8B1',
      }),
      light: variant('light', {
        'color-primary': '#526D0A',
        'color-on-primary': '#FFFFFF',
        'color-secondary': '#0369A1',
        'surface-background': '#F3F5F6',
        'surface-panel': '#FFFFFF',
        'surface-sidebar': '#FFFFFF',
        'surface-raised': '#E8ECEF',
        'surface-muted': '#EDF1F3',
        border: '#B6C0C6',
        'border-strong': '#65747F',
        'text-primary': '#202427',
        'text-secondary': '#46525B',
        'text-muted': '#53616B',
      }),
    },
  },
  alpine: {
    name: 'Alpine',
    description: 'Cool teal. Clear and composed.',
    variants: {
      dark: variant('dark', {
        'color-primary': '#2DD4BF',
        'color-on-primary': '#121C20',
        'color-secondary': '#60A5FA',
        'surface-background': '#121C20',
        'surface-panel': '#233137',
        'surface-sidebar': '#18262C',
        'surface-raised': '#2B3C43',
        'surface-muted': '#1B2A30',
        border: '#49616B',
        'border-strong': '#9BB2BD',
        'text-primary': '#F1F5F9',
        'text-secondary': '#BFCED6',
        'text-muted': '#ACBCC5',
      }),
      light: variant('light', {
        'color-primary': '#0F766E',
        'color-on-primary': '#FFFFFF',
        'color-secondary': '#2563EB',
        'surface-background': '#EDF5F4',
        'surface-panel': '#FFFFFF',
        'surface-sidebar': '#F5FBFA',
        'surface-raised': '#E0EEEB',
        'surface-muted': '#E7F2EF',
        border: '#A5BDB8',
        'border-strong': '#496D66',
        'text-primary': '#172D32',
        'text-secondary': '#3B5960',
        'text-muted': '#46646A',
      }),
    },
  },
  industrial: {
    name: 'Industrial',
    description: 'Warm orange. Direct and purposeful.',
    variants: {
      dark: variant('dark', {
        'color-primary': '#F97316',
        'color-on-primary': '#191919',
        'color-secondary': '#FACC15',
        'surface-background': '#191919',
        'surface-panel': '#2A2A2A',
        'surface-sidebar': '#202020',
        'surface-raised': '#353535',
        'surface-muted': '#242424',
        border: '#515151',
        'border-strong': '#A3A3A3',
        'text-primary': '#FAFAFA',
        'text-secondary': '#C7C7C7',
        'text-muted': '#B7B7B7',
      }),
      light: variant('light', {
        'color-primary': '#C2410C',
        'color-on-primary': '#FFFFFF',
        'color-secondary': '#A16207',
        'surface-background': '#F5F2EE',
        'surface-panel': '#FFFFFF',
        'surface-sidebar': '#FAF7F3',
        'surface-raised': '#E9E3DC',
        'surface-muted': '#F0EBE6',
        border: '#C2B5A8',
        'border-strong': '#7D6B5B',
        'text-primary': '#292524',
        'text-secondary': '#574B41',
        'text-muted': '#66584C',
      }),
    },
  },
} as const

export interface ResolvedTheme extends ThemeSelection {
  mode: ThemeMode
  tokens: Readonly<ThemeTokens>
}

export function resolveTheme(
  selection: unknown,
  systemMode: ThemeMode = 'dark',
): ResolvedTheme {
  const input =
    selection && typeof selection === 'object' && !Array.isArray(selection)
      ? (selection as Record<string, unknown>)
      : {}
  const family =
    themeFamilyIds.find((id) => id === input.family) ??
    defaultThemeSelection.family
  const appearance =
    input.appearance === 'light' ||
    input.appearance === 'dark' ||
    input.appearance === 'system'
      ? input.appearance
      : defaultThemeSelection.appearance
  const mode = appearance === 'system' ? systemMode : appearance

  return {
    family,
    appearance,
    mode,
    tokens: themeFamilies[family].variants[mode],
  }
}
