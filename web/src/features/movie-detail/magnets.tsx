import { Link } from '@tanstack/react-router'
import {
  CheckIcon,
  CloudDownloadIcon,
  CopyIcon,
  LoaderCircleIcon,
  SkipForwardIcon,
  SparklesIcon
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import {
  formatMagnetPrioritySummary,
  type MagnetPrefer,
  parseMagnetPriority,
  useBridgeSettings
} from '@/api/bridge'
import type { DiscoverMagnet, useDiscoverMagnets } from '@/api/discover'
import { describeApiError, isPanUnauthorized } from '@/api/client'
import { useStartMovieUpgrade } from '@/api/library'
import {
  isOfflineTaskActive,
  useAddOffline,
  useOfflineTasks,
  useOfflineControl,
  type OfflineSubmission
} from '@/api/offline'
import { usePanAccount } from '@/api/pan'
import { InlineError } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatSize } from '@/lib/format'
import { notifyOfflineTask, notifyTaskError } from '@/features/tasks/task-toast'
import { cn } from 'cn'
import { MovieSubscriptionAction } from './subscription-action'
import { MovieMagnetsSkeleton } from './skeleton'

const sourceLabels: Record<string, string> = { javdb: 'JavDB', javbus: 'JavBus' }
const collapsedMagnetCount = 4

const phaseLabels: Record<OfflineSubmission['phase'], string> = {
  available: '加入 115',
  downloading: '下载中',
  processing: '入库处理中',
  in_library: '已入库',
  downloaded: '已下载'
}

