import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AccountAvatar } from '../account/AccountAvatar'
import { accountInitials } from '../account/avatarPresentation'
import { useFriendAction, useFriends } from './friendQueries'
import type { SocialPerson } from './friendQueries'
import './social.css'

export function FriendRequestPage() {
  const { requestId } = useParams()
  const list = useFriends()
  const action = useFriendAction()
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const [result, setResult] = useState<'accepted' | 'declined'>()
  const request = list.data?.incoming.find((person) => person.requestId === requestId)
  const friend = list.data?.friends.find((person) => person.requestId === requestId)

  useEffect(() => {
    if (result || friend) resultHeading.current?.focus()
  }, [result, friend])

  const message = result === 'accepted'
    ? 'Friend request accepted.'
    : result === 'declined'
      ? 'Friend request declined.'
      : friend
        ? `You and ${friend.displayName} are already friends.`
        : undefined

  return (
    <main className="social social-request">
      <h1>Friend request</h1>
      <section className="social__panel" aria-labelledby="friend-request-heading">
        <h2 id="friend-request-heading" tabIndex={-1} ref={resultHeading} role={message ? 'status' : undefined}>
          {message ?? 'Friend request'}
        </h2>
        {list.isPending && <p role="status">Loading friend request…</p>}
        {list.isError && (
          <div role="alert">
            <p>Couldn’t load this friend request.</p>
            <button type="button" className="secondary-button" onClick={() => void list.refetch()}>
              Try again
            </button>
          </div>
        )}
        {action.isError && <p role="alert">{action.error.message}</p>}
        {!list.isPending && !list.isError && !message && request && (
          <RequestDetails
            person={request}
            disabled={action.isPending}
            onDecision={(decision) => action.mutate(
              { action: decision, id: request.requestId! },
              { onSuccess: () => setResult(decision === 'accept' ? 'accepted' : 'declined') },
            )}
          />
        )}
        {!list.isPending && !list.isError && !message && !request && (
          <p role="status">This request is no longer available, or it was sent to a different account.</p>
        )}
        <Link className="social-request__back" to="/social">Go to Social</Link>
      </section>
    </main>
  )
}

function RequestDetails({
  person,
  disabled,
  onDecision,
}: {
  person: SocialPerson
  disabled: boolean
  onDecision: (decision: 'accept' | 'decline') => void
}) {
  return (
    <div className="social-request__details">
      <div className="social-request__sender">
        <AccountAvatar
          key={person.avatarVersion}
          initials={accountInitials(person.displayName)}
          imagePath={person.avatarVersion
            ? `/api/v1/account/social/people/${encodeURIComponent(person.id)}/avatar/${person.avatarVersion}`
            : undefined}
        />
        <span><strong>{person.displayName}</strong> sent you a friend request.</span>
      </div>
      <div className="social-request__actions">
        <button type="button" className="primary-button" disabled={disabled} onClick={() => onDecision('accept')}>
          Accept
        </button>
        <button type="button" className="secondary-button" disabled={disabled} onClick={() => onDecision('decline')}>
          Decline
        </button>
      </div>
    </div>
  )
}
