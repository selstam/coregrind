export interface Target {
  unit?: 'ftp' | 'watts'
  target?: number
  minimum?: number
  maximum?: number
  start?: number
  end?: number
}
export interface Tolerance {
  powerWatts?: number
  powerRatio?: number
  cadenceRpm?: number
}
export interface GradePoint {
  offsetSeconds: number
  percent: number
}
export interface GradeProfile {
  interpolation: 'step' | 'linear'
  points: GradePoint[]
}
export type WorkoutExtensions = Record<string, Record<string, unknown>>
/** Keeps heart rate at or below `maximum` by adjusting a steady ERG interval's target.
 * `sessionMaximum` is a ratio of the session's highest heart rate so far; `bpm` is absolute. */
export interface HeartRateLimit {
  unit: 'sessionMaximum' | 'bpm'
  maximum: number
}
export interface Prompt {
  id: string
  anchor: 'start' | 'end'
  offsetSeconds: number
  text: string
  displayDurationSeconds?: number
  countdownDurationSeconds?: number
  speak?: boolean
}
export interface Step {
  id: string
  type: 'steady' | 'ramp' | 'freeRide' | 'block'
  name?: string
  nameMode?: 'auto' | 'manual'
  description?: string
  durationSeconds?: number
  power?: Target
  ergMode?: 'on' | 'off'
  heartRateLimit?: HeartRateLimit
  gradeProfile?: GradeProfile
  extensions?: WorkoutExtensions
  cadenceRpm?: Target
  prompts?: Prompt[]
  tolerance?: Tolerance
  blockRef?: string
  repeatCount?: number
  recoveryBetweenRepetitions?: Step
}
export interface Definition {
  id: string
  name: string
  intervals: Step[]
}
export interface FtpTestProtocol {
  protocolId: 'ftp-ramp' | 'ftp-20-minute' | 'baseline' | 'power-profile'
  protocolVersion: 1
  scoredIntervalIds: string[]
  endRampOnPedalStop?: boolean
  /** The Baseline Test's heart-rate-limited interval. */
  heartRateIntervalId?: string
}
export interface WorkoutDocument {
  coreGrindFtpTest?: FtpTestProtocol
  disableIntensityChange?: boolean
  simulationMode?: 'on' | 'off'
  requires?: string[]
  extensions?: WorkoutExtensions
  schemaVersion: 2
  documentType: 'workout' | 'block'
  name: string
  description?: string
  tags?: string[]
  sport: 'cycling'
  blockDefinitions: Definition[]
  sequence: Step[]
  tolerance?: Tolerance
}
export interface Issue {
  path: string
  message: string
  severity: 'error' | 'warning'
}
export interface Occurrence {
  key: string
  intervalId: string
  definitionId?: string
  instanceId?: string
  repetitionIndex: number
  isRecovery: boolean
  offsetSeconds: number
  interval: Step
}
export interface Compilation {
  durationSeconds: number
  occurrences: Occurrence[]
}
export const limits = {
  bytes: 262144,
  occurrences: 10000,
  seconds: 604800,
  batchFiles: 2000,
  batchBytes: 64 * 1024 * 1024,
  authoredPrompts: 4096,
  tags: 64,
  tagCharacters: 160,
} as const
