import { accountRequest, postAccount } from './account'

export interface InvitationTicket {
  id: string
  status: 'Unused' | 'Used' | 'Revoked'
  createdAtUtc: string
  redeemedByUsername: string | null
  redeemedAtUtc: string | null
}

export async function fetchInvitations(signal: AbortSignal): Promise<{
  openRegistration: boolean
  emailAvailable: boolean
  tickets: InvitationTicket[]
}> {
  return (await accountRequest('invitations', { signal })).json()
}

export async function checkInvitation(code: string): Promise<void> {
  await postAccount('invitation-check', { code })
}

export async function generateInvitation(): Promise<string> {
  const { code } = (await (await postAccount('invitations')).json()) as {
    code: string
  }
  return code
}

export async function sendInvitationEmail(code: string, recipient: string) {
  await postAccount('invitations/email', { code, recipient })
}

export async function setOpenRegistration(openRegistration: boolean) {
  await postAccount('invitations/open-registration', { openRegistration })
}

export async function revokeInvitation(id: string) {
  await postAccount(`invitations/${id}/revoke`)
}
