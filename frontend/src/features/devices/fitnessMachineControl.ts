import { bluetoothErrorType, type GattCharacteristic } from './bluetoothGatt'
import type { BluetoothTrace } from './bluetoothDebug'
import type { ConnectionIssue } from './connectionDiagnostics'
import type { FitnessMachinePowerRange } from './fitnessMachineData'

const requestControl = 0x00
const setTargetResistanceLevel = 0x04
const setTargetPower = 0x05
const startTraining = 0x07
const stopTraining = 0x08
const setIndoorBikeSimulation = 0x11
const responseCode = 0x80
const success = 0x01

const commandNames: Readonly<Record<number, string>> = {
  [requestControl]: 'Request Control',
  [setTargetResistanceLevel]: 'Set Target Resistance Level',
  [setTargetPower]: 'Set Target Power',
  [startTraining]: 'Start or Resume',
  [stopTraining]: 'Stop',
  [setIndoorBikeSimulation]: 'Set Indoor Bike Simulation Parameters',
}

/**
 * How to free the trainer from its last power target before Stop. Some
 * trainers (reported on an Elite Drivo II) keep holding the ERG target after
 * FTMS Stop and only return to free resistance on a new control command.
 */
export type TrainerRelease =
  | { kind: 'simulation' }
  | { kind: 'resistance'; level: number }
  | { kind: 'none' }

// Flat road: no wind, 0 % grade, Crr 0.004 (0.0001 units), Cw 0.51 kg/m (0.01 units).
const flatRoadSimulation = Uint8Array.of(
  setIndoorBikeSimulation,
  0,
  0,
  0,
  0,
  40,
  51,
)

export function trainerRelease(
  features: {
    simulatesIndoorBike: boolean
    setsResistanceLevel: boolean
  },
  minimumResistanceLevel = 0,
): TrainerRelease {
  if (features.simulatesIndoorBike) return { kind: 'simulation' }
  if (features.setsResistanceLevel)
    return { kind: 'resistance', level: minimumResistanceLevel }
  return { kind: 'none' }
}

class FitnessMachineFault extends Error {
  constructor(
    message: string,
    readonly issue: ConnectionIssue,
    cause?: unknown,
  ) {
    super(message, { cause })
  }
}

/**
 * FTMS Stop was acknowledged, but the release before it was rejected or not
 * acknowledged. The trainer stays connected; the rider must enable ERG again.
 */
export class TrainerReleaseUnconfirmedError extends Error {
  constructor(message: string, cause: Error) {
    super(message, { cause })
  }
}

export function resolveTrainerPower(
  watts: number,
  range: FitnessMachinePowerRange,
) {
  const { minimumWatts, maximumWatts, incrementWatts } = range
  if (
    !Number.isFinite(watts) ||
    watts < Math.max(0, minimumWatts) ||
    watts > maximumWatts
  )
    return null
  const step = Math.round((watts - minimumWatts) / incrementWatts)
  const target = minimumWatts + step * incrementWatts
  return target >= 0 && target <= maximumWatts ? target : null
}

export class FitnessMachineControl {
  private enabled = false
  private acquired = false
  private valid = true
  private operation: Promise<void> | null = null
  private stopping: Promise<void> | null = null
  private pending?: {
    opcode: number
    resolve(): void
    reject(error: Error): void
  }
  private expectedWatts: number | null = null
  private lastWatts: number | null = null
  private stopped = true
  error = ''
  /**
   * The warning for a release that was rejected or not acknowledged before
   * Stop. It stays set until ERG is started again, and a later detach turns it
   * into `error`, so a disconnect cannot hide it.
   */
  releaseUnconfirmed = ''

  constructor(
    readonly range: FitnessMachinePowerRange,
    private controlPoint: GattCharacteristic,
    private machineStatus: GattCharacteristic,
    private disconnect: () => void,
    private report: (issue: ConnectionIssue) => void = () => {},
    private trace: BluetoothTrace = () => {},
    readonly release: TrainerRelease = { kind: 'none' },
  ) {
    controlPoint.addEventListener('characteristicvaluechanged', this.response)
    machineStatus.addEventListener('characteristicvaluechanged', this.status)
  }

