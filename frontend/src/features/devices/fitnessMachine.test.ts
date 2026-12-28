import {
  noSensorSelections,
  SensorHub,
  type SelectedSensorReading,
} from '@coregrind/trainer-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestBluetoothSensor } from './bluetoothSensors'
import { TrainerReleaseUnconfirmedError } from './fitnessMachineControl'
import {
  fitnessMachineFeatures,
  parseIndoorBikeData,
} from './fitnessMachineData'

const view = (...bytes: number[]) => new DataView(Uint8Array.from(bytes).buffer)

const simulationTarget = 1 << 13
const resistanceTarget = 1 << 2
const powerTarget = 1 << 3

function peripheral({
  control = true,
  range = view(30, 0, 0xf4, 1, 5, 0),
  targets = undefined as number | undefined,
  resistanceRange = undefined as DataView | undefined,
} = {}) {
  targets ??= control ? powerTarget : 0
  let time = 0
  const clock = {
    nowMilliseconds: () => time,
    utcNow: () => new Date(time).toISOString(),
  }
  const characteristic = (
    value: DataView,
    properties: {
      notify?: boolean
      read?: boolean
      write?: boolean
      indicate?: boolean
    } = {},
  ) => {
    const channel = Object.assign(new EventTarget(), {
      value,
      properties: { notify: false, ...properties },
      startNotifications: async () => channel,
      readValue: async () => channel.value,
      send(data: DataView) {
        channel.value = data
        channel.dispatchEvent(new Event('characteristicvaluechanged'))
      },
    })
    return channel
  }
  const writes: number[][] = []
  let respond = (bytes: Uint8Array) => point.send(view(0x80, bytes[0], 1))
  const point = Object.assign(
    characteristic(view(), { write: true, indicate: true }),
    {
      async writeValueWithResponse(bytes: Uint8Array) {
        writes.push(Array.from(bytes))
        respond(bytes)
      },
    },
  )
  const bike = characteristic(view(), { notify: true })
  const status = characteristic(view(), { notify: true })
  const channels = new Map([
    [
      0x2acc,
      characteristic(
        view(
          0x06,
          0x40,
          0,
          0,
          targets & 0xff,
          (targets >> 8) & 0xff,
          (targets >> 16) & 0xff,
          (targets >>> 24) & 0xff,
        ),
        { read: true },
      ),
    ],
    ...(resistanceRange
      ? [[0x2ad6, characteristic(resistanceRange, { read: true })] as const]
      : []),
    [0x2ad2, bike],
    [0x2ad8, characteristic(range, { read: true })],
    [0x2ad9, point],
    [0x2ada, status],
  ])
  const gatt = {
    connected: false,
    async connect() {
      gatt.connected = true
      return gatt
    },
    disconnect: vi.fn(() => {
      gatt.connected = false
      device.dispatchEvent(new Event('gattserverdisconnected'))
    }),
    async getPrimaryService(uuid: string | number) {
      if (uuid !== 0x1826)
        throw new DOMException('Service unavailable', 'NotFoundError')
      return {
        async getCharacteristic(id: string | number) {
          const value = typeof id === 'number' ? channels.get(id) : undefined
          if (!value)
            throw new DOMException(
              'Characteristic unavailable',
              'NotFoundError',
            )
          return value
        },
      }
    },
  }
  const device = Object.assign(new EventTarget(), {
    id: 'opaque-trainer',
    name: 'Test trainer',
    gatt,
  })
  return {
    clock,
    device,
    gatt,
    writes,
    status,
    requestDevice: async () => device,
    notify(data: DataView, delay = 1000) {
      time += delay
      bike.send(data)
    },
    respondWith(result: (bytes: Uint8Array) => DataView | undefined) {
      respond = (bytes) => {
        const response = result(bytes)
        if (response) point.send(response)
      }
    },
  }
}

