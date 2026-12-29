import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  fetchLibraryItem,
  LibraryError,
  libraryKey,
  publishWorkout,
  unpublishWorkout,
  type LibraryItem,
} from '../../api/library'
import { useSession } from '../account/SessionProvider'
import { useProfile } from '../profile/ProfileProvider'
import { riderName } from '../profile/profileDraft'
import { MiniProfile } from './WorkoutProfile'
import { Dialog } from '../../components/Dialog'
import { Button } from '../../components/Button'

export function PublishReview({
  items,
  close,
  onPublished,
}: {
  items: LibraryItem[]
  close: () => void
  onPublished?: (publishedIds: string[]) => void
}) {
  const { session } = useSession()
  const { profile } = useProfile()
  const client = useQueryClient()
  const [reviewed, setReviewed] = useState(items)
  const [results, setResults] = useState<
    Record<string, { error: string | null; changed?: boolean }>
  >({})
  const [pending, setPending] = useState(false)
  const name = riderName(profile.values) || 'CoreGrind rider'
  const remaining = reviewed.filter(
    (item) => results[item.id]?.error !== null && !results[item.id]?.changed,
  )
  const changed = reviewed.filter((item) => results[item.id]?.changed)

  async function reloadChanged() {
    setPending(true)
    for (const item of changed) {
      try {
        const updated = await fetchLibraryItem(item.id)
        setReviewed((current) =>
          current.map((candidate) =>
            candidate.id === item.id ? updated : candidate,
          ),
        )
        setResults((current) => {
          const next = { ...current }
          delete next[item.id]
          return next
        })
      } catch (error) {
        setResults((current) => ({
          ...current,
          [item.id]: { error: (error as Error).message, changed: true },
        }))
      }
    }
    setPending(false)
  }

  async function publish() {
    if (!session || pending) return
    setPending(true)
    const publishedIds: string[] = []
    for (const item of remaining) {
      try {
        await publishWorkout(item, session.id)
        setResults((current) => ({ ...current, [item.id]: { error: null } }))
        publishedIds.push(item.id)
      } catch (error) {
        setResults((current) => ({
          ...current,
          [item.id]: {
            error: (error as Error).message,
            changed: error instanceof LibraryError && error.status === 409,
          },
        }))
      }
    }
    await client.invalidateQueries({ queryKey: libraryKey })
    onPublished?.(publishedIds)
    setPending(false)
  }

  return (
    <Dialog
      title={
        items.length === 1 ? 'Publish workout?' : 'Publish selected workouts?'
      }
      size="medium"
      onClose={() => {
        if (!pending) close()
      }}
    >
      <p>
        Signed-in riders can find and copy these workouts. Existing copies
        remain available if you unpublish.
      </p>
      <p>Share only workouts you created or have permission to redistribute.</p>
      <p>
        {profile.values.accountVisibility && profile.values.accountVisibility !== 'public' ? (
          <>
            Community will credit these workouts to <strong>Anonymous rider</strong>.
          </>
        ) : (
          <>
            Community will show your name, <strong>{name}</strong>, and your current
            profile photo if you have one.
          </>
        )}
      </p>
      <ul className="workout-publish-review">
        {reviewed.map((item) => (
          <li key={item.id}>
            <strong>{item.name}</strong>
            <MiniProfile
              document={item.document}
              ftp={profile.values.ftpWatts}
            />
            {item.document.description && <p>{item.document.description}</p>}
            {!!item.document.tags?.length && (
              <p>{item.document.tags.join(', ')}</p>
            )}
            {results[item.id] && (
              <p role="status">{results[item.id].error ?? 'Published'}</p>
            )}
          </li>
        ))}
      </ul>
      <div className="button-row">
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={close}
        >
          {remaining.length ? 'Cancel' : 'Close'}
        </Button>
        {!!changed.length && (
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => void reloadChanged()}
          >
            Review changed workouts
          </Button>
        )}
        {!!remaining.length && (
          <Button
            type="button"
            variant="primary"
            disabled={pending}
            onClick={() => void publish()}
          >
            {pending
              ? 'Publishing…'
              : Object.keys(results).length
                ? 'Retry failed'
                : 'Publish'}
          </Button>
        )}
      </div>
    </Dialog>
  )
}

export function UnpublishReview({
  item,
  close,
  onUnpublished,
}: {
  item: LibraryItem
  close: () => void
  onUnpublished: () => void
}) {
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')
  const { session } = useSession()
  const client = useQueryClient()

  async function unpublish() {
    if (!session || pending) return
    setPending(true)
    setFeedback('')
    try {
      await unpublishWorkout(item.id, session.id)
      await client.invalidateQueries({ queryKey: libraryKey })
      onUnpublished()
      close()
    } catch (error) {
      setFeedback((error as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      title="Unpublish workout?"
      size="small"
      onClose={() => {
        if (!pending) close()
      }}
    >
      <p>
        Riders will lose access to this listing and share link. Existing
        copies and rides will stay available.
      </p>
      {feedback && <p className="studio-error" role="alert">{feedback}</p>}
      <div className="button-row">
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={close}
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="danger"
          confirm
          disabled={pending}
          onClick={() => void unpublish()}
        >
          {pending ? 'Unpublishing…' : 'Unpublish workout'}
        </Button>
      </div>
    </Dialog>
  )
}
