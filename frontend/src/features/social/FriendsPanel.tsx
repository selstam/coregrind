import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AccountAvatar } from '../account/AccountAvatar'
import { accountInitials } from '../account/avatarPresentation'
import {
  useFriendAction,
  useFriends,
  usePeopleSearch,
  type SocialPerson,
} from './friendQueries'
import './social.css'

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
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  return (
    <div
      className="social-friend-actions"
      ref={root}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpen(false)
      }}
      onKeyDown={(event) => {
        if (!open || event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="secondary-button social-friend-actions__trigger"
        aria-label={`Actions for ${name}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <circle cx="10" cy="4" r="1.5" />
          <circle cx="10" cy="10" r="1.5" />
          <circle cx="10" cy="16" r="1.5" />
        </svg>
      </button>
      <div id={panelId} className="social-friend-actions__panel" hidden={!open}>
        <button
          type="button"
          className="social-friend-actions__item"
          disabled={disabled}
          onClick={() => {
            const confirmed = window.confirm(
              `Remove ${name} from your friends?`,
            )
            close()
            if (confirmed) onUnfriend()
          }}
        >
          Unfriend
        </button>
      </div>
    </div>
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
        <Link ref={findPeople} className="secondary-button" to="/social/people">
          Find people
        </Link>
      </div>
      {list.isPending && <p role="status">Loading friends…</p>}
      {list.isError && (
        <p role="alert">
          Couldn’t load friends.{' '}
          <button
            type="button"
            className="secondary-button"
            onClick={() => void list.refetch()}
          >
            Try again
          </button>
        </p>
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
                    <button
                      key={decision}
                      type="button"
                      className={
                        decision === 'accept'
                          ? 'primary-button'
                          : 'secondary-button'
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
                    </button>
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
                  <button
                    type="button"
                    className="secondary-button"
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
                  </button>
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
          <p>Find people to add your first friend.</p>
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

  useEffect(() => {
    heading.current?.focus()
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(trimmed), 250)
    return () => window.clearTimeout(timer)
  }, [trimmed])

  return (
    <div className="social social-search">
      <Link
        to="/social"
        state={{ focusFindPeople: true }}
        className="social-search__back"
      >
        <span aria-hidden="true">← </span>Back to Social
      </Link>
      <h1 ref={heading} tabIndex={-1}>
        Find people
      </h1>
      <div className="social-search__field">
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          aria-hidden="true"
        >
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m15.5 15.5 5 5" />
        </svg>
        <input
          ref={field}
          type="search"
          autoComplete="off"
          aria-label="Search by display name"
          placeholder="Search by display name"
          value={query}
          maxLength={80}
          onChange={(event) => {
            setQuery(event.target.value)
            action.reset()
          }}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQuery('')
              action.reset()
              field.current?.focus()
            }}
          >
            ×
          </button>
        )}
      </div>
      {trimmed.length < 2 && (
        <p role="status">Enter at least two characters to find riders.</p>
      )}
      {trimmed.length >= 2 && (!settled || results.isPending) && (
        <p role="status">Searching for riders…</p>
      )}
      {results.isError && (
        <p role="alert">
          Couldn’t search for riders.{' '}
          <button
            type="button"
            className="secondary-button"
            onClick={() => void results.refetch()}
          >
            Try again
          </button>
        </p>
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
                  <button
                    type="button"
                    className="secondary-button"
                    aria-label={`Add friend ${person.displayName}`}
                    disabled={action.isPending}
                    onClick={() =>
                      action.mutate({ action: 'send', id: person.id })
                    }
                  >
                    Add friend
                  </button>
                )}
                {person.relationship === 'outgoing' && (
                  <span className="social-person__status">Request sent</span>
                )}
                {person.relationship === 'friends' && (
                  <span>
                    <span aria-hidden="true">✓ </span>Friends
                  </span>
                )}
                {person.relationship === 'incoming' && (
                  <Link to="/social#social-friends">Request received</Link>
                )}
              </PersonRow>
            ))}
          </ul>
        ) : (
          <p role="status">No riders found.</p>
        ))}
    </div>
  )
}
