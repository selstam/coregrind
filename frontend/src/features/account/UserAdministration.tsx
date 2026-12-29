import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { AccountError, accountRequest, postAccount } from '../../api/account'
import { profileKey } from '../../api/profile'
import { AccountAvatar } from './AccountAvatar'
import { accountAvatarPath, accountInitials } from './avatarPresentation'
import { useSession } from './SessionProvider'
import { Button, ButtonLink } from '../../components/Button'
import { SearchField } from '../../components/SearchField'
import { StateMessage } from '../../components/StateMessage'
import { ArrowDown, ArrowUp, ChevronRight } from 'lucide-react'
import { Icon } from '../../components/Icon'
import { canGoNextUserPage, nextUserSort, type UserSort } from './userSort'

type UserNames = { firstName: string; lastName: string; displayName: string }
type UserFields = UserNames & { email: string }
type UserRow = UserFields & {
  id: string
  profileRevision: number
  setupComplete: boolean
  avatarUrl?: string | null
  lastSignedInAtUtc: string | null
  lastWorkout: { name: string; endedAtUtc: string } | null
}
type UserPage = {
  users: UserRow[]
  hasNextPage: boolean
  totalCount: number
  matchingCount: number
  totalPages: number
}
type UserDetails = { user: UserRow; passwordResetAvailable: boolean }
type BluetoothDebugRide = {
  activityId: string
  name: string | null
  startedAtUtc: string | null
  batches: number
  lastReceivedAtUtc: string
}

const userKey = ['admin-users'] as const
const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})
const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const timeOnly = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
const count = new Intl.NumberFormat()
const fields = [
  { name: 'firstName', label: 'First name', maxLength: 80 },
  { name: 'lastName', label: 'Last name', maxLength: 80 },
  { name: 'displayName', label: 'Display name', maxLength: 80 },
  { name: 'email', label: 'Email address', maxLength: 254 },
] as const

function userName(user: UserRow) {
  return [user.firstName, user.lastName].filter(Boolean).join(' ')
}

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{dateTime.format(new Date(value))}</time>
}

function UserActivity({ user }: { user: UserRow }) {
  return (
    <>
      <div>
        <dt>Last sign-in</dt>
        <dd>
          {user.lastSignedInAtUtc ? (
            <Timestamp value={user.lastSignedInAtUtc} />
          ) : (
            'No sign-in recorded'
          )}
        </dd>
      </div>
      <div>
        <dt>Last completed workout</dt>
        <dd>
          {user.lastWorkout ? (
            <>
              {user.lastWorkout.name}
              <br />
              <Timestamp value={user.lastWorkout.endedAtUtc} />
            </>
          ) : (
            'No completed workout recorded'
          )}
        </dd>
      </div>
    </>
  )
}

function UserRosterRow({ user }: { user: UserRow }) {
  const name =
    userName(user) || user.displayName || user.email || 'Unnamed account'
  const imagePath = accountAvatarPath(user.avatarUrl)
  const signIn = user.lastSignedInAtUtc
  const workout = user.lastWorkout

  return (
    <li>
      <Link
        className="admin-roster__row"
        to={`/admin/users/${encodeURIComponent(user.id)}`}
      >
        <span className="admin-roster__identity">
          <AccountAvatar
            key={imagePath}
            imagePath={imagePath}
            initials={accountInitials(name)}
          />
          <strong>{name}</strong>
        </span>
        <span className="admin-roster__email">
          <span className="admin-roster__label sr-only">
            Email address:{' '}
          </span>
          {user.email || <RosterUnavailable label="No email address" />}
        </span>
        <span className="admin-roster__sign-in">
          <span className="admin-roster__label">Last sign-in</span>
          {signIn ? (
            <time dateTime={signIn}>
              {dateOnly.format(new Date(signIn))}{' '}
              <span>{timeOnly.format(new Date(signIn))}</span>
            </time>
          ) : (
            <RosterUnavailable label="No sign-in recorded" />
          )}
        </span>
        <span className="admin-roster__workout">
          <span className="admin-roster__label">Last workout</span>
          {workout ? (
            <>
              <strong>{workout.name}</strong>
              <time dateTime={workout.endedAtUtc}>
                {dateOnly.format(new Date(workout.endedAtUtc))} ·{' '}
                {timeOnly.format(new Date(workout.endedAtUtc))}
              </time>
            </>
          ) : (
            <RosterUnavailable label="No completed workout recorded" />
          )}
        </span>
        <Icon
          icon={ChevronRight}
          size="small"
          className="admin-roster__chevron"
        />
      </Link>
    </li>
  )
}

