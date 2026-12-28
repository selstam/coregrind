declare const __COREGRIND_BUILD__: {
  version: string
  buildId: string
  commitSha: string | null
}

export const buildInfo = __COREGRIND_BUILD__
