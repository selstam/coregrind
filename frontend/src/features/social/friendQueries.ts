import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { accountRequest, mutateAccount } from '../../api/account'
import { useSession } from '../account/SessionProvider'

export interface SocialPerson {
  id: string
  displayName: string
  avatarVersion: string | null
  relationship: 'none' | 'outgoing' | 'incoming' | 'friends'
  requestId: string | null
}

interface FriendsList {
  incoming: SocialPerson[]
  outgoing?: SocialPerson[]
  friends: SocialPerson[]
}

const refreshMilliseconds = 15_000
const friendKey = (owner: string | undefined) => ['social-friends', owner]

async function getSocial<T>(
  path: string,
  owner: string,
  signal: AbortSignal,
): Promise<T> {
  return (
    await accountRequest(`social/${path}`, {
      signal,
      headers: { 'X-CoreGrind-Owner': owner },
    })
  ).json() as Promise<T>
}

export function useIncomingRequestCount(owner: string | undefined) {
  const query = useQuery({
    queryKey: [...friendKey(owner), 'count'],
    queryFn: ({ signal }) =>
      getSocial<{ count: number }>('requests/count', owner!, signal),
    enabled: Boolean(owner),
    staleTime: 0,
    refetchInterval: refreshMilliseconds,
  })
  return query.data?.count ?? 0
}

export function useFriends() {
  const owner = useSession().session?.id
  return useQuery({
    queryKey: [...friendKey(owner), 'list'],
    queryFn: ({ signal }) => getSocial<FriendsList>('friends', owner!, signal),
    enabled: Boolean(owner),
    staleTime: 0,
    refetchInterval: refreshMilliseconds,
  })
}

export function usePeopleSearch(term: string) {
  const owner = useSession().session?.id
  return useQuery({
    queryKey: [...friendKey(owner), 'search', term],
    queryFn: ({ signal }) =>
      getSocial<SocialPerson[]>(
        `people?${new URLSearchParams({ q: term })}`,
        owner!,
        signal,
      ),
    enabled: Boolean(owner) && term.length >= 2,
    staleTime: 0,
    refetchInterval: refreshMilliseconds,
    gcTime: 0,
    retry: false,
  })
}

export function useFriendAction() {
  const owner = useSession().session?.id
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({
      action,
      id,
    }: {
      action: 'send' | 'accept' | 'decline' | 'cancel' | 'remove'
      id: string
    }) => {
      if (!owner) throw new Error('Sign in to manage friend requests.')
      const requestId = encodeURIComponent(id)
      if (action === 'cancel' || action === 'remove') {
        await mutateAccount(
          `social/${action === 'cancel' ? 'requests' : 'friends'}/${requestId}`,
          'DELETE',
          undefined,
          undefined,
          { owner },
        )
        return
      }
      const request = `social/requests/${requestId}`
      await mutateAccount(
        action === 'send' ? request : `${request}/${action}`,
        'POST',
        undefined,
        undefined,
        { owner },
      )
    },
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: friendKey(owner) })
    },
  })
}