  get active() {
    return this.enabled && this.acquired && !this.stopped && this.valid
  }

  get acknowledgedTargetWatts() {
    return this.active ? this.lastWatts : null
  }

  private response = () => {
    const value = this.controlPoint.value
    const pending = this.pending
    if (value)
      this.trace(
        'ftms.controlPoint.indication',
        { expectedOpcode: pending?.opcode },
        value,
      )
    if (
      !pending ||
      value?.byteLength !== 3 ||
      value.getUint8(0) !== responseCode ||
      value.getUint8(1) !== pending.opcode
    )
      return
    const result = value.getUint8(2)
    if (result === success) pending.resolve()
    else
      pending.reject(
        new FitnessMachineFault(
          `The trainer rejected ${commandNames[pending.opcode]} (FTMS result ${result}).`,
          { kind: 'ftmsRejected', opcode: pending.opcode, result },
        ),
      )
  }

  private status = () => {
    const value = this.machineStatus.value
    if (value) this.trace('ftms.machineStatus.notification', undefined, value)
    if (!this.enabled || !value?.byteLength) return
    const opcode = value.getUint8(0)
    if (
      opcode === 0xff ||
      opcode === 0x01 ||
      opcode === 0x02 ||
      opcode === 0x03 ||
      opcode === 0x07 ||
      opcode === 0x12 ||
      (opcode === 0x08 &&
        value.byteLength === 3 &&
        value.getInt16(1, true) !== this.expectedWatts)
    )
      this.fail(
        new FitnessMachineFault(
          'The trainer changed its control state or resistance unexpectedly.',
          { kind: 'ftmsUnexpectedStatus', opcode },
        ),
      )
  }

