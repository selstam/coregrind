import { expect, test } from 'vitest'
import type { RiderType, RiderTypeSpoke } from '../../api/fitness'
import { chartTheme } from '../../components/charts/chartTheme'
import {
  riderProfileAxes,
  riderProfileOption,
  riderTypeSummary,
  spokeName,
} from './riderProfile'

const theme = chartTheme((token) => `var(${token})`)
const spoke = (
  durationSeconds: number,
  type: string,
  group: RiderTypeSpoke['group'],
  score: number | null,
): RiderTypeSpoke => ({
  durationSeconds,
  type,
  group,
  watts: score === null ? null : 300,
  score,
})

const profile: RiderType = {
  spokes: [
    spoke(10, 'powerSprinter', 'sprinter', 92),
    spoke(240, 'puncheur', 'attacker', 134),
    spoke(600, 'climber', 'allRounder', 88),
    spoke(10800, 'triathlete', 'endurance', null),
  ],
  type: spoke(240, 'puncheur', 'attacker', 134),
  balanced: false,
  strength: spoke(240, 'puncheur', 'attacker', 134),
  development: spoke(600, 'climber', 'allRounder', 88),
  approximate: false,
  reason: null,
}

test('names the type with its group and duration', () => {
  expect(riderTypeSummary(profile)).toMatchObject({
    group: 'Attacker',
    label: 'Puncheur',
  })
  expect(spokeName(profile.development!)).toBe('Climber (10 min)')
  expect(
    riderTypeSummary({ ...profile, type: null, balanced: true }),
  ).toMatchObject({
    group: 'All-rounder',
    label: 'Balanced',
  })
  expect(riderTypeSummary({ ...profile, reason: 'notEnoughData' })).toBeNull()
})

test('draws only durations with a score, around the rider’s own average', () => {
  const option = riderProfileOption(profile, theme) as unknown as {
    radar: { indicator: { name: string; min: number; max: number }[] }
    series: { data: { value: number[] }[] }[]
  }

  expect(option.radar.indicator.map((indicator) => indicator.name)).toEqual([
    'Power sprinter\n10 s',
    'Puncheur\n4 min',
    'Climber\n10 min',
  ])
  expect(option.radar.indicator[0]).toMatchObject({ min: 50, max: 140 })
  expect(option.series[0].data[0].value).toEqual([92, 134, 88])
  expect(option.series[1].data[0].value).toEqual([100, 100, 100])
})

test('places CP and FTP after 20 minutes as unscored markers', () => {
  const withReferences: RiderType = {
    ...profile,
    spokes: [
      ...profile.spokes.slice(0, 3),
      spoke(1200, 'sprintTimeTrialist', 'endurance', 95),
      spoke(3600, 'timeTrialist', 'endurance', 90),
    ],
    references: [
      { kind: 'cp', watts: 152, source: null, score: 101 },
      { kind: 'ftp', watts: 200, source: 'profile', score: 133 },
    ],
  }

  const axes = riderProfileAxes(withReferences)
  expect(axes.map((axis) => axis.name.split('\n')[0])).toEqual([
    'Power sprinter',
    'Puncheur',
    'Climber',
    'Sprint time trialist',
    '◇ CP',
    '◇ FTP',
    'Time trialist',
  ])
  const option = riderProfileOption(withReferences, theme) as unknown as {
    radar: { indicator: { name: string; color?: string }[] }
    series: { data: { value: number[] }[] }[]
  }
  expect(option.radar.indicator[4]).toMatchObject({
    name: '◇ CP\n152 W',
    color: 'var(--cg-text-muted)',
  })
  expect(option.series[0].data[0].value).toEqual([
    92, 134, 88, 95, 101, 133, 90,
  ])
})
