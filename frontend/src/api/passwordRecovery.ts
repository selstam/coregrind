import { postAccount } from './account'

export async function requestPasswordReset(email: string): Promise<void> {
  await postAccount('forgot-password', { email })
}

export async function resetPassword(
  account: string,
  token: string,
  newPassword: string,
  confirmPassword: string,
): Promise<void> {
  await postAccount('reset-password', {
    account,
    token,
    newPassword,
    confirmPassword,
  })
}
