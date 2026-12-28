import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { createContext, useContext } from 'react'
import { postAccount } from '../../api/account'

const queryKey = ['instance-name'] as const
type InstanceName = { name: string | null }

export const InstanceNameClient = createContext<QueryClient | undefined>(undefined)

export function useInstanceName() {
  const client = useContext(InstanceNameClient)
  return useQuery(
    {
      queryKey,
      queryFn: async ({ signal }) => {
        const response = await fetch('/api/v1/instance', { signal })
        if (!response.ok) throw new Error('Could not load the instance name.')
        const { name } = (await response.json()) as InstanceName
        return name
      },
      retry: false,
    },
    client,
  )
}

export function useSaveInstanceName() {
  const client = useQueryClient(useContext(InstanceNameClient))
  return useMutation({
    mutationFn: async (name: string) => {
      const response = await postAccount('instance', { name })
      return (await response.json()) as InstanceName
    },
    onSuccess: async ({ name }) => {
      await client.cancelQueries({ queryKey })
      client.setQueryData(queryKey, name)
    },
  })
}
