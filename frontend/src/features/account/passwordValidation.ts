export function passwordConfirmationError(
  password: string,
  confirmation: string | undefined,
): string | null {
  if (password.length < 12 || password.length > 128)
    return 'Passwords must be between 12 and 128 characters.'
  if (password !== confirmation) return 'Passwords must match.'
  return null
}

export function passwordChangeError(
  currentPassword: string,
  newPassword: string,
  confirmation: string,
): string | null {
  if (currentPassword.length < 12 || currentPassword.length > 128)
    return 'Passwords must be between 12 and 128 characters.'
  const error = passwordConfirmationError(newPassword, confirmation)
  if (error) return error
  if (currentPassword === newPassword) return 'Choose a different new password.'
  return null
}