describe('Bluetooth Fitness Machine Service', () => {
  afterEach(() => vi.useRealTimers())

  it('decodes supported fields and rejects incomplete or reserved packets', () => {
    expect(
      parseIndoorBikeData(
        view(0x54, 0, 0x10, 0x0e, 165, 0, 0x40, 0xe2, 1, 200, 0),
      ),
    ).toEqual({
      moreData: false,
      data: {
        speedMetersPerSecond: 10,
        cadenceRpm: 82.5,
        distanceMeters: 123456,
        powerWatts: 200,
      },
    })
    expect(parseIndoorBikeData(view(0, 0x80, 0, 0))).toBeNull()
    expect(parseIndoorBikeData(view(0x40, 0, 0, 0, 5))).toBeNull()
    expect(parseIndoorBikeData(view(0, 0, 0, 0))).toEqual({
      moreData: false,
      data: { speedMetersPerSecond: 0 },
    })
  })

  it('probes capabilities without writing and sends selected split telemetry through the sensor hub', async () => {
    const radio = peripheral()
    const trainer = await requestBluetoothSensor(radio, radio.clock, 'cycling')
    const readings: SelectedSensorReading[] = []
    const hub = new SensorHub(
      radio.clock,
      () => {},
      (packet) => readings.push(packet),
    )
    hub.register(trainer)
    await hub.connect(trainer.source.id, { allowUnassigned: true })
    expect(radio.writes).toEqual([])
    expect(trainer.source.metrics).toEqual([
      'speedMetersPerSecond',
      'cadenceRpm',
      'powerWatts',
    ])
    expect(hub.snapshot()[0].trainerCapabilities).toEqual({
      reportsDistance: true,
      targetPower: { minimumWatts: 30, maximumWatts: 500, incrementWatts: 5 },
    })
    await hub.select({
      ...noSensorSelections(),
      powerWatts: trainer.source.id,
      speedMetersPerSecond: trainer.source.id,
    })
    radio.notify(view(0x41, 0, 150, 0))
    radio.notify(view(0x14, 0, 0x10, 0x0e, 160, 0, 1, 0, 0), 20)
    expect(readings).toHaveLength(1)
    expect(readings[0].reading).toMatchObject({
      powerWatts: 150,
      cadenceRpm: null,
      speedMetersPerSecond: 10,
    })
    expect(hub.snapshot()[0]).toMatchObject({
      trainerDistanceMeters: 1,
      reading: { cadenceRpm: 80 },
    })
    await hub.disconnect(trainer.source.id)
    expect(radio.writes).toEqual([])
  })

  it('keeps telemetry available when the trainer lacks a verified power range', async () => {
    for (const options of [{ control: false }, { range: view(0, 0, 1) }]) {
      const radio = peripheral(options)
      const trainer = await requestBluetoothSensor(radio, radio.clock, 'all')
      await trainer.connect(() => {})
      expect(trainer.trainerCapabilities).toEqual({
        reportsDistance: true,
        targetPower: null,
      })
      expect(radio.writes).toEqual([])
      await trainer.disconnect()
    }
  })

  it('uses only acknowledged, in-range ERG targets and stops on disconnect', async () => {
    const radio = peripheral()
    const trainer = await requestBluetoothSensor(radio, radio.clock, 'cycling')
    const trace = vi.fn()
    trainer.trace = trace
    await trainer.connect(() => {})
    const control = trainer.trainerControl!
    await expect(control.start(501)).rejects.toThrow(
      'outside the trainer range',
    )
    expect(radio.writes).toEqual([])
    const starting = control.start(153)
    expect(control.acknowledgedTargetWatts).toBeNull()
    await starting
    expect(control.acknowledgedTargetWatts).toBe(155)
    radio.status.send(view(0x08, 155, 0))
    radio.notify(view(0x40, 0, 0x10, 0x0e, 200, 0))
    expect(trace).toHaveBeenCalledWith(
      'ftms.controlPoint.write',
      expect.objectContaining({ opcode: 5 }),
      Uint8Array.of(5, 155, 0),
    )
    expect(trace).toHaveBeenCalledWith(
      'ftms.controlPoint.indication',
      { expectedOpcode: 5 },
      view(0x80, 5, 1),
    )
    expect(trace).toHaveBeenCalledWith(
      'ftms.machineStatus.notification',
      undefined,
      view(0x08, 155, 0),
    )
    expect(trace).toHaveBeenCalledWith(
      'ftms.indoorBikeData.decoded',
      expect.objectContaining({ powerWatts: 200 }),
    )
    const updating = control.update(152)
    expect(control.acknowledgedTargetWatts).toBe(155)
    await updating
    expect(control.acknowledgedTargetWatts).toBe(150)
    await control.update(165)
    expect(control.active).toBe(true)
    await trainer.disconnect()
    expect(radio.writes).toEqual([
      [0],
      [5, 155, 0],
      [7],
      [5, 150, 0],
      [5, 165, 0],
      [8, 1],
    ])
    expect(control.active).toBe(false)
    expect(control.acknowledgedTargetWatts).toBeNull()
    expect(radio.gatt.connected).toBe(false)
  })

  it('reads the release-capable target settings', () => {
    expect(
      fitnessMachineFeatures(view(0, 0, 0, 0, 0x0c, 0x20, 0, 0)),
    ).toMatchObject({
      setsResistanceLevel: true,
      setsTargetPower: true,
      simulatesIndoorBike: true,
    })
    expect(fitnessMachineFeatures(view(0, 0, 0, 0, 8, 0, 0, 0))).toMatchObject({
      setsResistanceLevel: false,
      simulatesIndoorBike: false,
    })
  })

  it('releases the ERG target with a flat-road simulation before Stop', async () => {
    const radio = peripheral({ targets: powerTarget | simulationTarget })
    const trainer = await requestBluetoothSensor(radio, radio.clock, 'cycling')
    await trainer.connect(() => {})
    const report = vi.fn()
    trainer.reportIssue = report
    const control = trainer.trainerControl!
    radio.respondWith((bytes) => {
      if (bytes[0] === 0x11) radio.status.send(view(0x12, 0, 0, 0, 0, 40, 51))
      return view(0x80, bytes[0], 1)
    })
    await control.start(150)
    await control.stop()
    expect(radio.writes).toEqual([
      [0],
      [5, 150, 0],
      [7],
      [0x11, 0, 0, 0, 0, 40, 51],
      [8, 1],
    ])
    expect(control.active).toBe(false)
    expect(control.error).toBe('')
    expect(report).not.toHaveBeenCalled()
    expect(radio.gatt.connected).toBe(true)
  })

  it('falls back to the lowest resistance level when simulation is unsupported', async () => {
    const radio = peripheral({
      targets: powerTarget | resistanceTarget,
      resistanceRange: view(10, 0, 200, 0, 10, 0),
    })
    const trainer = await requestBluetoothSensor(radio, radio.clock, 'cycling')
    await trainer.connect(() => {})
    const control = trainer.trainerControl!
    await control.start(150)
    await control.stop()
    expect(radio.writes.slice(-2)).toEqual([
      [4, 10],
      [8, 1],
    ])
    expect(radio.gatt.connected).toBe(true)
  })

  it('skips the release when no power target was sent', async () => {
    const radio = peripheral({ targets: powerTarget | simulationTarget })
    const trainer = await requestBluetoothSensor(radio, radio.clock, 'cycling')
    await trainer.connect(() => {})
    const control = trainer.trainerControl!
    await Promise.all([control.start(150), control.stop()])
    expect(radio.writes).toEqual([[0], [8, 1]])
  })

  it.each([
    ['rejects', 'ftmsRejected'],
    ['ignores', 'ftmsAckTimeout'],
  ])(
    'still sends Stop, keeps the trainer connected and reports unconfirmed resistance when it %s the release',
    async (behavior, kind) => {
      vi.useFakeTimers()
      const radio = peripheral({ targets: powerTarget | simulationTarget })
      const trainer = await requestBluetoothSensor(
        radio,
        radio.clock,
        'cycling',
      )
      const trace = vi.fn()
      trainer.trace = trace
      await trainer.connect(() => {})
      const report = vi.fn()
      trainer.reportIssue = report
      const control = trainer.trainerControl!
      await control.start(150)
      radio.respondWith((bytes) =>
        bytes[0] !== 0x11
          ? view(0x80, bytes[0], 1)
          : behavior === 'rejects'
            ? view(0x80, 0x11, 3)
            : undefined,
      )
      const stopping = control.stop()
      const stopped = expect(stopping).rejects.toThrow(
        /ERG stopped, but the trainer may still hold the last power target\. Trainer resistance could not be confirmed\. Enable ERG again/,
      )
      await vi.advanceTimersByTimeAsync(2500)
      await stopped
      await expect(stopping).rejects.toThrow(
        behavior === 'rejects'
          ? 'The trainer rejected Set Indoor Bike Simulation Parameters (FTMS result 3).'
          : 'The trainer did not acknowledge Set Indoor Bike Simulation Parameters (FTMS).',
      )
      await expect(stopping).rejects.toBeInstanceOf(
        TrainerReleaseUnconfirmedError,
      )
      expect(control.active).toBe(false)
      expect(radio.writes.slice(-2)).toEqual([
        [0x11, 0, 0, 0, 0, 40, 51],
        [8, 1],
      ])
      expect(trace).toHaveBeenCalledWith(
        'ftms.release.failed',
        { opcode: 0x11, kind },
        undefined,
      )
      expect(control.error).toBe('')
      expect(report).not.toHaveBeenCalled()
      expect(radio.gatt.connected).toBe(true)
      radio.respondWith((bytes) => view(0x80, bytes[0], 1))
      await control.start(140)
      expect(control.active).toBe(true)
      expect(radio.writes.slice(-3)).toEqual([[0], [5, 140, 0], [7]])
    },
  )

  it.each([
    ['rejects', 'The trainer rejected Set Indoor Bike Simulation Parameters'],
    ['ignores', 'The trainer did not acknowledge Set Indoor Bike Simulation'],
  ])(
    'completes a sensor handoff and keeps the warning when the trainer %s the release during disconnect',
    async (behavior, cause) => {
      vi.useFakeTimers()
      const radio = peripheral({ targets: powerTarget | simulationTarget })
      const other = peripheral()
      other.device.id = 'replacement-trainer'
      const trainer = await requestBluetoothSensor(
        radio,
        radio.clock,
        'cycling',
      )
      const replacement = await requestBluetoothSensor(
        other,
        other.clock,
        'cycling',
      )
      const hub = new SensorHub(
        radio.clock,
        () => {},
        () => {},
      )
      hub.register(trainer)
      hub.register(replacement)
      await hub.connect(trainer.source.id, { allowUnassigned: true })
      await hub.select({
        ...noSensorSelections(),
        powerWatts: trainer.source.id,
      })
      const control = trainer.trainerControl!
      await control.start(150)
      radio.respondWith((bytes) =>
        bytes[0] !== 0x11
          ? view(0x80, bytes[0], 1)
          : behavior === 'rejects'
            ? view(0x80, 0x11, 3)
            : undefined,
      )

      await hub.connect(replacement.source.id, { allowUnassigned: true })
      const handoff = hub.select({
        ...noSensorSelections(),
        powerWatts: replacement.source.id,
      })
      await vi.advanceTimersByTimeAsync(2500)
      await expect(handoff).resolves.toBeUndefined()

      expect(radio.writes.slice(-2)).toEqual([
        [0x11, 0, 0, 0, 0, 40, 51],
        [8, 1],
      ])
      expect(radio.gatt.connected).toBe(false)
      expect(trainer.trainerControl).toBeUndefined()
      expect(control.error).toContain(cause)
      expect(control.error).toContain(
        'Trainer resistance could not be confirmed. Enable ERG again',
      )
      expect(other.gatt.connected).toBe(true)
      expect(
        hub.snapshot().find(({ source }) => source.id === replacement.source.id),
      ).toMatchObject({ state: 'connected' })
    },
  )

  it('still rejects a disconnect when the trainer rejects Stop itself', async () => {
    const radio = peripheral({ targets: powerTarget | simulationTarget })
    const trainer = await requestBluetoothSensor(radio, radio.clock, 'cycling')
    await trainer.connect(() => {})
    const control = trainer.trainerControl!
    await control.start(150)
    radio.respondWith((bytes) => view(0x80, bytes[0], bytes[0] === 8 ? 3 : 1))
    await expect(trainer.disconnect()).rejects.toThrow('The trainer rejected Stop')
    expect(radio.gatt.connected).toBe(false)
  })

  it('cancels a request in flight before applying power', async () => {
    const radio = peripheral()
    const trainer = await requestBluetoothSensor(radio, radio.clock, 'cycling')
    await trainer.connect(() => {})
    const control = trainer.trainerControl!
    const starting = control.start(150)
    const stopping = control.stop()
    await Promise.all([starting, stopping])
    expect(radio.writes).toEqual([[0], [8, 1]])
    expect(control.active).toBe(false)
  })

  it.each([
    [0x00, 'Request Control', [[0]]],
    [0x05, 'Set Target Power', [[0], [5, 150, 0]]],
    [0x07, 'Start or Resume', [[0], [5, 150, 0], [7]]],
  ])(
    'identifies the unacknowledged FTMS startup command %s',
    async (opcode, name, writes) => {
      vi.useFakeTimers()
      const radio = peripheral()
      const trainer = await requestBluetoothSensor(
        radio,
        radio.clock,
        'cycling',
      )
      await trainer.connect(() => {})
      const control = trainer.trainerControl!
      const report = vi.fn()
      trainer.reportIssue = report
      radio.respondWith((bytes) =>
        bytes[0] === opcode ? undefined : view(0x80, bytes[0], 1),
      )
      const message = `The trainer did not acknowledge ${name} (FTMS).`
      const rejected = expect(control.start(150)).rejects.toThrow(message)
      await vi.advanceTimersByTimeAsync(2500)
      await rejected
      expect(control.error).toContain(message)
      expect(report).toHaveBeenCalledExactlyOnceWith({
        kind: 'ftmsAckTimeout',
        profile: 'fitnessMachine',
        opcode,
      })
      expect(control.error).toContain('resistance could not be confirmed')
      expect(control.acknowledgedTargetWatts).toBeNull()
      expect(radio.writes).toEqual(writes)
      expect(control.active).toBe(false)
      expect(radio.gatt.connected).toBe(false)
      await expect(control.start(150)).rejects.toThrow('unavailable')
    },
  )

  it('distinguishes a failed Bluetooth write from a missing FTMS acknowledgement', async () => {
    const radio = peripheral()
    const trainer = await requestBluetoothSensor(radio, radio.clock, 'cycling')
    await trainer.connect(() => {})
    const control = trainer.trainerControl!
    radio.respondWith(() => {
      throw new DOMException('GATT operation failed', 'NetworkError')
    })
    await expect(control.start(150)).rejects.toThrow(
      'The Bluetooth write for Request Control (FTMS) failed.',
    )
    expect(control.active).toBe(false)
    expect(radio.gatt.connected).toBe(false)
  })

  it('disconnects and invalidates ERG after rejection or unexpected trainer status', async () => {
    for (const fault of ['rejection', 'status']) {
      const radio = peripheral()
      const trainer = await requestBluetoothSensor(
        radio,
        radio.clock,
        'cycling',
      )
      await trainer.connect(() => {})
      const control = trainer.trainerControl!
      if (fault === 'status') {
        await control.start(150)
        radio.status.send(view(0x08, 200, 0))
      } else {
        radio.respondWith((bytes) => view(0x80, bytes[0], 5))
        await expect(control.start(150)).rejects.toThrow(
          'The trainer rejected Request Control (FTMS result 5).',
        )
      }
      expect(control.error).toContain('resistance could not be confirmed')
      expect(radio.gatt.connected).toBe(false)
      await expect(control.start(150)).rejects.toThrow('unavailable')
    }
  })
})
