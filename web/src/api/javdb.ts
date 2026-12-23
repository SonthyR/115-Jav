import {
  mutationOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient
} from '@tanstack/react-query'

import { apiDelete, apiGet, apiPost } from '@/api/client'

export type JavDBAccount = {
  configured: boolean
  logged_in: boolean
  username: string
}

export type JavDBCaptcha = {
  captcha_key: string
  image: string
  expires_in: number
}

export type JavDBCredentials = {
  username: string
  password: string
  captcha_key: string
  captcha: string
}

export const javdbKeys = {
  account: ['settings', 'javdb'] as const
}

export function useJavDBAccount() {
  return useQuery({
    queryKey: javdbKeys.account,
    queryFn: ({ signal }) => apiGet<JavDBAccount>('/api/settings/javdb', undefined, signal),
    staleTime: 15_000
  })
}

export function useJavDBCaptcha() {
  return useMutation({
    mutationFn: () => apiPost<JavDBCaptcha>('/api/settings/javdb/captcha')
  })
}

export function loginJavDBOptions(queryClient: QueryClient) {
  return mutationOptions({
    mutationFn: (credentials: JavDBCredentials) =>
      apiPost<JavDBAccount>('/api/settings/javdb', credentials),
    onSuccess: account => {
      queryClient.setQueryData(javdbKeys.account, account)
    }
  })
}

export function useLoginJavDB() {
  return useMutation(loginJavDBOptions(useQueryClient()))
}

export function useClearJavDBAccount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiDelete<JavDBAccount>('/api/settings/javdb'),
    onSuccess: account => {
      queryClient.setQueryData(javdbKeys.account, account)
    }
  })
}
