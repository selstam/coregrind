import {
  limits,
  type Issue,
  type WorkoutDocument,
} from '@coregrind/workout-core'
import { accountRequest, AccountError } from './account'
import type { WorkoutFocus } from '../features/workouts/workoutFocus'

export interface LibraryItem {
  id: string
  kind: 'workout' | 'block'
  name: string
  revision: number
  durationSeconds: number
  trainingFocus?: WorkoutFocus | null
  createdAtUtc: string
  updatedAtUtc: string
  deletedAtUtc: string | null
  publicationId?: string | null
  source?: { id: string; name: string } | null
  document: WorkoutDocument
}
/** A CoreGrind Hub revision in Community. Hub publishes its updates; riders copy it to change it. */
export interface HubWorkoutInfo {
  version: number
  /** The revision Community currently lists; null when none is available. */
  latestVersion: number | null
  author: string
  license: string
  retracted: boolean
}

export interface LibraryPage<T = LibraryItem> {
  items: T[]
  total: number
  offset: number
  pageSize: number
}
export class LibraryError extends AccountError {
  issues: Issue[]
  constructor(
    status: number,
    message: string,
    issues: Issue[] = [],
    readonly code?: string,
  ) {
    super(status, message)
    this.issues = issues
  }
}
async function request(
  path: string,
  data?: unknown,
  ownerId?: string,
  token?: string,
  signal?: AbortSignal,
): Promise<Response> {
  if (data !== undefined) {
    if (!ownerId)
      throw new LibraryError(
        409,
        'Return to the original account before saving this work.',
      )
    token ??= await libraryCsrfToken()
  }
  let response: Response
  try {
    response = await fetch(`/api/v1/library/${path}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
      ...(data === undefined
        ? {}
        : {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRF-TOKEN': token!,
              'X-CoreGrind-Owner': ownerId!,
            },
            body: JSON.stringify(data),
          }),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new LibraryError(
      0,
      'Cannot reach the server. Your unsaved work is still here. Try again when connected.',
    )
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      title?: string
      issues?: Issue[]
      code?: string
    } | null
    throw new LibraryError(
      response.status,
      response.status === 401
        ? 'Your session ended. Sign in again with this account to save your draft.'
        : (body?.title ?? 'The library request failed. Try again.'),
      body?.issues,
      body?.code,
    )
  }
  return response
}
async function libraryCsrfToken(): Promise<string> {
  return ((await (await accountRequest('csrf')).json()) as { token: string })
    .token
}
export const libraryKey = ['library'] as const
export type RecentWorkout = Pick<
  LibraryItem,
  'id' | 'name' | 'document' | 'durationSeconds'
> & {
  lastUsedAtUtc: string
  /** Set when the ride used a CoreGrind Hub revision; it opens in Community. */
  hubVersion?: number | null
}
export async function fetchRecentWorkouts(
  signal?: AbortSignal,
): Promise<RecentWorkout[]> {
  return (
    await request('recent-workouts', undefined, undefined, undefined, signal)
  ).json()
}
export async function fetchLibrary(
  kind?: string,
  q = '',
  deleted = false,
  offset = 0,
  tag?: string,
): Promise<LibraryPage> {
  const search = new URLSearchParams({
    q,
    deleted: String(deleted),
    offset: String(offset),
  })
  if (kind) search.set('kind', kind)
  if (tag) search.set('tag', tag)
  return (await request(`?${search}`)).json()
}
export async function fetchWorkoutTags(): Promise<string[]> {
  return (await request('tags')).json()
}
export async function fetchLibraryItem(
  id: string,
  signal?: AbortSignal,
): Promise<LibraryItem> {
  return (await request(id, undefined, undefined, undefined, signal)).json()
}
export async function checkImportFile(importFileHash: string) {
  await request(
    `import-duplicate?${new URLSearchParams({ hash: importFileHash })}`,
  )
}
export async function saveLibrary(
  document: WorkoutDocument,
  id: string | null,
  expectedRevision: number,
  ownerId: string,
  allocateName = false,
  importFileHash?: string,
  options?: { csrfToken?: string; trainingFocus?: WorkoutFocus | null },
): Promise<LibraryItem> {
  if (new TextEncoder().encode(JSON.stringify(document)).length > limits.bytes)
    throw new LibraryError(
      413,
      'Native documents must be at most 256 KiB. Reduce the document size before saving.',
    )
  return (
    await request(
      'save',
      { id, expectedRevision, document, allocateName, importFileHash, trainingFocus: options?.trainingFocus },
      ownerId,
      options?.csrfToken,
    )
  ).json()
}
export async function beginLibraryBatchImport(ownerId: string) {
  const token = await libraryCsrfToken()
  return (document: WorkoutDocument, importFileHash: string) =>
    saveLibrary(document, null, 0, ownerId, true, importFileHash, { csrfToken: token })
}
export async function deleteLibrary(item: LibraryItem, ownerId: string) {
  await request(
    `${item.id}/delete`,
    { expectedRevision: item.revision },
    ownerId,
  )
}
export async function restoreLibrary(
  item: LibraryItem,
  ownerId: string,
): Promise<LibraryItem> {
  return (
    await request(
      `${item.id}/restore`,
      { expectedRevision: item.revision },
      ownerId,
    )
  ).json()
}
export async function suggestName(
  kind: string,
  name: string,
  style = 'import',
): Promise<string> {
  const search = new URLSearchParams({ kind, name, style })
  return ((await (await request(`name?${search}`)).json()) as { name: string })
    .name
}
export function downloadNative(document: WorkoutDocument, text: string) {
  const name =
    Array.from(document.name)
      .slice(0, 100)
      .map((c) =>
        c.codePointAt(0)! < 32 || '<>:"/\\|?*'.includes(c) ? '_' : c,
      )
      .join('')
      .replace(/[. ]+$/g, '') || 'workout'
  const url = URL.createObjectURL(
    new Blob([text], { type: 'application/json;charset=utf-8' }),
  )
  const anchor = globalThis.document.createElement('a')
  anchor.href = url
  const safeName = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(name)
    ? `workout-${name}`
    : name
  anchor.download = `${safeName}${document.documentType === 'workout' ? '.cgw' : '.json'}`
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export interface CommunityWorkout {
  id: string
  revisionId: string
  name: string
  durationSeconds: number
  publishedAtUtc: string
  creatorName: string
  readOnly?: boolean
  avatarVersion: string | null
  ownedWorkoutId: string | null
  copyId: string | null
  /** Set for synced CoreGrind Hub workouts. */
  hub?: HubWorkoutInfo | null
  document: WorkoutDocument
}

export async function fetchWorkoutPage(
  browse: URLSearchParams,
  signal?: AbortSignal,
): Promise<LibraryPage> {
  const params = new URLSearchParams(browse)
  params.set('kind', 'workout')
  return (
    await request(`?${params}`, undefined, undefined, undefined, signal)
  ).json()
}

export async function fetchPrivateWorkoutMatches(
  browse: URLSearchParams,
  signal: AbortSignal,
): Promise<LibraryItem[]> {
  const params = new URLSearchParams(browse)
  const matches: LibraryItem[] = []
  for (let offset = 0; ;) {
    params.set('offset', String(offset))
    const page = await fetchWorkoutPage(params, signal)
    matches.push(...page.items.filter((item) => !item.publicationId))
    offset += page.pageSize
    if (!page.items.length || offset >= page.total) return matches
  }
}

export async function fetchCommunityPage(
  browse: URLSearchParams,
  signal?: AbortSignal,
): Promise<LibraryPage<CommunityWorkout>> {
  return (
    await request(
      `community?${browse}`,
      undefined,
      undefined,
      undefined,
      signal,
    )
  ).json()
}

export async function fetchCommunityTags(): Promise<string[]> {
  return (await request('community/tags')).json()
}

export async function fetchCommunityWorkout(
  id: string,
  signal?: AbortSignal,
  version?: number,
): Promise<CommunityWorkout> {
  const path = version ? `community/${id}?version=${version}` : `community/${id}`
  return (
    await request(path, undefined, undefined, undefined, signal)
  ).json()
}

export async function publishWorkout(
  item: LibraryItem,
  ownerId: string,
): Promise<{ id: string }> {
  return (
    await request(
      `${item.id}/publish`,
      { expectedRevision: item.revision },
      ownerId,
    )
  ).json()
}

export async function unpublishWorkout(
  id: string,
  ownerId: string,
): Promise<void> {
  await request(`${id}/unpublish`, {}, ownerId)
}

export async function copyCommunityWorkout(
  item: CommunityWorkout,
  ownerId: string,
): Promise<{ item: LibraryItem; created: boolean }> {
  const response = await request(
    `community/${item.id}/copy`,
    { revisionId: item.revisionId },
    ownerId,
  )
  return { item: await response.json(), created: response.status === 201 }
}
