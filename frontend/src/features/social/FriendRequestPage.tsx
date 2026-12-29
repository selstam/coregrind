import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { AccountAvatar } from '../account/AccountAvatar'
import { accountInitials } from '../account/avatarPresentation'
import { useFriendAction, useFriends } from './friendQueries'
import type { SocialPerson } from './friendQueries'
import { Button, ButtonLink } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'
import { PageHeader } from '../../components/PageHeader'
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
    <div className="social social-request">
      <PageHeader title="Friend request" titleId="friend-request-title" parent={{ label: 'Social', to: '/social' }} />
      <section className="social__panel" aria-labelledby={message ? 'friend-request-heading' : 'friend-request-title'}>
        {message && (
          <h2 id="friend-request-heading" tabIndex={-1} ref={resultHeading} role="status">{message}</h2>
        )}
        {list.isPending && <StateMessage kind="loading" inset message="Loading friend request…" />}
        {list.isError && (
          <StateMessage kind="error" inset error="Couldn’t load this friend request." onRetry={() => void list.refetch()} />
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
          <StateMessage kind="empty" inset title="Request unavailable"
            message="This request is no longer available, or it was sent to a different account."
            action={<ButtonLink variant="secondary" to="/social">Go to Social</ButtonLink>} />
        )}
        {message && <ButtonLink variant="secondary" to="/social">Go to Social</ButtonLink>}
      </section>
    </div>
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
        <Button type="button" variant="primary" disabled={disabled} onClick={() => onDecision('accept')}>
          Accept
        </Button>
        <Button type="button" variant="secondary" disabled={disabled} onClick={() => onDecision('decline')}>
          Decline
        </Button>
      </div>
    </div>
  )
}
