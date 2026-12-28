import { accountRequest, postAccount } from './account'

export type MetricScalar = number | string | boolean
export type MetricValue =
  | MetricScalar
  | string[]
  | Record<string, MetricScalar>[]

export interface HubMetricsReport {
  schemaVersion: number
  instanceId: string
  sentAtUtc: string
  metrics: Record<string, MetricValue>
}

export interface HubMetricsStatus {
  enabled: boolean
  intervalHours: number
  instanceId: string | null
  deletePending: boolean
  lastAttempt: {
    attemptedAtUtc: string
    succeeded: boolean
    error: string | null
  } | null
  lastSent: { sentAtUtc: string; report: HubMetricsReport } | null
}

export const hubMetricsKey = ['hub-metrics'] as const

export async function fetchHubMetrics(signal?: AbortSignal) {
  return (await (
    await accountRequest('hub-metrics', { signal })
  ).json()) as HubMetricsStatus
}

export async function changeHubMetrics(enabled: boolean) {
  return (await (
    await postAccount('hub-metrics', { enabled })
  ).json()) as HubMetricsStatus
}
