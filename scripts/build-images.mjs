import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// With --push, both images are also tagged with the plain version and pushed.
const push = process.argv.includes('--push')
const root = new URL('../', import.meta.url)
const cwd = fileURLToPath(root)
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
if (git('status', '--porcelain', '--untracked-files=normal')) {
  process.stderr.write('Commit the source changes before building release images.\n')
  process.exit(1)
}

const version = readFileSync(new URL('VERSION', root), 'utf8').trim()
const commitSha = git('rev-parse', 'HEAD')
const buildId = `${version}-${commitSha}`
if (!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(version) ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commitSha) || buildId.length > 128) {
  process.stderr.write('VERSION and the Git commit must form a valid Docker image tag.\n')
  process.exit(1)
}

const registry = process.env.COREGRIND_REGISTRY_PATH?.trim() || 'ghcr.io/selstam/coregrind'
const docker = (...args) => {
  const result = spawnSync('docker', args, { cwd, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
for (const [component, dockerfile] of [
  ['frontend', 'frontend/Dockerfile'],
  ['backend', 'backend/src/CoreGrind.Api/Dockerfile'],
]) {
  const image = `${registry}/${component}:${buildId}`
  docker(
    'build',
    '--file', dockerfile,
    '--build-arg', `COREGRIND_COMMIT_SHA=${commitSha}`,
    '--label', `org.opencontainers.image.version=${version}`,
    '--label', `org.opencontainers.image.revision=${commitSha}`,
    '--label', `org.coregrind.build-id=${buildId}`,
    '--label', 'org.opencontainers.image.source=https://github.com/selstam/coregrind',
    '--label', 'org.opencontainers.image.licenses=AGPL-3.0-only',
    '--tag', image,
    '.',
  )
}
if (push) {
  for (const component of ['frontend', 'backend']) {
    docker('tag', `${registry}/${component}:${buildId}`, `${registry}/${component}:${version}`)
    docker('push', `${registry}/${component}:${buildId}`)
    docker('push', `${registry}/${component}:${version}`)
  }
}
process.stdout.write(`\nCOREGRIND_IMAGE_TAG=${buildId}\n`)
