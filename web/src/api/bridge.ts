import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { apiDelete, apiGet, apiPost, apiPut } from '@/api/client'

export type MagnetPriorityKey = 'ltx' | 'sub' | 'hd' | 'uncensored' | 'restored'

export type MagnetPrefer = string

export const DEFAULT_MAGNET_PRIORITY: MagnetPriorityKey[] = [
  'sub',
  'hd',
  'ltx',
  'uncensored',
  'restored'
]

export const MAGNET_PRIORITY_META: Record<
  MagnetPriorityKey,
  { label: string; short: string; hint: string }
> = {
  ltx: { label: '✨ LTX 破解', short: 'LTX', hint: 'LTX / Jasna 新一代 AI 去码（自动防串番）' },
  sub: { label: '中文字幕', short: '中字', hint: '官方字幕标、中字、-C / -UC' },
  hd: { label: '4K / 高清', short: '4K/高清', hint: '4K / 2160P / 1080P / 高清标' },
  uncensored: { label: '无码 / 破解', short: '无码', hint: '无码流出、-U / -UC 普通破解' },
  restored: { label: 'AI 超分修复', short: 'AI修复', hint: 'restored / prob4 / iris 等修复版' }
}

export const MAGNET_PRIORITY_PRESETS: Array<{ label: string; order: MagnetPriorityKey[] }> = [
  { label: '✨ LTX 优先', order: ['ltx', 'sub', 'hd', 'uncensored', 'restored'] },
  { label: '中字正片优先', order: ['sub', 'hd', 'ltx', 'uncensored', 'restored'] },
  { label: '无码破解优先', order: ['ltx', 'uncensored', 'sub', 'hd', 'restored'] }
]

export function parseMagnetPriority(raw?: string): MagnetPriorityKey[] {
  const s = (raw ?? '').trim().toLowerCase()
  if (!s || s === 'hd_sub') return ['sub', 'hd', 'ltx', 'uncensored', 'restored']
  if (s === 'ltx') return ['ltx', 'sub', 'hd', 'uncensored', 'restored']
  if (s === 'uncensored') return ['ltx', 'uncensored', 'sub', 'hd', 'restored']
  if (s === 'restored') return ['ltx', 'restored', 'sub', 'hd', 'uncensored']
  const valid = new Set<MagnetPriorityKey>(DEFAULT_MAGNET_PRIORITY)
  const seen = new Set<MagnetPriorityKey>()
  const out: MagnetPriorityKey[] = []
  for (const part of s.split(',')) {
    const key = part.trim() as MagnetPriorityKey
    if (valid.has(key) && !seen.has(key)) {
      seen.add(key)
      out.push(key)
    }
  }
  for (const fallback of DEFAULT_MAGNET_PRIORITY) {
    if (!seen.has(fallback)) {
      seen.add(fallback)
      out.push(fallback)
    }
  }
  return out
}

export function formatMagnetPrioritySummary(raw?: string, maxItems = 3): string {
  return parseMagnetPriority(raw)
    .slice(0, maxItems)
    .map(key => MAGNET_PRIORITY_META[key].short)
    .join(' > ')
}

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
