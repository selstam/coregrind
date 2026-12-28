import {
  SensorConnection,
  sensorMetrics,
  type SensorClock,
  type SensorDevice,
  type SensorMetric,
  type SensorReading,
  type SensorSource,
} from "./sensors.js";

export type SensorSelections = Record<SensorMetric, string | null>;
export const noSensorSelections = (): SensorSelections => ({
  powerWatts: null,
  heartRateBpm: null,
  cadenceRpm: null,
  speedMetersPerSecond: null,
});
export interface SelectedSensorReading {
  reading: SensorReading;
  source: SensorSource;
  connectionId: number;
}
export interface SensorDeviceState {
  source: SensorSource;
  state: SensorConnection["state"];
  reconnecting: boolean;
  error: string;
  reading: SensorReading | null;
  lastObservedAtUtc: string | null;
  selectedMetrics: SensorMetric[];
  batteryPercent?: number | null;
  wheelCircumferenceMeters?: number | null;
  trainerCapabilities?: SensorDevice["trainerCapabilities"];
  trainerDistanceMeters?: number | null;
}
export class SensorInUseError extends Error {}

const defaultRetryDelays = [1000, 2000, 4000, 8000];

/** Passive multi-device registry. One explicit source per measurement role. */
export class SensorHub {
  private devices = new Map<string, SensorDevice>();
  private connections = new Map<string, SensorConnection>();
  private leases = new Map<string, () => void>();
  private tokens = new Map<string, number>();
  private retries = new Map<string, ReturnType<typeof setTimeout>>();
  private serial = Promise.resolve();
  private token = 0;
  selections = noSensorSelections();
  constructor(
    private clock: SensorClock,
    private changed: () => void,
    private receive: (packet: SelectedSensorReading) => void,
    private reserve: (source: SensorSource) => Promise<() => void> = async () =>
      () => {},
    private reconnectWhile?: () => boolean,
  ) {}
  register(device: SensorDevice) {
    if (
      this.devices.has(device.source.id) ||
      !device.source.id ||
      device.source.id.length > 128 ||
      device.source.name.length > 160 ||
      !["virtual", "physical"].includes(device.source.kind) ||
      device.source.metrics.length === 0 ||
      device.source.metrics.length > sensorMetrics.length ||
      new Set(device.source.metrics).size !== device.source.metrics.length ||
      device.source.metrics.some((metric) => !sensorMetrics.includes(metric))
    )
      throw new Error(
        "The sensor must advertise a unique identity and supported measurements.",
      );
    this.devices.set(device.source.id, device);
    this.connections.set(
      device.source.id,
      new SensorConnection(
        this.clock,
        this.changed,
        (reading) => {
          const selectedMetrics = this.roles(device.source.id);
          if (!selectedMetrics.length) return;
          this.receive({
            source: device.source,
            connectionId: this.tokens.get(device.source.id)!,
            reading: {
              ...reading,
              powerWatts: selectedMetrics.includes("powerWatts")
                ? reading.powerWatts
                : null,
              heartRateBpm: selectedMetrics.includes("heartRateBpm")
                ? reading.heartRateBpm
                : null,
              cadenceRpm: selectedMetrics.includes("cadenceRpm")
                ? reading.cadenceRpm
                : null,
              ...(reading.speedMetersPerSecond !== undefined && {
                speedMetersPerSecond: selectedMetrics.includes(
                  "speedMetersPerSecond",
                )
                  ? reading.speedMetersPerSecond
                  : null,
              }),
            },
          });
        },
        () => {
          this.release(device.source.id);
          this.scheduleReconnect(
            device.source.id,
            0,
            this.reconnectWhile?.() === true,
          );
        },
      ),
    );
    this.changed();
  }
  private roles(id: string) {
    return (Object.keys(this.selections) as SensorMetric[]).filter(
      (metric) => this.selections[metric] === id,
    );
  }
  snapshot(): SensorDeviceState[] {
    return [...this.connections].map(([id, connection]) => ({
      source: this.devices.get(id)!.source,
      state: connection.state,
      reconnecting: this.retries.has(id),
      error: connection.error,
      reading: connection.latest(),
      lastObservedAtUtc: connection.lastObservedAtUtc,
      wheelCircumferenceMeters: this.devices.get(id)?.wheelCircumferenceMeters,
      selectedMetrics: this.roles(id),
      batteryPercent:
        connection.state === "connected"
          ? this.devices.get(id)?.batteryPercent
          : null,
      trainerCapabilities:
        connection.state === "connected"
          ? this.devices.get(id)?.trainerCapabilities
          : undefined,
      trainerDistanceMeters: connection.latest()
        ? this.devices.get(id)?.trainerDistanceMeters
        : null,
    }));
  }
  private serialize(action: () => Promise<void>) {
    const operation = this.serial.catch(() => {}).then(action);
    this.serial = operation;
    return operation;
  }
  select(selections: SensorSelections) {
    return this.serialize(async () => {
      const previousSources = new Set(Object.values(this.selections));
      for (const metric of Object.keys(selections) as SensorMetric[]) {
        const id = selections[metric];
        if (
          id !== null &&
          !this.devices.get(id)?.source.metrics.includes(metric)
        )
          throw new Error(
            "That sensor does not advertise the selected measurement.",
          );
      }
      for (const metric of Object.keys(selections) as SensorMetric[]) {
        if (this.selections[metric] !== selections[metric]) {
          const previous = this.selections[metric],
            next = selections[metric];
          if (previous) this.tokens.set(previous, ++this.token);
          if (next) this.tokens.set(next, ++this.token);
        }
      }
      this.selections = { ...selections };
      this.changed();
      for (const id of previousSources)
        if (id && !this.roles(id).length) await this.detach(id);
    });
  }
  connect(id: string, { allowUnassigned = false } = {}) {
    this.cancelReconnect(id);
    return this.serialize(async () => {
      this.cancelReconnect(id);
      try {
        await this.attach(id, allowUnassigned);
      } catch (error) {
        if (!this.canRetry(id, error) || !this.scheduleReconnect(id, 0))
          throw error;
      }
    });
  }
  remove(id: string) {
    this.cancelReconnect(id);
    return this.serialize(async () => {
      try {
        await this.detach(id);
      } finally {
        this.devices.delete(id);
        this.connections.delete(id);
        this.tokens.delete(id);
        for (const metric of this.roles(id)) this.selections[metric] = null;
        this.changed();
      }
    });
  }
  private async attach(id: string, allowUnassigned = false) {
    const device = this.devices.get(id),
      connection = this.connections.get(id);
    if (!device || !connection)
      throw new Error("This sensor is no longer available.");
    if (!allowUnassigned && !this.roles(id).length)
      throw new Error(
        "Assign a measurement role before connecting this sensor.",
      );
    if (connection.state === "connected") return;
    this.tokens.set(id, ++this.token);
    const release = await this.reserve(device.source);
    this.leases.set(id, release);
    try {
      await connection.connect(device);
    } catch (error) {
      this.release(id);
      throw error;
    }
  }
  private canRetry(id: string, error: unknown) {
    return (
      this.devices.get(id)?.reconnect?.shouldRetry(error) ||
      (this.reconnectWhile?.() && error instanceof SensorInUseError)
    );
  }
  private scheduleReconnect(
    id: string,
    attempt: number,
    allowUnassigned = false,
  ) {
    const watching = this.reconnectWhile?.();
    const policy = this.devices.get(id)?.reconnect;
    if (
      watching === false ||
      (!policy && !watching) ||
      (!allowUnassigned && !this.roles(id).length)
    )
      return false;
    const delays = policy?.delaysMilliseconds ?? defaultRetryDelays;
    const delay = delays[attempt] ?? (watching ? delays.at(-1) : undefined);
    if (delay === undefined) return false;
    const timer = setTimeout(() => {
      void this.serialize(async () => {
        if (this.retries.get(id) !== timer) return;
        try {
          if (this.reconnectWhile?.() === false) return;
          await this.attach(id, allowUnassigned);
        } catch (error) {
          if (this.retries.get(id) === timer && this.canRetry(id, error))
            this.scheduleReconnect(id, attempt + 1, allowUnassigned);
        } finally {
          if (this.retries.get(id) === timer) this.retries.delete(id);
          this.changed();
        }
      });
    }, delay);
    this.retries.set(id, timer);
    this.changed();
    return true;
  }
  stopAutomaticReconnect() {
    if (!this.retries.size) return;
    for (const id of this.retries.keys()) this.cancelReconnect(id);
    this.changed();
  }
  private cancelReconnect(id: string) {
    clearTimeout(this.retries.get(id));
    this.retries.delete(id);
  }
  private release(id: string) {
    this.leases.get(id)?.();
    this.leases.delete(id);
  }
  private async detach(id: string) {
    this.cancelReconnect(id);
    this.tokens.set(id, ++this.token);
    try {
      await this.connections.get(id)?.disconnect();
    } finally {
      this.release(id);
    }
  }
  disconnect(id: string) {
    this.cancelReconnect(id);
    return this.serialize(() => this.detach(id));
  }
  disconnectAll() {
    for (const id of this.retries.keys()) this.cancelReconnect(id);
    return this.serialize(async () => {
      const errors: string[] = [];
      for (const id of this.devices.keys()) {
        try {
          await this.detach(id);
        } catch (error) {
          errors.push((error as Error).message);
        }
      }
      if (errors.length) throw new Error(errors.join(" "));
    });
  }
}
