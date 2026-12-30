import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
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

const buildId = `${version}-${commitSha ?? 'dev'}`

/** Lets an open tab find out that a newer build has been deployed. */
const buildFile: Plugin = {
  name: 'coregrind-build-file',
  apply: 'build',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'build.json',
      source: JSON.stringify({ version, buildId }),
    })
  },
}

export default defineConfig({
  plugins: [react(), buildFile],
  define: {
    __COREGRIND_RELEASE_NOTES__: JSON.stringify(releaseNotes),
    __COREGRIND_BUILD__: JSON.stringify({
      version,
      buildId,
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