function RosterUnavailable({ label }: { label: string }) {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{label}</span>
    </>
  )
}

export function UserAdministration({ userId }: { userId?: string }) {
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState('')
  useEffect(() => {
    const term = input.trim()
    if (userId || term === search) return
    const timer = window.setTimeout(() => {
      setSearch(term)
      setPage(1)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [input, search, userId])
  const roster = useQuery({
    queryKey: [...userKey, 'list', search, page, ...(sort ? [sort] : [])],
    queryFn: async ({ signal }): Promise<UserPage> => {
      const params = new URLSearchParams({ search, page: String(page) })
      if (sort) params.set('sort', sort)
      return (await accountRequest(`users?${params}`, { signal })).json()
    },
    enabled: !userId,
    retry: false,
    placeholderData: (previous) => previous,
  })

  function changeSort(column: UserSort) {
    setSort((current) => nextUserSort(current, column))
    setPage(1)
  }

  function sortHeading(label: string, column: UserSort) {
    const direction = sort === `${column}Asc` ? 'ascending' : sort === `${column}Desc` ? 'descending' : null
    return <button className="column-sort" type="button" onClick={() => changeSort(column)} aria-label={`${label}${direction ? `, sorted ${direction}` : ', not sorted'}`}>
      {label}{direction && <Icon icon={direction === 'ascending' ? ArrowUp : ArrowDown} size="small" className="admin-roster__sort-icon" />}
    </button>
  }

  if (userId) return <UserDetail key={userId} id={userId} />

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPage(1)
    setSearch(input.trim())
  }

  return (
    <section
      className="profile-card admin-roster"
      aria-labelledby="admin-roster-title"
    >
      <header className="admin-roster__heading">
        <h2 id="admin-roster-title">Users</h2>
        {roster.data && (
          <span>
            {count.format(roster.data.totalCount)} registered{' '}
            {roster.data.totalCount === 1 ? 'user' : 'users'}
          </span>
        )}
      </header>
      <form
        className="admin-roster__search"
        role="search"
        onSubmit={submitSearch}
      >
        <SearchField
          label="Search by name or email"
          maxLength={254}
          value={input}
          autoComplete="off"
          onChange={setInput}
        />
      </form>
      {roster.isPending && (
        <StateMessage kind="loading" inset message="Loading users…" />
      )}
      {roster.error && (
        <StateMessage
          kind="error"
          inset
          error={roster.error}
          onRetry={() => void roster.refetch()}
        />
      )}
      {roster.data && (
        <>
          {roster.data.users.length === 0 ? (
            <StateMessage
              kind="empty"
              inset
              headingLevel={3}
              title="No users found"
              message="Check the spelling, or search for another name or email."
              action={
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setInput('')
                    setSearch('')
                    setPage(1)
                  }}
                >
                  Clear search
                </Button>
              }
            />
          ) : (
            <>
              <div className="admin-roster__columns">
                {sortHeading('Name', 'name')}
                {sortHeading('Email address', 'email')}
                {sortHeading('Last sign-in', 'signIn')}
                {sortHeading('Last workout', 'workout')}
              </div>
              <ul
                role="list"
                className="admin-roster__list"
                aria-label="Registered users"
              >
                {roster.data.users.map((user) => (
                  <UserRosterRow key={user.id} user={user} />
                ))}
              </ul>
            </>
          )}
          <footer className="admin-roster__footer">
            <span role={roster.data.users.length ? 'status' : undefined}>
              Showing {count.format(roster.data.users.length)} of{' '}
              {count.format(roster.data.matchingCount)}{' '}
              {search ? 'matching ' : ''}
              {roster.data.matchingCount === 1 ? 'user' : 'users'}
            </span>
            {(page > 1 || roster.data.hasNextPage) && (
              <nav className="admin-roster__pagination" aria-label="User pages">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!canGoNextUserPage(roster.isPlaceholderData, roster.data.hasNextPage)}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </Button>
              </nav>
            )}
            <span>
              Page {count.format(page)} of{' '}
              {count.format(roster.data.totalPages)}
            </span>
          </footer>
        </>
      )}
    </section>
  )
}

