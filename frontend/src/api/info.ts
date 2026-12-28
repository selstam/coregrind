export interface ApplicationInfo {
  name: string
  version: string
  environment: string
  buildId: string
  commitSha: string | null
}

export async function fetchApplicationInfo(): Promise<ApplicationInfo> {
  const response = await fetch('/api/v1/info', { cache: 'no-store' })
  if (!response.ok) {
    throw new Error(`Backend returned ${response.status}`)
  }
  return response.json() as Promise<ApplicationInfo>
}
