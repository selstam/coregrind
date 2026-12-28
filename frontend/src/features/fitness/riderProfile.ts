import type { EChartsCoreOption } from 'echarts/core'
import type {
  RiderType,
  RiderTypeGroup,
  RiderTypeReference,
  RiderTypeSpoke,
} from '../../api/fitness'
import type { ChartTheme } from '../../components/charts/chartTheme'
import { durationLabel } from './fitnessCharts'

export const groupLabels: Record<RiderTypeGroup, string> = {
  sprinter: 'Sprinter',
  attacker: 'Attacker',
  allRounder: 'All-rounder',
  endurance: 'Endurance',
}

/** Each rider type belongs to the duration where that rider is relatively strongest (ADR 0044). */
export const riderTypes: Record<
  string,
  { label: string; description: string }
> = {
  powerSprinter: {
    label: 'Power sprinter',
    description:
      'Explosive acceleration and top speed. The final sprint is your moment.',
  },
  roadSprinter: {
    label: 'Road sprinter',
    description:
      'Long, powerful sprints and lead-outs, and staying on a fast wheel at the end.',
  },
  pursuiter: {
    label: 'Pursuiter',
    description:
      'Very high power held for a few minutes, like a pursuit or a hard bridge to a group.',
  },
  puncheur: {
    label: 'Puncheur',
    description: 'Short, steep climbs and repeated hard accelerations.',
  },
  breakawaySpecialist: {
    label: 'Breakaway specialist',
    description:
      'Going clear of a group and staying away on a hard solo effort.',
  },
  rouleur: {
    label: 'Rouleur',
    description:
      'Strong, steady power on flat and rolling roads, and long turns on the front.',
  },
  gcSpecialist: {
    label: 'GC specialist',
    description:
      'Even strength across efforts of several minutes, the base for stage races.',
  },
  climber: {
    label: 'Climber',
    description: 'Long climbs at a high, steady pace.',
  },
  sprintTimeTrialist: {
    label: 'Sprint time trialist',
    description: 'Short time trials and prologues at threshold.',
  },
  timeTrialist: {
    label: 'Time trialist',
    description:
      'Holding threshold power for a long time, alone against the clock.',
  },
  centuryRider: {
    label: 'Century rider',
    description:
      'Long rides at a strong endurance pace, like a gran fondo or a century.',
  },
  triathlete: {
    label: 'Triathlete',
    description: 'Steady power over many hours with little drop-off.',
  },
}

export const spokeName = (spoke: RiderTypeSpoke) =>
  `${riderTypes[spoke.type]?.label ?? spoke.type} (${durationLabel(spoke.durationSeconds)})`

/** The headline: the type and its group, or a balanced all-rounder. */
export function riderTypeSummary(profile: RiderType) {
  if (profile.reason || (!profile.type && !profile.balanced)) return null
  if (!profile.type)
    return {
      group: groupLabels.allRounder,
      label: 'Balanced',
      description:
        'No duration stands out: you are about equally strong from sprints to long efforts.',
    }
  const type = riderTypes[profile.type.type]
  return {
    group: groupLabels[profile.type.group],
    label: type?.label ?? profile.type.type,
    description: type?.description ?? '',
  }
}

export const referenceLabel = (reference: RiderTypeReference) =>
  reference.kind === 'cp'
    ? 'CP'
    : reference.source === 'estimated'
      ? 'Estimated FTP'
      : 'FTP'

interface Axis {
  name: string
  score: number
  tooltip: string
  reference: boolean
}

/** The scored durations in order, with CP and FTP placed after 20 minutes. */
export function riderProfileAxes(profile: RiderType): Axis[] {
  const references = (profile.references ?? [])
    .filter((reference) => reference.score !== null)
    .map((reference) => ({
      name: `◇ ${referenceLabel(reference)}\n${Math.round(reference.watts)} W`,
      score: reference.score!,
      tooltip: `${referenceLabel(reference)}: ${Math.round(reference.score!)} · ${Math.round(reference.watts)} W (not scored)`,
      reference: true,
    }))
  const axes: Axis[] = []
  for (const spoke of profile.spokes) {
    if (spoke.score === null) continue
    axes.push({
      name: `${riderTypes[spoke.type]?.label ?? spoke.type}\n${durationLabel(spoke.durationSeconds)}`,
      score: spoke.score,
      tooltip: `${spokeName(spoke)}: ${Math.round(spoke.score)}${spoke.watts === null ? '' : ` · ${Math.round(spoke.watts)} W`}`,
      reference: false,
    })
    if (spoke.durationSeconds === 1200) axes.push(...references.splice(0))
  }
  return [...axes, ...references]
}

/**
 * Scores around the rider's own average (100), drawn clockwise from the shortest duration. The 100 ring is a dashed
 * reference. CP and FTP are marked ◇ in a lighter label because they are shown, not scored.
 */
export function riderProfileOption(
  profile: RiderType,
  theme: ChartTheme,
): EChartsCoreOption {
  const axes = riderProfileAxes(profile)
  const scores = axes.map((axis) => axis.score)
  const max = Math.max(130, Math.ceil(Math.max(...scores) / 10) * 10)
  const min = Math.min(50, Math.floor(Math.min(...scores) / 10) * 10)
  const text = { color: theme.secondary, fontFamily: theme.fontFamily }
  return {
    animation: false,
    textStyle: { fontFamily: theme.fontFamily, color: theme.secondary },
    tooltip: {
      trigger: 'item',
      confine: true,
      backgroundColor: theme.surface,
      borderColor: theme.border,
      textStyle: { color: theme.text, fontFamily: theme.fontFamily },
      formatter: (params: { seriesIndex: number }) =>
        params.seriesIndex === 1
          ? 'Your average: 100'
          : axes.map((axis) => axis.tooltip).join('<br>'),
    },
    radar: {
      // Durations run clockwise from the top, from sprints to long efforts.
      clockwise: true,
      radius: '66%',
      splitNumber: 4,
      indicator: axes.map((axis) => ({
        name: axis.name,
        min,
        max,
        // Unscored references read lighter than the rider types.
        ...(axis.reference && { color: theme.muted }),
      })),
      axisName: { ...text, fontSize: 11 },
      axisLine: { lineStyle: { color: theme.border } },
      splitLine: { lineStyle: { color: theme.border } },
      splitArea: { show: false },
    },
    series: [
      {
        type: 'radar',
        data: [
          {
            value: scores,
            name: 'Your profile',
            symbolSize: 6,
            lineStyle: { width: 2, color: theme.power },
            itemStyle: { color: theme.power },
            areaStyle: { color: theme.power, opacity: 0.18 },
          },
        ],
      },
      {
        type: 'radar',
        silent: true,
        data: [
          {
            value: axes.map(() => 100),
            name: 'Your average',
            symbol: 'none',
            lineStyle: { width: 1, type: [4, 4], color: theme.muted },
          },
        ],
      },
    ],
  }
}
