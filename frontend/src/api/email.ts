import { accountRequest, postAccount } from './account'
import type { SmtpSettings } from '../features/account/SmtpFields'

export interface EmailStatus {
  configured: boolean
  environmentManaged?: boolean
  encryptionKeyConfigured?: boolean
  passwordStored?: boolean
  settings?: Omit<SmtpSettings, 'password'> | null
  error?: string | null
}

export async function fetchEmailStatus(signal: AbortSignal): Promise<EmailStatus> {
  return (await accountRequest('email', { signal })).json()
}

export async function saveSmtpSettings(settings: SmtpSettings): Promise<void> {
  await postAccount('email', settings)
}

export async function sendTestEmail(): Promise<void> {
  await postAccount('email/test')
}
