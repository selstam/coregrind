import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AccountAvatar } from '../account/AccountAvatar'
import { accountInitials } from '../account/avatarPresentation'
import {
  useFriendAction,
  useFriends,
  usePeopleSearch,
  type SocialPerson,
} from './friendQueries'
import { Button, ButtonLink } from '../../components/Button'
import { SearchField } from '../../components/SearchField'
import { StateMessage } from '../../components/StateMessage'
import { PageHeader } from '../../components/PageHeader'
import { Dialog } from '../../components/Dialog'
import './social.css'
import { Check } from 'lucide-react'
import { ActionMenu } from '../../components/ActionMenu'
import { Icon } from '../../components/Icon'

function PersonRow({
  person,
  children,
}: {
  person: SocialPerson
  children?: ReactNode
}) {
  return (
    <li className="social-person">
      <AccountAvatar
        key={person.avatarVersion}
        initials={accountInitials(person.displayName)}
        imagePath={
          person.avatarVersion
            ? `/api/v1/account/social/people/${encodeURIComponent(person.id)}/avatar/${person.avatarVersion}`
            : undefined
        }
      />
      <strong>{person.displayName}</strong>
      {children && <div className="social-person__actions">{children}</div>}
    </li>
  )
}

function FriendActions({
  name,
  disabled,
  onUnfriend,
}: {
  name: string
  disabled: boolean
  onUnfriend: () => void
}) {
  const [confirming, setConfirming] = useState(false)

  return (
    <>
      <ActionMenu
        label={`Actions for ${name}`}
        items={[
          {
            label: 'Unfriend',
            danger: true,
            disabled,
            onSelect: () => setConfirming(true),
          },
        ]}
      />
      {confirming && (
        <Dialog
          title={`Unfriend ${name}?`}
          size="small"
          onClose={() => setConfirming(false)}
        >
          <p>This removes {name} from your friends.</p>
          <div className="button-row">
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              confirm
              disabled={disabled}
              onClick={() => {
                setConfirming(false)
                onUnfriend()
              }}
            >
              Unfriend
            </Button>
          </div>
        </Dialog>
      )}
    </>
  )
}

export function FriendsPanel({
  restoreFocus,
  focusRequests,
}: {
  restoreFocus: boolean
  focusRequests: boolean
}) {
  const list = useFriends()
  const outgoing = list.data?.outgoing ?? []
  const action = useFriendAction()
  const findPeople = useRef<HTMLAnchorElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (focusRequests) heading.current?.focus()
    else if (restoreFocus) findPeople.current?.focus()
  }, [focusRequests, restoreFocus])

  return (
    <section
      className="social__panel social-friends"
      aria-labelledby="social-friends"
    >
      <div className="social-friends__header">
        <h2 id="social-friends" tabIndex={-1} ref={heading}>
          Friends
        </h2>
        <ButtonLink ref={findPeople} variant="secondary" to="/social/people">
          Find people
        </ButtonLink>
      </div>
      {list.isPending && (
        <StateMessage kind="loading" inset message="Loading friends…" />
      )}
      {list.isError && (
        <StateMessage
          kind="error"
          inset
          error="Couldn’t load friends."
          onRetry={() => void list.refetch()}
        />
      )}
      {action.isError && <p role="alert">{action.error.message}</p>}
      {!!list.data?.incoming.length && (
        <>
          <h3 id="social-incoming-requests">Incoming requests</h3>
          <ul
            className="social-people"
            aria-labelledby="social-incoming-requests"
          >
            {list.data.incoming.map((person) => (
              <PersonRow key={person.id} person={person}>
                {person.requestId &&
                  (['accept', 'decline'] as const).map((decision) => (
                    <Button
                      key={decision}
                      type="button"
                      variant={
                        decision === 'accept'
                          ? 'primary'
                          : 'secondary'
                      }
                      aria-label={`${decision === 'accept' ? 'Accept' : 'Decline'} request from ${person.displayName}`}
                      disabled={action.isPending}
                      onClick={() =>
                        action.mutate(
                          { action: decision, id: person.requestId! },
                          {
                            onSuccess: () =>
                              heading.current?.focus({ preventScroll: true }),
                          },
                        )
                      }
                    >
                      {decision === 'accept' ? 'Accept' : 'Decline'}
                    </Button>
                  ))}
              </PersonRow>
            ))}
          </ul>
        </>
      )}
      {outgoing.length > 0 && (
        <>
          <h3 id="social-outgoing-requests">Sent requests</h3>
          <ul
            className="social-people"
            aria-labelledby="social-outgoing-requests"
          >
            {outgoing.map((person) => (
              <PersonRow key={person.id} person={person}>
                {person.requestId && (
                  <Button
                    type="button"
                    variant="secondary"
                    aria-label={`Cancel request to ${person.displayName}`}
                    disabled={action.isPending}
                    onClick={() =>
                      action.mutate(
                        { action: 'cancel', id: person.requestId! },
                        {
                          onSuccess: () =>
                            heading.current?.focus({ preventScroll: true }),
                        },
                      )
                    }
                  >
                    Cancel request
                  </Button>
                )}
              </PersonRow>
            ))}
          </ul>
        </>
      )}
      {!!list.data?.friends.length && (
        <ul
          className="social-people social-friends__accepted"
          aria-label="Friends"
        >
          {list.data.friends.map((person) => (
            <PersonRow key={person.id} person={person}>
              {person.requestId && (
                <FriendActions
                  name={person.displayName}
                  disabled={action.isPending}
                  onUnfriend={() =>
                    action.mutate(
                      { action: 'remove', id: person.requestId! },
                      {
                        onSuccess: () =>
                          heading.current?.focus({ preventScroll: true }),
                      },
                    )
                  }
                />
              )}
            </PersonRow>
          ))}
        </ul>
      )}
      {list.isSuccess &&
        !list.data.incoming.length &&
        !outgoing.length &&
        !list.data.friends.length && (
          <StateMessage
            kind="empty"
            inset
            headingLevel={3}
            title="No friends yet"
            message="Use Find people to add your first friend."
          />
        )}
    </section>
  )
}