function UserDetail({ id }: { id: string }) {
  const path = `users/${encodeURIComponent(id)}`
  const details = useQuery({
    queryKey: [...userKey, id],
    queryFn: async ({ signal }): Promise<UserDetails> =>
      (await accountRequest(path, { signal })).json(),
    retry: false,
  })
  if (details.isPending)
    return <StateMessage kind="loading" message="Loading user…" />
  if (!details.data)
    return (
      <StateMessage
        kind="error"
        error={details.error}
        onRetry={() => void details.refetch()}
      />
    )
  return <UserEditor details={details.data} path={path} />
}

function UserEditor({ details, path }: { details: UserDetails; path: string }) {
  const { user, passwordResetAvailable } = details
  const { session, update } = useSession()
  const client = useQueryClient()
  const [draft, setDraft] = useState<{
    fields: UserFields
    expectedEmail: string
    profileRevision: number
  } | null>(null)
  const values = draft?.fields ?? user
  const emailChanged = values.email.trim() !== user.email
  const hasChanges = fields.some(
    ({ name }) => values[name].trim() !== user[name],
  )
  const draftStale =
    draft &&
    (draft.profileRevision !== user.profileRevision ||
      draft.expectedEmail !== user.email)
  const detailKey = [...userKey, user.id]
  const save = useMutation({
    mutationFn: async (
      changes: NonNullable<typeof draft>,
    ): Promise<{
      signInRequired: boolean
      profileRevision: number
    }> => {
      const response = await postAccount(path, {
        ...changes.fields,
        expectedEmail: changes.expectedEmail,
        profileRevision: changes.profileRevision,
      })
      return response.json()
    },
    onError: (error) => {
      if (error instanceof AccountError && error.status === 409)
        void client.invalidateQueries({ queryKey: detailKey })
    },
    onSuccess: async ({ signInRequired, profileRevision }, changes) => {
      if (signInRequired) {
        await update(null, 'email-changed')
        return
      }
      await client.cancelQueries({ queryKey: detailKey })
      client.setQueryData<UserDetails>(
        detailKey,
        (previous) =>
          previous && {
            ...previous,
            user: {
              ...previous.user,
              firstName: changes.fields.firstName.trim(),
              lastName: changes.fields.lastName.trim(),
              displayName: changes.fields.displayName.trim(),
              email: changes.fields.email.trim(),
              profileRevision,
            },
          },
      )
      setDraft(null)
      await client.invalidateQueries({ queryKey: userKey })
      if (session?.id === user.id) {
        await client.invalidateQueries({ queryKey: profileKey })
        if (changes.fields.email.trim() !== session.email)
          await update({ ...session, email: changes.fields.email.trim() })
      }
    },
  })
  const reset = useMutation({
    mutationFn: async (expectedEmail: string) => {
      await postAccount(`${path}/password-reset`, { expectedEmail })
    },
  })
  const busy = save.isPending || reset.isPending

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (draft && hasChanges && !draftStale && !busy) {
      reset.reset()
      save.mutate(draft)
    }
  }

  return (
    <div className="settings-content">
      <section
        className="profile-card admin-controls"
        aria-labelledby="admin-user-account"
      >
        <h2 id="admin-user-account">Account</h2>
        <dl className="admin-user-facts">
          <UserActivity user={user} />
        </dl>
        <form className="account-form admin-user-edit" onSubmit={submit}>
          {fields.map(({ name, label, maxLength }) => (
            <label key={name}>
              {label}
              <input
                type={name === 'email' ? 'email' : 'text'}
                value={values[name]}
                maxLength={maxLength}
                autoComplete="off"
                readOnly={busy}
                required={
                  name === 'email' ||
                  (user.setupComplete && name !== 'displayName')
                }
                onChange={(event) => {
                  setDraft({
                    fields: {
                      firstName: values.firstName,
                      lastName: values.lastName,
                      displayName: values.displayName,
                      email: values.email,
                      [name]: event.target.value,
                    },
                    expectedEmail: draft?.expectedEmail ?? user.email,
                    profileRevision:
                      draft?.profileRevision ?? user.profileRevision,
                  })
                  save.reset()
                }}
              />
            </label>
          ))}
          {emailChanged && (
            <p className="field-description">
              Changing the email address may end this user’s active sessions.
            </p>
          )}
          <div className="button-row">
            {draftStale && (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setDraft(null)
                  save.reset()
                }}
              >
                Discard edits and use saved details
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              disabled={!hasChanges || Boolean(draftStale) || busy}
            >
              {save.isPending ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
          {save.isSuccess && <p role="status">Changes saved.</p>}
          {save.error && (
            <p className="account-error" role="alert">
              {save.error.message}
            </p>
          )}
        </form>
      </section>
      <section
        className="profile-card admin-controls"
        aria-labelledby="admin-user-reset"
      >
        <h2 id="admin-user-reset">Password reset</h2>
        <p>
          Send a password reset link to{' '}
          <strong>{user.email || 'the saved email address'}</strong>.
        </p>
        {!passwordResetAvailable && (
          <p className="field-description">
            Password reset email requires SMTP and a valid public site URL.
          </p>
        )}
        {emailChanged && (
          <p className="field-description">
            Save the new email address before sending a reset link.
          </p>
        )}
        <Button
          type="button"
          variant="secondary"
          disabled={
            !passwordResetAvailable || !user.email || emailChanged || busy
          }
          onClick={() => reset.mutate(user.email)}
        >
          {reset.isPending ? 'Sending…' : 'Send password reset link'}
        </Button>
        {reset.isSuccess && (
          <p role="status">The mail server accepted the reset email.</p>
        )}
        {reset.error && (
          <p className="account-error" role="alert">
            {reset.error.message}
          </p>
        )}
      </section>
      <UserBluetoothDebug id={user.id} />
    </div>
  )
}

