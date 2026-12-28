import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AccountError, accountRequest, mutateAccount } from '../../api/account'
import { useSession } from './SessionProvider'

const avatarKey = ['profile-avatar'] as const
const avatarEndpoint = 'profile/avatar'
type AvatarMetadata = { avatarUrl: string | null }

export function useAccountAvatar() {
  return useQuery({
    queryKey: avatarKey,
    queryFn: async (): Promise<AvatarMetadata> =>
      (await accountRequest(avatarEndpoint)).json(),
    staleTime: Infinity,
    retry: false,
  })
}

export function useSaveAccountAvatar() {
  const client = useQueryClient()
  const { session, update } = useSession()
  return useMutation({
    mutationKey: avatarKey,
    scope: { id: avatarEndpoint },
    retry: false,
    mutationFn: async (crop: Blob | null): Promise<AvatarMetadata> => {
      if (!session) throw new AccountError(401, 'Sign in to save your profile photo.')
      const options = { owner: session.id }
      const response = crop
        ? await mutateAccount(
            avatarEndpoint,
            'POST',
            crop,
            'application/octet-stream',
            options,
          )
        : await mutateAccount(avatarEndpoint, 'DELETE', undefined, undefined, options)
      return response.json()
    },
    onSuccess: async (metadata) => {
      await client.cancelQueries({ queryKey: avatarKey })
      client.setQueryData(avatarKey, metadata)
    },
    onError: async (error) => {
      if (error instanceof AccountError && error.status === 401)
        await update(null)
    },
  })
}
