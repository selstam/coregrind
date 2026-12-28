import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { LivePowerChart } from './LivePowerChart'

it('overlays sampled power and the workout position on the dock’s target blocks', () => {
  const chart = renderToStaticMarkup(
    <LivePowerChart
      segments={[
        { endSeconds: 30, startWatts: 120, endWatts: 120, zone: 2 },
        { endSeconds: 60, startWatts: 150, endWatts: 220, zone: 4 },
        { endSeconds: 90, startWatts: null, endWatts: null },
      ]}
      trace={[
        { sequence: 1, elapsedSeconds: 0, powerWatts: 100, breakBefore: false },
        {
          sequence: 2,
          elapsedSeconds: 15,
          powerWatts: 120,
          breakBefore: false,
        },
        {
          sequence: 3,
          elapsedSeconds: 30,
          powerWatts: null,
          breakBefore: false,
        },
        { sequence: 4, elapsedSeconds: 45, powerWatts: 160, breakBefore: true },
      ]}
      elapsedSeconds={45}
    />,
  )
  expect(chart.match(/role="img"/g)).toHaveLength(1)
  expect(chart).toContain('>Target power</span>')
  expect(chart).toContain('fill="var(--cg-zone-2)"')
  expect(chart).toContain('fill="var(--cg-zone-4)"')
  expect(chart).toContain('fill="var(--cg-text-muted)"')
  expect(chart).toMatch(
    /class="social-chart__power"[^>]*><path d="M0 [^"]+ L166\.[^"]+ M500 [^"]+"/,
  )
  expect(chart).toContain(
    'x1="500" x2="500" y1="22" y2="130" stroke="var(--cg-text-primary)"',
  )
})

it('shows target blocks when power readings are unavailable and falls back to the standard target color', () => {
  const chart = renderToStaticMarkup(
    <LivePowerChart
      segments={[{ endSeconds: 60, startWatts: 150, endWatts: 150 }]}
      trace={[]}
      elapsedSeconds={10}
    />,
  )
  expect(chart).toContain('fill="var(--cg-telemetry-target-power)"')
  expect(chart).not.toContain('social-chart__power')
})

it('keeps free rides on the same power chart without showing workout targets', () => {
  const chart = renderToStaticMarkup(
    <LivePowerChart
      segments={null}
      trace={[
        {
          sequence: 1,
          elapsedSeconds: 10,
          powerWatts: 120,
          breakBefore: false,
        },
      ]}
      elapsedSeconds={10}
    />,
  )
  expect(chart).toContain('Live power over elapsed time')
  expect(chart).not.toContain('Target power')
})