  private async command(bytes: Uint8Array<ArrayBuffer>) {
    if (!this.valid || this.pending)
      throw new Error('Trainer control is unavailable.')
    const opcode = bytes[0]
    const commandName = commandNames[opcode]
    let writeCompleted = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const indicated = new Promise<void>((resolve, reject) => {
      this.pending = { opcode, resolve, reject }
    })
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new FitnessMachineFault(
              writeCompleted
                ? `The trainer did not acknowledge ${commandName} (FTMS).`
                : `The Bluetooth write for ${commandName} (FTMS) timed out.`,
              {
                kind: writeCompleted ? 'ftmsAckTimeout' : 'ftmsWriteTimeout',
                opcode,
              },
            ),
          ),
        2500,
      )
    })
    try {
      await Promise.race([
        deadline,
        Promise.all([
          indicated,
          Promise.resolve().then(async () => {
            if (!this.valid) throw new Error('Trainer control closed.')
            try {
              this.trace(
                'ftms.controlPoint.write',
                { opcode, commandName },
                bytes,
              )
              await this.controlPoint.writeValueWithResponse!(bytes)
              writeCompleted = true
              this.trace('ftms.controlPoint.writeComplete', { opcode })
            } catch (error) {
              const detail =
                error instanceof Error ? error.message : String(error)
              throw new FitnessMachineFault(
                `The Bluetooth write for ${commandName} (FTMS) failed. ${detail}`,
                {
                  kind: 'ftmsWriteFailed',
                  opcode,
                  errorType: bluetoothErrorType(error),
                },
                error,
              )
            }
          }),
        ]),
      ])
    } finally {
      clearTimeout(timer)
      this.pending = undefined
    }
  }

  targetWatts(watts: number) {
    return resolveTrainerPower(watts, this.range)
  }

  private async setPower(target: number) {
    const bytes = Uint8Array.of(setTargetPower, 0, 0)
    new DataView(bytes.buffer).setInt16(1, target, true)
    this.expectedWatts = target
    await this.command(bytes)
    this.lastWatts = target
  }

  private run(action: () => Promise<void>) {
    const task = action()
      .catch((error: unknown) => {
        const fault = error instanceof Error ? error : new Error(String(error))
        this.fail(fault)
        throw fault
      })
      .finally(() => {
        if (this.operation === task) this.operation = null
      })
    this.operation = task
    return task
  }

  async start(watts: number) {
    const target = this.targetWatts(watts)
    if (
      target === null ||
      this.operation ||
      this.stopping ||
      this.enabled ||
      !this.valid
    )
      throw new Error(
        'The workout target is outside the trainer range or ERG is unavailable.',
      )
    this.enabled = true
    this.releaseUnconfirmed = ''
    await this.run(async () => {
      await this.command(Uint8Array.of(requestControl))
      this.acquired = true
      if (!this.enabled) return
      await this.setPower(target)
      if (!this.enabled) return
      await this.command(Uint8Array.of(startTraining))
      this.stopped = false
    })
  }

  async update(watts: number) {
    if (!this.active || this.operation) return
    const target = this.targetWatts(watts)
    if (target === null)
      throw new Error('The workout target is outside the trainer range.')
    if (target !== this.lastWatts) await this.run(() => this.setPower(target))
  }

  stop() {
    this.enabled = false
    this.stopping ??= this.stopAfterPendingCommand().finally(() => {
      this.stopping = null
    })
    return this.stopping
  }

  private async stopAfterPendingCommand() {
    await this.operation?.catch(() => {})
    if (!this.valid || !this.acquired) return
    const releaseFailure =
      this.expectedWatts !== null ? await this.releaseTarget() : null
    if (releaseFailure) {
      this.releaseUnconfirmed = `${releaseFailure.message} ERG stopped, but the trainer may still hold the last power target. Trainer resistance could not be confirmed. Enable ERG again to resume control.`
      if (!this.valid) this.error ||= this.releaseUnconfirmed
    }
    if (!this.valid) return
    this.acquired = false
    await this.run(() => this.command(Uint8Array.of(stopTraining, 0x01)))
    this.stopped = true
    this.expectedWatts = null
    this.lastWatts = null
    if (releaseFailure)
      throw new TrainerReleaseUnconfirmedError(
        this.releaseUnconfirmed,
        releaseFailure,
      )
  }

  /**
   * A trainer that rejects or ignores the release must still get Stop, so a
   * failure is traced and returned instead of disconnecting the trainer. ERG
   * is already disabled here, so the resulting machine status is not a fault.
   * Some trainers keep the last target after Stop, so `stop()` still reports
   * the failure once Stop is acknowledged.
   */
  private async releaseTarget(): Promise<Error | null> {
    const release = this.release
    if (release.kind === 'none') return null
    const bytes =
      release.kind === 'simulation'
        ? flatRoadSimulation
        : Uint8Array.of(setTargetResistanceLevel, release.level)
    try {
      await this.command(bytes)
      return null
    } catch (error) {
      this.trace('ftms.release.failed', {
        opcode: bytes[0],
        kind:
          error instanceof FitnessMachineFault ? error.issue.kind : undefined,
      })
      return error instanceof Error ? error : new Error(String(error))
    }
  }

  detach() {
    if (!this.valid) return
    if (this.releaseUnconfirmed) this.error ||= this.releaseUnconfirmed
    if (this.enabled || this.operation)
      this.error ||=
        'The trainer disconnected during ERG. Trainer resistance could not be confirmed.'
    this.valid = false
    this.enabled = false
    this.pending?.reject(new Error(this.error || 'Trainer control closed.'))
    this.controlPoint.removeEventListener(
      'characteristicvaluechanged',
      this.response,
    )
    this.machineStatus.removeEventListener(
      'characteristicvaluechanged',
      this.status,
    )
  }

  private fail(error: Error) {
    if (!this.valid) return
    this.error = `${error.message} ERG stopped. Trainer resistance could not be confirmed.`
    this.detach()
    this.disconnect()
    if (error instanceof FitnessMachineFault) this.report(error.issue)
  }
}
