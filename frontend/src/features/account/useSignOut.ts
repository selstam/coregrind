import { useMutation } from '@tanstack/react-query'
import { endSession } from '../../api/account'
import { useSession } from './SessionProvider'

export function useSignOut(everywhere = false) {
  const { update } = useSession()
  return useMutation({
    mutationFn: () => endSession(everywhere),
    retry: false,
    onSuccess: () => update(null),
  })
}
