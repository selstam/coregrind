import { HubConnectionBuilder } from '@microsoft/signalr'

export const liveStaleMilliseconds = 8000

export function liveConnection() {
  return new HubConnectionBuilder()
    .withUrl('/api/v1/social/live')
    .withAutomaticReconnect([0, 1000, 2000, 5000])
    .build()
}
