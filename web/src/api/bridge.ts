import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { apiDelete, apiGet, apiPost, apiPut } from '@/api/client'

export type MagnetPrefer = 'hd_sub' | 'uncensored' | 'restored'

export type BridgeSettings = {
  enabled: boolean
  token: string
  server_url: string
  magnet_prefer: MagnetPrefer
  effective_server_url: string
  script_url: string
  ignored_count: number
  version: string
}

export const bridgeKeys = {
  settings: ['settings', 'bridge'] as const
}

export function useBridgeSettings() {
  return useQuery({
    queryKey: bridgeKeys.settings,
    queryFn: ({ signal }) => apiGet<BridgeSettings>('/api/settings/bridge', undefined, signal),
    staleTime: 15_000
  })
}

export function useUpdateBridgeSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: {
      enabled?: boolean
      server_url?: string
      magnet_prefer?: MagnetPrefer
    }) => apiPut<BridgeSettings>('/api/settings/bridge', payload),
    onSuccess: data => {
      queryClient.setQueryData(bridgeKeys.settings, data)
    }
  })
}

export function useRotateBridgeToken() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiPost<BridgeSettings>('/api/settings/bridge/token'),
    onSuccess: data => {
      queryClient.setQueryData(bridgeKeys.settings, data)
    }
  })
}

export function useClearBridgeIgnored() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiDelete<{ cleared: boolean }>('/api/settings/bridge/ignored'),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: bridgeKeys.settings })
    }
  })
}
