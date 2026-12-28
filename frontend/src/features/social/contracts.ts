export interface TargetSegment {
  endSeconds: number
  startWatts: number | null
  endWatts: number | null
  zone?: number | null
}

export interface RidePlan {
  workoutName: string | null
  segments: TargetSegment[] | null
}

export interface RideTarget {
  unit: 'watts' | 'ftp' | 'rpm'
  minimum: number
  maximum: number
}

export interface RideInterval {
  index: number
  count: number
  remainingSeconds: number
  name?: string | null
  powerTarget?: RideTarget | null
  cadenceTarget?: RideTarget | null
}

export type RideState = 'running' | 'paused'
export interface RideProgress {
  state: RideState
  elapsedSeconds: number
  powerWatts: number | null
  targetWatts: number | null
  cadenceRpm?: number | null
  interval: RideInterval | null
}

export interface LiveRideRow {
  id: string
  riderName: string
  avatarVersion?: string | null
  workoutName: string | null
  state: RideState
  elapsedSeconds: number
}

export interface LiveRideList {
  revision: number
  rides: LiveRideRow[]
}

export interface RecentRide {
  id: string
  riderId: string
  riderName: string
  avatarVersion: string | null
  name: string
  endedAtUtc: string
  activeSeconds: number
}

export interface LivePowerPoint {
  sequence: number
  elapsedSeconds: number
  powerWatts: number | null
  breakBefore: boolean
}

export interface LiveRideFrame extends RideProgress {
  sequence: number
  updatedAtUtc: string
  point: LivePowerPoint | null
}

export interface LiveRideSnapshot {
  ride: LiveRideRow | null
  latest: LiveRideFrame | null
  segments: TargetSegment[] | null
  trace: LivePowerPoint[]
  ended: boolean
  cheerCount?: number
  canCheer?: boolean
  cooldownMilliseconds?: number
}

export interface LiveRideBatch {
  id: string
  frames: LiveRideFrame[]
  ended: boolean
  cheerCount?: number
}

export interface RideCheerUpdate {
  id: string
  total: number
}

export interface RideCheerCooldown {
  id: string
  cooldownMilliseconds: number
}

export interface RideCheerResult {
  status: 'accepted' | 'duplicate' | 'cooldown' | 'unavailable'
  total: number | null
  cooldownMilliseconds: number
}
