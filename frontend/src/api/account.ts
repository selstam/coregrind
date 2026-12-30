import {
  passwordConfirmationError,
  passwordChangeError,
} from '../features/account/passwordValidation'

export interface Session {
  id: string
  email: string
  isAdmin: boolean
}

export class AccountError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export async function accountRequest(
  path: string,
  init?: RequestInit,
): Promise<Response> {
  let response: Response
  try {
    response = await fetch(`/api/v1/account/${path}`, {
      ...init,
      credentials: 'same-origin',
      cache: 'no-store',
    })
  } catch {
    throw new AccountError(
      0,
      'Cannot reach the server. Check your connection and try again.',
    )
  }
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as {
      title?: string
    } | null
    throw new AccountError(
      response.status,
      problem?.title ?? 'The account request failed. Try again.',
    )
  }
  return response
}

export async function fetchSession(): Promise<Session | null> {
  try {
    return (await (await accountRequest('session')).json()) as Session
  } catch (error) {
    if (error instanceof AccountError && error.status === 401) return null
    throw error
  }
}

export async function fetchAccountOptions(): Promise<{
  registrationAvailable: boolean
  invitationRequired: boolean
}> {
  return (await accountRequest('options')).json()
}

export async function postAccount(
  path: string,
  data?: unknown,
  options?: { owner: string; signal?: AbortSignal },
): Promise<Response> {
  return mutateAccount(
    path,
    'POST',
    JSON.stringify(data ?? {}),
    'application/json',
    options,
  )
}

export async function mutateAccount(
  path: string,
  method: 'POST' | 'DELETE',
  body?: BodyInit,
  contentType?: string,
  options?: { owner: string; signal?: AbortSignal },
): Promise<Response> {
  // Get a fresh token for the current identity; never reuse an anonymous token after login.
  const { token } = (await (
    await accountRequest('csrf', options && { signal: options.signal })
  ).json()) as {
    token: string
  }
  return accountRequest(path, {
    method,
    headers: {
      ...(contentType ? { 'Content-Type': contentType } : {}),
      ...(options ? { 'X-CoreGrind-Owner': options.owner } : {}),
      'X-CSRF-TOKEN': token,
    },
    body,
    ...(options ? { signal: options.signal } : {}),
  })
}

export async function authenticate(
  action: 'login' | 'register',
  credentials: {
    email: string
    password: string
    rememberMe: boolean
    confirmPassword?: string
    invitationCode?: string
  },
): Promise<Session | null> {
  if (action === 'register') {
    const error = passwordConfirmationError(
      credentials.password,
      credentials.confirmPassword,
    )
    if (error) throw new AccountError(400, error)
  }
  const data =
    action === 'register'
      ? {
          email: credentials.email,
          password: credentials.password,
          confirmPassword: credentials.confirmPassword,
          invitationCode: credentials.invitationCode,
        }
      : {
          email: credentials.email,
          password: credentials.password,
          rememberMe: credentials.rememberMe,
        }
  const response = await postAccount(action, data)
  return action === 'register' && response.status === 202 ? null : response.json()
}

export async function changePassword(credentials: {
  currentPassword: string
  newPassword: string
  confirmPassword: string
}): Promise<void> {
  const error = passwordChangeError(
    credentials.currentPassword,
    credentials.newPassword,
    credentials.confirmPassword,
  )
  if (error) throw new AccountError(400, error)
  await postAccount('password', credentials)
}

export async function endSession(everywhere = false): Promise<void> {
  try {
    await postAccount(everywhere ? 'logout-everywhere' : 'logout')
  } catch (error) {
    // An expired or already revoked session is already signed out on the server.
    if (!everywhere && error instanceof AccountError && error.status === 401)
      return
    throw error
  }
}