export function FindPeoplePage() {
  const [query, setQuery] = useState('')
  const [term, setTerm] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const trimmed = query.trim()
  const settled = trimmed.length >= 2 && trimmed === term
  const results = usePeopleSearch(settled ? term : '')
  const action = useFriendAction()
  const clear = () => {
    setQuery('')
    action.reset()
    field.current?.focus()
  }

  useEffect(() => {
    heading.current?.focus()
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(trimmed), 250)
    return () => window.clearTimeout(timer)
  }, [trimmed])

  return (
    <div className="social social-search">
      <PageHeader
        title="Find people"
        titleRef={heading}
        parent={{
          label: 'Social',
          to: '/social',
          state: { focusFindPeople: true },
        }}
      />
      <SearchField
        ref={field}
        label="Search by display name"
        autoComplete="off"
        value={query}
        maxLength={80}
        onChange={(value) => {
          setQuery(value)
          action.reset()
        }}
      />
      {trimmed.length < 2 && (
        <p role="status">Enter at least two characters to find riders.</p>
      )}
      {trimmed.length >= 2 && (!settled || results.isPending) && (
        <StateMessage kind="loading" message="Searching for riders…" />
      )}
      {results.isError && (
        <StateMessage
          kind="error"
          error="Couldn’t search for riders."
          onRetry={() => void results.refetch()}
        />
      )}
      {action.isError && <p role="alert">{action.error.message}</p>}
      {settled &&
        results.isSuccess &&
        (results.data.length ? (
          <ul
            className="social__panel social-people social-search__results"
            aria-label="People search results"
          >
            {results.data.map((person) => (
              <PersonRow key={person.id} person={person}>
                {person.relationship === 'none' && (
                  <Button
                    type="button"
                    variant="secondary"
                    aria-label={`Add friend ${person.displayName}`}
                    disabled={action.isPending}
                    onClick={() =>
                      action.mutate({ action: 'send', id: person.id })
                    }
                  >
                    Add friend
                  </Button>
                )}
                {person.relationship === 'outgoing' && (
                  <span className="social-person__status">Request sent</span>
                )}
                {person.relationship === 'friends' && (
                  <span className="social-person__friends">
                    <Icon icon={Check} size="small" />
                    Friends
                  </span>
                )}
                {person.relationship === 'incoming' && (
                  <Link to="/social#social-friends">Request received</Link>
                )}
              </PersonRow>
            ))}
          </ul>
        ) : (
          <StateMessage
            kind="empty"
            title="No riders found"
            message="Check the spelling, or try another name."
            action={
              <Button type="button" variant="secondary" onClick={clear}>
                Clear search
              </Button>
            }
          />
        ))}
    </div>
  )
}
