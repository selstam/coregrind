import { PageBreadcrumb } from '../../components/PageBreadcrumb'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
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
import { LibraryNavigation, type BrowseReturn } from './LibraryBrowseLayout'
import { Status } from './StudioShared'
import { WorkoutPreview } from './WorkoutPreview'
import { copyCommunityLink } from './communityLink'
import { HubBadge, HubWorkoutNotice, isUnlistedRevision } from './HubWorkout'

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
      navigate(context?.returnTo ?? '/library?tab=community', {
        state: context,
        replace: Boolean(context?.returnTo),
      })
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

  const item = query.data
  const title = item && !query.error ? item.name : 'Community workout'
  const savedWorkoutId = item?.ownedWorkoutId ?? item?.copyId
  const canRide =
    !runtime.busy &&
    !runtime.record &&
    sessionRuntime.deviceManagementVersion === 2
  return (
    <article className="workout-detail">
      <PageBreadcrumb
        current={title}
        parent={{ label: 'Community', to: '/library?tab=community' }}
      />
      <header className="studio-heading studio-heading--page">
        <h1>{title}</h1>
        <div className="studio-actions">
          {item && !query.error && (
            <button
              type="button"
              className="secondary-button"
              onClick={async () =>
                setShareFeedback({
                  id: item.id,
                  text: await copyCommunityLink(item.id),
                })
              }
            >
              Share
            </button>
          )}
          <Link
            className="secondary-button"
            to={context?.returnTo ?? '/library?tab=community'}
            state={context}
            replace={Boolean(context?.returnTo)}
          >
            Close ×
          </Link>
        </div>
      </header>
      <LibraryNavigation detailSection="community" />
      {item && !query.error && shareFeedback?.id === item.id && (
        <p role="status" className="community-feedback">
          {shareFeedback.text}
        </p>
      )}
      {query.error || !item ? (
        <Status
          error={query.error}
          retry={
            query.error instanceof LibraryError && query.error.status === 404
              ? undefined
              : () => void query.refetch()
          }
        />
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
              <Link className="primary-button" to="/training">
                Return to current session
              </Link>
            ) : (
              <button
                type="button"
                className="primary-button community-ride-button"
                disabled={pending || !canRide}
                onClick={() => void openWorkout(true)}
              >
                Ride
              </button>
            )}
            {savedWorkoutId ? (
              <Link
                className="secondary-button"
                to={`/library/${savedWorkoutId}`}
              >
                Open in My Library
              </Link>
            ) : (
              <button
                type="button"
                className="secondary-button"
                disabled={pending}
                onClick={() => void openWorkout(false)}
              >
                Save in My Library
              </button>
            )}
          </div>}
          {pending && <p role="status">Working…</p>}
          {feedback && <p role={failed ? 'alert' : 'status'}>{feedback}</p>}
        </>
      )}
    </article>
  )
}
