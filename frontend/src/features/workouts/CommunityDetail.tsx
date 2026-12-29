import { PageHeader } from '../../components/PageHeader'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  copyCommunityWorkout,
  fetchCommunityWorkout,
  fetchLibraryItem,
  LibraryError,
  libraryKey,
} from '../../api/library'
import { useSession } from '../account/SessionProvider'
import { useProfile } from '../profile/ProfileProvider'
import { prepareWorkout } from '../training/prepareWorkout'
import { sessionRuntime } from '../training/runtime'
import { CommunityCreator } from './WorkoutBrowse'
import { libraryParent, type BrowseReturn } from './browseReturn'
import { LibraryNavigation } from './LibraryBrowseLayout'
import { WorkoutPreview } from './WorkoutPreview'
import { copyCommunityLink } from './communityLink'
import { HubBadge, HubWorkoutNotice, isUnlistedRevision } from './HubWorkout'
import { Button, ButtonLink } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'

export function CommunityDetail() {
  const { id } = useParams()
  // Calendar entries open the exact Hub revision they pin.
  const version = Number(useSearchParams()[0].get('version')) || undefined
  const { session } = useSession()
  const { profile } = useProfile()
  const navigate = useNavigate()
  const location = useLocation()
  const client = useQueryClient()
  const [feedback, setFeedback] = useState('')
  const [shareFeedback, setShareFeedback] = useState<{
    id: string
    text: string
  }>()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const action = useRef(false)
  const mounted = useRef(false)
  const context = location.state as BrowseReturn | null
  const runtime = useSyncExternalStore(
    sessionRuntime.subscribe,
    sessionRuntime.getSnapshot,
  )
  const queryKey = [...libraryKey, 'community-detail', id, version]
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchCommunityWorkout(id!, signal, version),
    retry: false,
  })

  useEffect(() => {
    mounted.current = true
    const handleClose = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') return
      event.preventDefault()
      const { to, state, replace } = libraryParent('community', context)
      navigate(to, { state, replace })
    }
    document.addEventListener('keydown', handleClose)
    return () => {
      mounted.current = false
      document.removeEventListener('keydown', handleClose)
    }
  }, [context, navigate])

  async function openWorkout(ride: boolean) {
    if (!session || !query.data || action.current) return
    action.current = true
    setPending(true)
    setFeedback('')
    setFailed(false)
    let saved = false
    try {
      const { item, created } = query.data.ownedWorkoutId
        ? {
            item: await fetchLibraryItem(query.data.ownedWorkoutId),
            created: false,
          }
        : await copyCommunityWorkout(query.data, session.id)
      saved = created
      if (!query.data.ownedWorkoutId)
        void client.invalidateQueries({ queryKey: libraryKey })
      if (!mounted.current) return
      if (ride) {
        await prepareWorkout(
          session.id,
          item.document,
          item.id,
          item.revision,
          profile.values,
        )
        if (mounted.current) {
          sessionRuntime.setCadenceStartArmed(true)
          navigate('/training', {
            state: created
              ? {
                  communityCopySaved: {
                    sessionId: sessionRuntime.getSnapshot().record?.id,
                    expiresAt: Date.now() + 5000,
                  },
                }
              : null,
          })
        }
      } else {
        setFeedback(`Saved to My Library as “${item.name}”.`)
      }
    } catch (error) {
      if (!mounted.current) return
      setFailed(true)
      setFeedback(
        (saved ? 'Saved to My Library. ' : '') + (error as Error).message,
      )
      if (
        error instanceof LibraryError &&
        (error.status === 404 || error.code === 'publicationChanged')
      )
        await query.refetch()
    } finally {
      action.current = false
      if (mounted.current) setPending(false)
    }
  }

  const parent = libraryParent('community', context)
  const item = query.data
  const title = item && !query.error ? item.name : 'Community workout'
  const savedWorkoutId = item?.ownedWorkoutId ?? item?.copyId
  const canRide =
    !runtime.busy &&
    !runtime.record &&
    sessionRuntime.deviceManagementVersion === 2
  return (
    <article className="workout-detail">
      <PageHeader
        title={title}
        parent={parent}
        actions={
          item && !query.error && (
            <Button
              type="button"
              variant="secondary"
              onClick={async () =>
                setShareFeedback({
                  id: item.id,
                  text: await copyCommunityLink(item.id),
                })
              }
            >
              Share
            </Button>
          )
        }
      />
      <LibraryNavigation detailSection="community" />
      {item && !query.error && shareFeedback?.id === item.id && (
        <p role="status" className="community-feedback">
          {shareFeedback.text}
        </p>
      )}
      {query.error instanceof LibraryError && query.error.status === 404 ? (
        <StateMessage
          kind="empty"
          title="This workout is unavailable"
          message="It is no longer published, or the link is wrong."
          action={
            <ButtonLink
              variant="secondary"
              to={parent.to}
              state={parent.state}
              replace={parent.replace}
            >
              Browse community workouts
            </ButtonLink>
          }
        />
      ) : query.error ? (
        <StateMessage
          kind="error"
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : !item ? (
        <StateMessage kind="loading" message="Loading community workout…" />
      ) : (
        <>
          <p>
            <CommunityCreator item={item} />
            {item.hub && <> <HubBadge /></>}
          </p>
          {item.hub && <HubWorkoutNotice id={item.id} hub={item.hub} />}
          {!!item.document.tags?.length && (
            <p className="studio-muted">{item.document.tags.join(', ')}</p>
          )}
          <WorkoutPreview
            key={item.revisionId}
            document={item.document}
            ftp={profile.values.ftpWatts}
          />
          {!(item.hub && isUnlistedRevision(item.hub)) && <div className="studio-actions">
            {runtime.record ? (
              <ButtonLink variant="primary" size="large" to="/training">
                Return to current session
              </ButtonLink>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="large"
                disabled={pending || !canRide}
                onClick={() => void openWorkout(true)}
              >
                Ride
              </Button>
            )}
            {savedWorkoutId ? (
              <ButtonLink
                variant="secondary"
                size="large"
                to={`/library/${savedWorkoutId}`}
              >
                Open in My Library
              </ButtonLink>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="large"
                disabled={pending}
                onClick={() => void openWorkout(false)}
              >
                Save in My Library
              </Button>
            )}
          </div>}
          {pending && <p role="status">Working…</p>}
          {feedback && <p role={failed ? 'alert' : 'status'}>{feedback}</p>}
        </>
      )}
    </article>
  )
}
