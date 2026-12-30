export interface LatestBuild {
  version: string
  buildId: string
}

/**
 * Reads the build the server hands out now, from the file the frontend build writes. The API's
 * build is not used: its container can be replaced before the frontend's, and reloading then
 * would only load the old frontend again.
 */
export async function fetchLatestBuild(): Promise<LatestBuild> {
  const response = await fetch('/build.json', { cache: 'no-store' })
  if (!response.ok) throw new Error(`Build check returned ${response.status}`)
  const build = (await response.json()) as Partial<LatestBuild> | null
  if (typeof build?.version !== 'string' || typeof build.buildId !== 'string')
    throw new Error('Build check returned an unexpected document')
  return { version: build.version, buildId: build.buildId }
}
