import { useId, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  fetchInvitations,
  generateInvitation,
  revokeInvitation,
  sendInvitationEmail,
  setOpenRegistration,
} from '../../api/invitations'
import { invitationLink } from './invitationLink'
import { Button } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'
import { Dialog } from '../../components/Dialog'

const queryKey = ['invitations'] as const
const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

type Change =
  | { kind: 'setting'; open: boolean }
  | { kind: 'generate' }
  | { kind: 'revoke'; id: string }

export function InvitationSettings() {
  const client = useQueryClient()
  const invitations = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchInvitations(signal),
    retry: false,
  })
  const [code, setCode] = useState('')
  const [recipient, setRecipient] = useState('')
  const [copyStatus, setCopyStatus] = useState('')
  const [revoking, setRevoking] = useState<string | null>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const linkInput = useRef<HTMLInputElement>(null)
  const codeId = useId()
  const linkId = useId()
  const recipientId = useId()
  const link = code ? invitationLink(window.location.origin, code) : ''
  const email = useMutation({
    mutationFn: ({ code, recipient }: { code: string; recipient: string }) =>
      sendInvitationEmail(code, recipient),
    retry: false,
  })
  const change = useMutation({
    mutationFn: async (action: Change) => {
      switch (action.kind) {
        case 'setting':
          await setOpenRegistration(action.open)
          break
        case 'generate':
          setCode(await generateInvitation())
          setCopyStatus('')
          setRecipient('')
          email.reset()
          break
        case 'revoke':
          await revokeInvitation(action.id)
          break
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  })
  const busy = change.isPending || email.isPending
  const canEmail = invitations.data?.emailAvailable === true

  async function copy(kind: 'code' | 'link') {
    try {
      await navigator.clipboard.writeText(kind === 'code' ? code : link)
      setCopyStatus(kind === 'code' ? 'Code copied.' : 'Invitation link copied.')
    } catch {
      const input = (kind === 'code' ? codeInput : linkInput).current
      input?.focus()
      input?.select()
      setCopyStatus(
        kind === 'code'
          ? 'Copy the selected code to share it.'
          : 'Copy the selected link to share it.',
      )
    }
  }

  return (
    <div className="invitation-settings">
      {invitations.isPending && (
        <StateMessage kind="loading" message="Loading invitations…" />
      )}
      {invitations.error && (
        <StateMessage
          kind="error"
          error={invitations.error}
          onRetry={() => void invitations.refetch()}
        />
      )}
      {invitations.data && (
        <>
          <section
            className="profile-card admin-controls"
            aria-labelledby="registration-and-invitations"
          >
            <h2 id="registration-and-invitations">Registration and invitations</h2>
            <label className="remember-choice">
              <input
                type="checkbox"
                role="switch"
                checked={invitations.data.openRegistration}
                disabled={busy}
                onChange={(event) =>
                  change.mutate({ kind: 'setting', open: event.target.checked })
                }
              />
              Open registration
            </label>
            <p>
              When open registration is off, new accounts need an invitation
              code.
            </p>
            <Button
              type="button"
              variant="primary"
              disabled={busy || !canEmail}
              onClick={() => change.mutate({ kind: 'generate' })}
            >
              Generate ticket
            </Button>
            {!canEmail && (
              <p>Registration and invitations require SMTP and a public site URL.</p>
            )}
            {code && (
              <form
                className="account-form invitation-code"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (canEmail && !busy)
                    email.mutate({ code, recipient: recipient.trim() })
                }}
              >
                <label htmlFor={codeId}>Invitation code</label>
                <input id={codeId} ref={codeInput} value={code} readOnly />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void copy('code')}
                >
                  Copy code
                </Button>
                <label htmlFor={linkId}>Invitation link</label>
                <input id={linkId} ref={linkInput} value={link} readOnly />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void copy('link')}
                >
                  Copy invitation link
                </Button>
                <p role="status">{copyStatus}</p>
                {canEmail && (
                  <>
                    <label htmlFor={recipientId}>Recipient email address</label>
                    <input
                      id={recipientId}
                      type="email"
                      autoComplete="email"
                      required
                      maxLength={254}
                      disabled={busy}
                      value={recipient}
                      onChange={(event) => {
                        setRecipient(event.target.value)
                        email.reset()
                      }}
                    />
                    <div className="button-row">
                      <Button
                        type="submit"
                        variant="secondary"
                        disabled={busy}
                      >
                        {email.isPending ? 'Sending invitation…' : 'Send invitation email'}
                      </Button>
                    </div>
                    {email.isSuccess && (
                      <p role="status">
                        The SMTP server accepted the invitation email.
                      </p>
                    )}
                    {email.error && (
                      <p className="account-error" role="alert">
                        {email.error.message}
                      </p>
                    )}
                  </>
                )}
              </form>
            )}
          </section>
          {change.error && (
            <p className="account-error" role="alert">
              {change.error.message}
            </p>
          )}
          <section className="profile-card" aria-labelledby="issued-tickets">
            <h2 id="issued-tickets">Issued tickets</h2>
            {invitations.data.tickets.length === 0 ? (
              <p>No invitation tickets yet.</p>
            ) : (
              <ul className="invitation-tickets">
                {invitations.data.tickets.map((ticket) => (
                  <li key={ticket.id}>
                    <div>
                      <strong>{ticket.status}</strong>
                      <p>
                        Created{' '}
                        <time dateTime={ticket.createdAtUtc}>
                          {dateTime.format(new Date(ticket.createdAtUtc))}
                        </time>
                      </p>
                      {ticket.redeemedAtUtc && (
                        <p>
                          Redeemed by {ticket.redeemedByUsername} on{' '}
                          <time dateTime={ticket.redeemedAtUtc}>
                            {dateTime.format(new Date(ticket.redeemedAtUtc))}
                          </time>
                        </p>
                      )}
                    </div>
                    {ticket.status === 'Unused' && (
                      <Button
                        type="button"
                        variant="danger"
                        disabled={busy}
                        onClick={() => setRevoking(ticket.id)}
                      >
                        Revoke ticket
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      {revoking && (
        <Dialog title="Revoke ticket?" size="small" onClose={() => setRevoking(null)}>
          <p>This invitation code and its link will stop working.</p>
          <div className="button-row">
            <Button variant="secondary" onClick={() => setRevoking(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              confirm
              disabled={busy}
              onClick={() => {
                change.mutate({ kind: 'revoke', id: revoking })
                setRevoking(null)
              }}
            >
              Revoke ticket
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
