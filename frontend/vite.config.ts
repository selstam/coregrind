import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readReleaseNotes } from './src/features/changelog/releaseNotes'

const root = new URL('../', import.meta.url)
const version = readFileSync(new URL('VERSION', root), 'utf8').trim()
const releaseNotes = readReleaseNotes(
  readFileSync(new URL('CHANGELOG.md', root), 'utf8'),
)
let revision = process.env.COREGRIND_COMMIT_SHA
if (!revision) {
  try {
    revision = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: fileURLToPath(root),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    // Source archives and unversioned local containers have no Git checkout.
  }
}
const commitSha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(revision ?? '')
  ? revision
  : undefined

export default defineConfig({
  plugins: [react()],
  define: {
    __COREGRIND_RELEASE_NOTES__: JSON.stringify(releaseNotes),
    __COREGRIND_BUILD__: JSON.stringify({
      version,
      buildId: `${version}-${commitSha ?? 'dev'}`,
      commitSha: commitSha ?? null,
    }),
  },
  server: {
    proxy: {
      '/api/v1/social/live': { target: 'http://localhost:5000', ws: true },
      '/api': 'http://localhost:5000',
      '/health': 'http://localhost:5000',
    },
  },
  test: {
    environment: 'node',
  },
})
