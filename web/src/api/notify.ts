import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { apiGet, apiPost, apiPut } from '@/api/client'

export type NotifyConfig = {
  enabled: boolean
  telegram_bot_token: string
  telegram_chat_id: string
  telegram_bot_enabled: boolean
  telegram_allowed_users: string
  bark_url: string
  webhook_url: string
  on_organize_success: boolean
  on_organize_failed: boolean
  on_offline_failed: boolean
  on_javdb_auth: boolean
  on_pan_auth: boolean
}

export type TelegramBotStatus = {
  enabled: boolean
  running: boolean
  connected: boolean
  bot_username?: string
  last_error?: string
  last_poll_at?: string
}

export const notifyKeys = {
  config: ['settings', 'notify'] as const,
  botStatus: ['settings', 'notify', 'bot'] as const
}

export function useNotifyConfig() {
  return useQuery({
    queryKey: notifyKeys.config,
    queryFn: ({ signal }) => apiGet<NotifyConfig>('/api/settings/notify', undefined, signal),
    staleTime: 15_000
  })
}

export function useTelegramBotStatus(enabled: boolean) {
  return useQuery({
    queryKey: notifyKeys.botStatus,
    queryFn: ({ signal }) =>
      apiGet<TelegramBotStatus>('/api/settings/notify/bot', undefined, signal),
    refetchInterval: enabled ? 5_000 : false,
    staleTime: 3_000
  })
}

export function useUpdateNotifyConfig() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (config: NotifyConfig) => apiPut<NotifyConfig>('/api/settings/notify', config),
    onSuccess: updated => {
      queryClient.setQueryData(notifyKeys.config, updated)
      void queryClient.invalidateQueries({ queryKey: notifyKeys.botStatus })
    }
  })
}

export function useTestNotify() {
  return useMutation({
    mutationFn: () => apiPost<{ ok: boolean }>('/api/settings/notify/test')
  })
}
