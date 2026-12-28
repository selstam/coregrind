/** Theme colors for charts, read from the active theme's semantic tokens. */
export interface ChartTheme {
  text: string
  secondary: string
  muted: string
  border: string
  borderStrong: string
  surface: string
  primary: string
  power: string
  heartRate: string
  activityPower: string
  targetPower: string
  cadence: string
  zone1: string
  zone2: string
  zone3: string
  zone4: string
  zone5: string
  zone6: string
  zone7: string
  fontFamily: string
}

const tokens: Record<Exclude<keyof ChartTheme, 'fontFamily'>, string> = {
  text: '--cg-text-primary',
  secondary: '--cg-text-secondary',
  muted: '--cg-text-muted',
  border: '--cg-border',
  borderStrong: '--cg-border-strong',
  surface: '--cg-surface-raised',
  primary: '--cg-color-primary',
  power: '--cg-telemetry-power',
  heartRate: '--cg-telemetry-heart-rate',
  activityPower: '--cg-telemetry-activity-power',
  targetPower: '--cg-telemetry-target-power',
  cadence: '--cg-telemetry-cadence',
  zone1: '--cg-zone-1',
  zone2: '--cg-zone-2',
  zone3: '--cg-zone-3',
  zone4: '--cg-zone-4',
  zone5: '--cg-zone-5',
  zone6: '--cg-zone-6',
  zone7: '--cg-zone-7',
}

/** Reads the tokens through a lookup, so tests can supply fixed values. */
export function chartTheme(
  read: (token: string) => string,
  fontFamily = 'inherit',
): ChartTheme {
  const theme = { fontFamily } as ChartTheme
  for (const [key, token] of Object.entries(tokens))
    theme[key as keyof typeof tokens] = read(token).trim()
  return theme
}

export function readChartTheme(element: Element): ChartTheme {
  const style = getComputedStyle(element)
  return chartTheme((token) => style.getPropertyValue(token), style.fontFamily)
}
