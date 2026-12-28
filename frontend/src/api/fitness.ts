import { AccountError } from './account'

export interface DailyLoad {
  date: string
  trainingStressScore: number
  fitness: number
  fatigue: number
  form: number
}
export interface FitnessLoad {
  from: string
  through: string
  days: DailyLoad[]
}
export interface PowerCurveBest {
  durationSeconds: number
  averageWatts: number
  activityId: string
  date: string
  /** `test`: an effort from a Power Profile Test; `ride`: the best value from a ride. */
  source?: 'test' | 'ride'
}
export interface PowerCurve {
  from: string
  through: string
  points: PowerCurveBest[]
  criticalPower: { criticalPowerWatts: number; wPrimeJoules: number } | null
  /** The newest complete Power Profile Test; the profile counts it and later rides only. */
  test?: { activityId: string; date: string } | null
  /** The FTP in the profile, with the change that set it when there is one. */
  ftp?: {
    watts: number
    status: 'known' | 'estimated' | 'unknown'
    method: string | null
    activityId: string | null
    changedAt: string | null
  } | null
  /** 95 % of the best 20 minutes in the period; never applied automatically. */
  estimatedFtp?: {
    watts: number
    activityId: string
    date: string
    source: 'test' | 'ride'
  } | null
  riderType?: RiderType
}

export type RiderTypeGroup =
  'sprinter' | 'attacker' | 'allRounder' | 'endurance'
export interface RiderTypeSpoke {
  durationSeconds: number
  type: string
  group: RiderTypeGroup
  watts: number | null
  /** Relative to the rider's own average, which is 100. */
  score: number | null
}
export interface RiderType {
  spokes: RiderTypeSpoke[]
  type: RiderTypeSpoke | null
  balanced: boolean
  strength: RiderTypeSpoke | null
  development: RiderTypeSpoke | null
  approximate: boolean
  reason: 'notEnoughData' | null
  /** CP and FTP placed on the profile for orientation; never used for the type. */
  references?: RiderTypeReference[]
}
export interface RiderTypeReference {
  kind: 'cp' | 'ftp'
  watts: number
  source: 'profile' | 'estimated' | null
  score: number | null
}

export const fitnessKey = ['fitness'] as const

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/v1/fitness/${path}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new AccountError(0, 'Cannot reach the server.')
  }
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as {
      title?: string
    } | null
    throw new AccountError(
      response.status,
      problem?.title ?? 'Fitness data is unavailable.',
    )
  }
  return (await response.json()) as T
}

/** Daily load from <paramref name="from"/> (yyyy-mm-dd) through the rider's today. */
export const fetchFitnessLoad = (from: string, signal?: AbortSignal) =>
  get<FitnessLoad>(`load?from=${encodeURIComponent(from)}`, signal)

/** Best average power per duration over the last <paramref name="days"/> days. */
export const fetchPowerCurve = (days: number, signal?: AbortSignal) =>
  get<PowerCurve>(`power-curve?days=${days}`, signal)