function UserBluetoothDebug({ id }: { id: string }) {
  const path = `users/${encodeURIComponent(id)}/bluetooth-debug`
  const rides = useQuery({
    queryKey: [...userKey, id, 'bluetooth-debug'],
    queryFn: async ({ signal }): Promise<{ rides: BluetoothDebugRide[] }> =>
      (await accountRequest(path, { signal })).json(),
    retry: false,
  })
  return (
    <section
      className="profile-card admin-controls"
      aria-labelledby="admin-user-bluetooth-debug"
    >
      <h2 id="admin-user-bluetooth-debug">Bluetooth diagnostics</h2>
      {rides.isPending && (
        <StateMessage
          kind="loading"
          inset
          message="Loading rides with Bluetooth diagnostics…"
        />
      )}
      {rides.error && (
        <StateMessage
          kind="error"
          inset
          error={rides.error}
          onRetry={() => void rides.refetch()}
        />
      )}
      {rides.data &&
        (rides.data.rides.length === 0 ? (
          <StateMessage
            kind="empty"
            inset
            headingLevel={3}
            title="No Bluetooth diagnostics"
            message="No Bluetooth diagnostics have synced for this user."
          />
        ) : (
          <ul
            className="admin-user-list"
            aria-label="Rides with Bluetooth diagnostics"
          >
            {rides.data.rides.map((ride) => (
              <li key={ride.activityId}>
                <dl className="admin-user-facts">
                  <div>
                    <dt>Ride</dt>
                    <dd>
                      {ride.name || 'Deleted ride'}
                      {ride.startedAtUtc && (
                        <>
                          <br />
                          <Timestamp value={ride.startedAtUtc} />
                        </>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Last upload</dt>
                    <dd>
                      <Timestamp value={ride.lastReceivedAtUtc} />
                      <br />
                      <small>
                        {ride.batches}{' '}
                        {ride.batches === 1 ? 'batch' : 'batches'}
                      </small>
                    </dd>
                  </div>
                </dl>
                <ButtonLink
                  variant="secondary"
                  href={`/api/v1/account/${path}/${encodeURIComponent(ride.activityId)}`}
                  download
                >
                  Download events
                </ButtonLink>
              </li>
            ))}
          </ul>
        ))}
    </section>
  )
}