export function MovieMagnets({
  movieID,
  code,
  query,
  showSubscription = true,
  libraryMovieId
}: {
  movieID: string
  code?: string
  query: ReturnType<typeof useDiscoverMagnets>
  showSubscription?: boolean
  libraryMovieId?: number
}) {
  const bridge = useBridgeSettings()
  const magnetPrefer: MagnetPrefer = bridge.data?.magnet_prefer ?? 'hd_sub'
  const account = usePanAccount(Boolean(query.data?.length))
  const unauthorized = isPanUnauthorized(account.error)
  const connected = account.data?.connected === true && !unauthorized
  const accountID = connected ? (account.data?.account?.id ?? '') : ''
  const offline = useOfflineTasks(movieID, accountID, account.data?.directory?.id ?? '')
  const tasks = new Map(offline.data?.map(task => [task.hash, task] as const))
  const checkingStatus = offline.isPending
  const hasDirectory = Boolean(account.data?.directory)
  const [copiedHash, setCopiedHash] = useState('')
  const [copyError, setCopyError] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const rankedMagnets = useMemo(() => {
    const list = query.data ?? []
    if (list.length <= 1) return list
    return [...list].toSorted(
      (a, b) => scoreMagnet(b, magnetPrefer) - scoreMagnet(a, magnetPrefer) || b.size - a.size
    )
  }, [query.data, magnetPrefer])
  const bestHash =
    rankedMagnets.length > 0 && !isMismatchMagnet(rankedMagnets[0]!) ? rankedMagnets[0]!.hash : ''
  const visibleMagnets = expanded ? rankedMagnets : rankedMagnets.slice(0, collapsedMagnetCount)

  async function copy(magnet: DiscoverMagnet) {
    setCopyError(false)
    try {
      await navigator.clipboard.writeText(magnet.uri)
      setCopiedHash(magnet.hash)
    } catch {
      setCopyError(true)
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-sm font-medium tracking-[0.08em]">磁力与文件</h2>
          <span className="text-[11px] text-muted-foreground">
            按 {formatMagnetPrioritySummary(magnetPrefer, 4)} 排序
          </span>
        </div>
        <div className="flex items-center gap-2.5">
          {code ? (
            <a
              href={`https://ltxlib.dpdns.org/movie/${encodeURIComponent(code)}`}
              target="_blank"
              rel="noreferrer"
              className="rounded-full border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 text-[11px] font-medium text-violet-400 transition-colors hover:bg-violet-500/20"
              title="在 Jasna-LTX 资源库查看此番号的 LTX 破解资源"
            >
              ✨ 查 LTX 库 ↗
            </a>
          ) : null}
          {query.data ? (
            <span className="font-mono text-[11px] tracking-[0.06em] text-muted-foreground">
              {query.data.length} 条
            </span>
          ) : null}
        </div>
      </div>
      {connected && account.data?.account && !hasDirectory ? (
        <p className="text-xs leading-5 text-muted-foreground">
          请先到{' '}
          <Link to="/settings" className="text-foreground underline underline-offset-4">
            设置页
          </Link>{' '}
          挂载媒体目录，再一键加入 115。
        </p>
      ) : null}
      {connected && offline.isError ? (
        <InlineError onRetry={() => void offline.refetch()} retrying={offline.isFetching}>
          离线任务状态读取失败，请重试。
        </InlineError>
      ) : null}
      {query.isPending ? (
        <MovieMagnetsSkeleton />
      ) : query.isError ? (
        <InlineError onRetry={() => void query.refetch()} retrying={query.isFetching}>
          磁力加载失败
        </InlineError>
      ) : query.data.length === 0 ? (
        showSubscription ? (
          <MovieSubscriptionAction movieID={movieID} />
        ) : (
          <p className="text-xs text-muted-foreground">暂无可用磁力。</p>
        )
      ) : (
        <>
          <div className="border-y border-border/60">
            {visibleMagnets.map(magnet => (
              <MagnetRow
                key={`${movieID}:${magnet.hash}`}
                movieID={movieID}
                libraryMovieId={libraryMovieId}
                recommended={magnet.hash === bestHash && rankedMagnets.length > 1}
                magnet={magnet}
                task={tasks.get(magnet.hash)}
                checkingStatus={checkingStatus}
                statusError={offline.isError}
                connected={connected}
                hasDirectory={hasDirectory}
                copied={copiedHash === magnet.hash}
                onCopy={() => void copy(magnet)}
              />
            ))}
          </div>
          {query.data.length > collapsedMagnetCount ? (
            <div className="flex justify-center">
              <button
                type="button"
                aria-expanded={expanded}
                className="min-h-9 rounded-full px-3 text-xs tracking-[0.04em] text-muted-foreground transition-colors hover:bg-foreground/[0.035] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                onClick={() => setExpanded(value => !value)}
              >
                {expanded ? '收起' : `展开全部 ${query.data.length} 条`}
              </button>
            </div>
          ) : null}
        </>
      )}
      {copyError ? <InlineError>复制失败，请重试。</InlineError> : null}
    </section>
  )
}

function MagnetRow({
  movieID,
  libraryMovieId,
  recommended,
  magnet,
  task,
  checkingStatus,
  statusError,
  connected,
  hasDirectory,
  copied,
  onCopy
}: {
  movieID: string
  libraryMovieId?: number
  recommended: boolean
  magnet: DiscoverMagnet
  task?: OfflineSubmission
  checkingStatus: boolean
  statusError: boolean
  connected: boolean
  hasDirectory: boolean
  copied: boolean
  onCopy: () => void
}) {
  const add = useAddOffline(movieID)
  const upgrade = useStartMovieUpgrade()
  const next = useOfflineControl('next')
  const submitted = task !== undefined && task.phase !== 'available'
  const busy = add.isPending || upgrade.isPending || (checkingStatus && !submitted)
  let label = libraryMovieId ? '用此洗版' : '加入 115'
  if (add.isPending || upgrade.isPending) {
    label = '提交中'
  } else if (submitted) {
    label = phaseLabels[task.phase]
  } else if (checkingStatus) {
    label = '读取状态'
  } else if (statusError) {
    label = '状态暂不可用'
  }

  const error = !add.isPending && !upgrade.isPending ? task?.error : undefined
  const quality = magnetQuality(magnet)
  const isLtx = isLtxMagnet(magnet)
  const isMismatch = isMismatchMagnet(magnet)
  const source = magnet.sources?.map(item => sourceLabels[item] ?? item).join(' / ')

  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 py-3.5 [&:not(:last-child)]:border-b [&:not(:last-child)]:border-border/60',
        recommended && '-mx-2 rounded-lg border-l-2 border-l-gold bg-gold/[0.06] px-2.5',
        isMismatch && 'opacity-55'
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          {recommended ? (
            <Badge variant="outline" className="shrink-0 border-gold/50 text-[10px] text-gold">
              推荐
            </Badge>
          ) : null}
          {isLtx ? (
            <Badge
              variant="outline"
              className="shrink-0 border-violet-500/50 bg-violet-500/15 text-[10px] text-violet-400"
            >
              ✨ LTX
            </Badge>
          ) : null}
          {isMismatch ? (
            <Badge
              variant="outline"
              className="shrink-0 border-destructive/50 bg-destructive/15 text-[10px] text-destructive"
            >
              疑似串番
            </Badge>
          ) : null}
          <p className="truncate text-sm leading-5 font-medium" title={magnet.name}>
            {magnet.name}
          </p>
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11px] text-muted-foreground tabular-nums">
          <span className="text-foreground/75">{quality}</span>
          <span>{formatSize(magnet.size)}</span>
          <span>{magnet.files_count} 文件</span>
          {magnet.has_subtitle ? <span>中字</span> : null}
          {source ? <span>{source}</span> : null}
        </p>
        <p
          className="mt-1 truncate font-mono text-[10px] text-muted-foreground/55 select-all"
          title={magnet.uri}
        >
          {magnet.uri}
        </p>
        {task?.phase === 'in_library' && task.processing ? (
          <p className="mt-1 text-[11px] text-muted-foreground">文件已入库，后台整理中。</p>
        ) : null}
        {task && (task.attempt_count ?? 0) > 1 ? (
          <p className="mt-1 text-[11px] text-muted-foreground">
            已尝试 {task.attempt_count} 条磁力
            {task.switch_reason ? ` · ${task.switch_reason}` : ''}
          </p>
        ) : null}
        {error ? <InlineError className="mt-1.5">{error}</InlineError> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {task?.can_switch ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title="尝试下一条磁力"
            disabled={next.isPending || statusError}
            onClick={() => next.mutate(task.task_id)}
          >
            {next.isPending ? <LoaderCircleIcon className="animate-spin" /> : <SkipForwardIcon />}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          title={copied ? '已复制' : '复制磁力'}
          aria-label={copied ? '已复制' : '复制磁力'}
          onClick={onCopy}
        >
          {copied ? <CheckIcon className="text-gold" /> : <CopyIcon />}
        </Button>
        {connected ? (
          <Button
            type="button"
            size="sm"
            className="h-8 px-3 text-xs"
            disabled={!hasDirectory || busy || statusError || submitted}
            onClick={() => {
              if (libraryMovieId) {
                upgrade.mutate(
                  {
                    movieID: libraryMovieId,
                    hash: magnet.hash,
                    note: `详情页指定洗版 (${formatSize(magnet.size)})`
                  },
                  {
                    onSuccess: () => {
                      toast.success('已提交指定磁力洗版，新版整理入库后将自动回收旧版')
                    },
                    onError: err => {
                      notifyTaskError(
                        `offline:upgrade-error:${movieID}`,
                        '洗版提交失败',
                        describeApiError(err)
                      )
                    }
                  }
                )
                return
              }
              add.mutate(magnet.hash, {
                onSuccess: submission => {
                  notifyOfflineTask(submission)
                },
                onError: error => {
                  notifyTaskError(
                    `offline:submit-error:${movieID}`,
                    '加入 115 失败',
                    describeApiError(error)
                  )
                }
              })
            }}
          >
            {busy || (task && isOfflineTaskActive(task)) ? (
              <LoaderCircleIcon className="animate-spin" />
            ) : submitted ? (
              <CheckIcon />
            ) : libraryMovieId ? (
              <SparklesIcon />
            ) : (
              <CloudDownloadIcon />
            )}
            <span className="max-w-28 truncate">{label}</span>
          </Button>
        ) : (
          <Link
            to="/settings"
            className="px-2 font-mono text-[11px] text-muted-foreground hover:text-foreground"
          >
            连接 115
          </Link>
        )}
      </div>
    </div>
  )
}

// The catalogue reports file details but not peers, so quality is inferred
// from the title and the file count takes the spot where seeders would go.
function magnetQuality(magnet: DiscoverMagnet) {
  const text = `${magnet.name} ${magnet.tags?.join(' ') ?? ''}`.toLowerCase()
  if (/(^|\W)(4k|2160p|uhd)(\W|$)/.test(text)) return '4K'
  if (/(^|\W)1080p(\W|$)/.test(text)) return '1080P'
  if (/(^|\W)720p(\W|$)/.test(text)) return '720P'
  return magnet.hd ? 'HD' : 'SD'
}

function isLtxMagnet(magnet: DiscoverMagnet) {
  if (magnet.tags?.includes('LTX')) return true
  const stripped = magnet.name.replace(/(^|[^a-z0-9])ltx-\d{2,}($|[^a-z0-9])/gi, ' ')
  return /(^|[^a-z0-9])(ltx(2(\.\d)?)?|jasna)($|[^a-z0-9])/i.test(stripped)
}

function isMismatchMagnet(magnet: DiscoverMagnet) {
  return Boolean(magnet.tags?.includes('疑似串番'))
}

const RANK_WEIGHTS = [140, 75, 42, 22, 10] as const

// Mirrors the synced backend & userscript dynamic priority-order scoring.
function scoreMagnet(magnet: DiscoverMagnet, prefer: MagnetPrefer) {
  if (isMismatchMagnet(magnet)) return -1000
  const text = `${magnet.name} ${magnet.tags?.join(' ') ?? ''}`.toLowerCase()
  const hasOfficialSub = magnet.has_subtitle
  const hasSub = hasOfficialSub || /中字|字幕|-c\b|-ch\b|-uc\b/.test(text)
  const is4K = /(^|\W)(4k|2160p|uhd)(\W|$)/.test(text)
  const isHD = is4K || magnet.hd || /1080p|fhd|高清/.test(text)
  const isLtx = isLtxMagnet(magnet)
  const isUncensored =
    isLtx || /无码|無碼|破解|-u\b|-uc\b|uncensored|leaked|(^|[^a-z0-9])wm($|[^a-z0-9])/.test(text)
  const isRestored = /restored|prob4|chf3|iris\d|apo\d|ai修复|ai修復/.test(text)

  const order = parseMagnetPriority(prefer)
  let score = 0
  order.forEach((key, idx) => {
    const w = RANK_WEIGHTS[idx] ?? 10
    if (key === 'ltx') {
      if (isLtx) score += w
    } else if (key === 'sub') {
      if (hasOfficialSub) score += w
      else if (hasSub) score += Math.floor((w * 85) / 100)
    } else if (key === 'hd') {
      if (is4K) score += w
      else if (isHD) score += Math.floor((w * 80) / 100)
    } else if (key === 'uncensored') {
      if (isUncensored) score += w
    } else if (key === 'restored') {
      if (!isLtx && isRestored) score += w
    }
  })

  const gb = magnet.size / (1024 * 1024 * 1024)
  if (gb >= 3 && gb <= 14) score += 30
  else if (gb > 14 && gb <= 22) score += 15
  else if (gb >= 2 && gb < 3) score += 10
  else if (gb >= 1 && gb < 2) score -= 15
  else if (gb > 0 && gb < 1) score -= 65
  else if (gb > 22 && gb <= 30) score -= 15
  else if (gb > 30) score -= 45

  const n = magnet.files_count || 1
  if (n >= 1 && n <= 3) score += 15
  else if (n >= 4 && n <= 6) score += 5
  else if (n >= 7 && n <= 10) score -= 15
  else if (n >= 11 && n <= 20) score -= 40
  else if (n > 20) score -= 75

  if (/合集|打包|預告|预告|sample|promo/.test(text)) score -= 50
  return score
}
