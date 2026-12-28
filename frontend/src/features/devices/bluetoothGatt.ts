export interface GattCharacteristic extends EventTarget {
  readonly value?: DataView
  readonly properties: {
    readonly notify: boolean
    readonly read?: boolean
    readonly indicate?: boolean
    readonly write?: boolean
  }
  startNotifications(): Promise<GattCharacteristic>
  readValue?(): Promise<DataView>
  writeValueWithResponse?(value: Uint8Array<ArrayBuffer>): Promise<void>
}

export interface GattService {
  getCharacteristic(uuid: string | number): Promise<GattCharacteristic>
}

export interface GattServer {
  readonly connected: boolean
  connect(): Promise<GattServer>
  disconnect(): void
  getPrimaryService(uuid: string | number): Promise<GattService>
}

export function bluetoothErrorType(error: unknown) {
  const name = error instanceof DOMException ? error.name : ''
  switch (name) {
    case 'NetworkError':
    case 'NotFoundError':
    case 'NotAllowedError':
    case 'SecurityError':
    case 'NotSupportedError':
    case 'InvalidStateError':
    case 'AbortError':
      return name
    default:
      return 'Other'
  }
}

export async function optionalGatt<T>(operation: Promise<T>) {
  try {
    return await operation
  } catch (error) {
    if (
      error instanceof DOMException &&
      ['NotFoundError', 'SecurityError', 'NotSupportedError'].includes(
        error.name,
      )
    )
      return null
    throw error
  }
}
