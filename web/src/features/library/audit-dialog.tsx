import { Link } from '@tanstack/react-router'
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  FilmIcon,
  HardDriveIcon,
  LoaderCircleIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  SquareIcon,
  SubtitlesIcon,
  Trash2Icon,
  XIcon
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import {
  type AuditDuplicateMovie,
  type SubtitleBatchMode,
  type UpgradeFilter,
  useCancelSubtitleBatch,
  useCancelUpgrade,
  useClearFinishedUpgrades,
  useDeleteAuditFiles,
  useDeleteLibraryMovie,
  useKeepLibraryFile,
  useLibraryAudit,
  useLibraryUpgrades,
  useStartMovieUpgrade,
  useStartSubtitleBatch,
  useSubtitleBatchState
} from '@/api/library'
import { EmptyState } from '@/components/empty-state'
import { InlineError } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { cn } from 'cn'

type AuditTab = 'duplicates' | 'upgrade' | 'junk' | 'low' | 'subtitles'

function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function LibraryAuditDialog({
  open,
  onOpenChange,
  initialTab = 'duplicates'
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialTab?: AuditTab
}) {
  const [activeTab, setActiveTab] = useState<AuditTab>(initialTab)
  const [upgradeFilter, setUpgradeFilter] = useState<UpgradeFilter>('all')
  const [upgradeSearch, setUpgradeSearch] = useState('')
  const [upgradingID, setUpgradingID] = useState<number | null>(null)

  const audit = useLibraryAudit(open)
  const upgrades = useLibraryUpgrades(upgradeFilter, open)
  const keepFile = useKeepLibraryFile()
  const deleteJunkFiles = useDeleteAuditFiles()
  const removeMovie = useDeleteLibraryMovie()
  const startUpgrade = useStartMovieUpgrade()
  const cancelUpgrade = useCancelUpgrade()
  const clearUpgrades = useClearFinishedUpgrades()
  const subBatch = useSubtitleBatchState(open)
  const startSubBatch = useStartSubtitleBatch()
  const cancelSubBatch = useCancelSubtitleBatch()

  const [deleteCloud, setDeleteCloud] = useState(true)
  const [subLimit, setSubLimit] = useState('100')
  const [subMode, setSubMode] = useState<SubtitleBatchMode>('missing')

  const report = audit.data
  const batch = subBatch.data
  const upData = upgrades.data

  const filteredCandidates = useMemo(() => {
    const list = upData?.candidates ?? []
    const q = upgradeSearch.trim().toLowerCase()
    if (!q) return list
    return list.filter(
      item => item.code.toLowerCase().includes(q) || item.title.toLowerCase().includes(q)
    )
  }, [upData?.candidates, upgradeSearch])

  const refreshing = audit.isFetching || upgrades.isFetching

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(88vh,780px)] w-[min(94vw,1040px)] flex-col gap-4 overflow-hidden p-5 sm:max-w-5xl">
        <DialogHeader className="shrink-0">
          <div className="flex items-start justify-between gap-3 pr-8">
            <div className="space-y-1">
              <DialogTitle>片库体检、洗版与字幕补齐</DialogTitle>
              <DialogDescription>
                一站式清理重复版本、低画质/缺中字影片全自动洗版（新版入库自动回收旧版），以及批量补齐外挂中文字幕。
              </DialogDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0"
              disabled={refreshing}
              onClick={() => {
                void audit.refetch()
                void upgrades.refetch()
                void subBatch.refetch()
              }}
            >
              <RefreshCwIcon className={cn('size-3.5', refreshing && 'animate-spin')} />
              刷新
            </Button>
          </div>
        </DialogHeader>

        <div className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-5">
          <TabTile
            active={activeTab === 'duplicates'}
            icon={<HardDriveIcon className="size-3.5" />}
            label="重复去重"
            value={report?.duplicates.length ?? 0}
            hint={report?.duplicates.length ? '待保留清理' : '片库无重复'}
            onClick={() => setActiveTab('duplicates')}
          />
          <TabTile
            active={activeTab === 'upgrade'}
            icon={<SparklesIcon className="size-3.5" />}
            label="全自动洗版"
            value={upData?.pending_count ?? 0}
            hint={
              upData
                ? `${upData.pending_count > 0 ? '进行中 · ' : ''}低质 ${upData.small_count} / 缺字 ${upData.no_sub_count}`
                : '正在分析…'
            }
            highlight={(upData?.pending_count ?? 0) > 0}
            onClick={() => setActiveTab('upgrade')}
          />
          <TabTile
            active={activeTab === 'junk'}
            icon={<FilmIcon className="size-3.5" />}
            label="广告/残留"
            value={report?.junk_files?.length ?? 0}
            hint={report?.junk_files?.length ? '重复分片或 .strm' : '无异常残留'}
            highlight={(report?.junk_files?.length ?? 0) > 0}
            onClick={() => setActiveTab('junk')}
          />
          <TabTile
            active={activeTab === 'low'}
            icon={<Trash2Icon className="size-3.5" />}
            label="小文件排查"
            value={report?.low_quality.length ?? 0}
            hint="最大文件 <300MB"
            onClick={() => setActiveTab('low')}
          />
          <TabTile
            active={activeTab === 'subtitles'}
            icon={<SubtitlesIcon className="size-3.5" />}
            label="批量补齐字幕"
            value={batch?.missing_count ?? report?.missing_subtitle_count ?? 0}
            hint={batch?.running ? `补齐中 ${batch.processed}/${batch.total}` : '外挂中文字幕'}
            highlight={!!batch?.running}
            onClick={() => setActiveTab('subtitles')}
          />
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {activeTab === 'duplicates' ? (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              <RecycleBar checked={deleteCloud} onCheckedChange={setDeleteCloud} />
              <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                {audit.isPending ? (
                  <p className="py-12 text-center text-xs text-muted-foreground">正在扫描片库…</p>
                ) : audit.isError ? (
                  <InlineError onRetry={() => void audit.refetch()}>
                    {describeApiError(audit.error)}
                  </InlineError>
                ) : !report || report.duplicates.length === 0 ? (
                  <EmptyState className="min-h-56 py-10" title="没有发现同番号重复版本" />
                ) : (
                  <div className="space-y-3">
                    {report.duplicates.map(item => (
                      <DuplicateRow
                        key={item.id}
                        item={item}
                        deleteCloud={deleteCloud}
                        busy={keepFile.isPending}
                        onNavigate={() => onOpenChange(false)}
                        onKeep={keepFileID =>
                          keepFile.mutate(
                            { movieID: item.id, keepFileID, deleteCloud },
                            {
                              onSuccess: res => {
                                toast.success(
                                  `${item.code} 已保留所选版本，清理 ${res.removed} 个冗余文件`
                                )
                                void audit.refetch()
                              },
                              onError: err => toast.error(describeApiError(err))
                            }
                          )
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {activeTab === 'upgrade' ? (
            <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[1.35fr_1fr]">
              <div className="flex min-h-0 flex-col gap-3 overflow-hidden rounded-xl border border-border/80 bg-muted/15 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['all', '推荐洗版'],
                        ['small', `低画质 <2GB (${upData?.small_count ?? 0})`],
                        ['no_sub', `缺中字 (${upData?.no_sub_count ?? 0})`],
                        ['censored', `有码 (${upData?.censored_count ?? 0})`],
                        ['non_ltx', `待升 LTX (${upData?.non_ltx_count ?? 0})`]
                      ] as const
                    ).map(([key, label]) => (
                      <Button
                        key={key}
                        type="button"
                        size="sm"
                        variant={upgradeFilter === key ? 'default' : 'outline'}
                        className="h-7 px-2.5 text-xs"
                        onClick={() => setUpgradeFilter(key)}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                  <div className="relative w-full sm:w-44">
                    <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={upgradeSearch}
                      onChange={e => setUpgradeSearch(e.target.value)}
                      placeholder="筛选番号或标题…"
                      className="h-7 pl-8 text-xs"
                    />
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                  {upgrades.isPending ? (
                    <p className="py-12 text-center text-xs text-muted-foreground">
                      正在分析可洗版影片…
                    </p>
                  ) : upgrades.isError ? (
                    <InlineError onRetry={() => void upgrades.refetch()}>
                      {describeApiError(upgrades.error)}
                    </InlineError>
                  ) : filteredCandidates.length === 0 ? (
                    <EmptyState
                      className="min-h-52 py-8"
                      title={
                        upgradeSearch.trim()
                          ? '没有匹配的洗版候选影片'
                          : '当前筛选条件下没有可洗版影片'
                      }
                    />
                  ) : (
                    <div className="space-y-2">
                      {filteredCandidates.map(item => {
                        const isBusy = upgradingID === item.id && startUpgrade.isPending
                        const thumb = item.poster || item.cover
                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-3 rounded-lg border border-border/80 bg-card/80 p-2.5 transition-colors hover:border-foreground/20"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <MovieThumb src={thumb} alt={item.code} />
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Link
                                    to="/movie/$id"
                                    params={{ id: String(item.id) }}
                                    onClick={() => onOpenChange(false)}
                                    className="inline-flex items-center gap-1 font-mono text-xs font-semibold hover:text-gold"
                                  >
                                    {item.code}
                                    <ExternalLinkIcon className="size-3 opacity-50" />
                                  </Link>
                                  <a
                                    href={`https://ltxlib.dpdns.org/movie/${encodeURIComponent(item.code)}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-0.5 rounded border border-violet-500/40 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-400 transition-colors hover:bg-violet-500/20"
                                    title="在 Jasna-LTX 资源库查看是否有 LTX 破解版"
                                  >
                                    ✨ LTX库
                                  </a>
                                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                                    {formatSize(item.size_bytes)}
                                  </span>
                                  {item.rating > 0 ? (
                                    <span className="font-mono text-[11px] text-gold tabular-nums">
                                      ★ {item.rating.toFixed(2)}
                                    </span>
                                  ) : null}
                                  {item.reasons.map(reason => (
                                    <Badge key={reason} variant="outline" className="text-[10px]">
                                      {reason}
                                    </Badge>
                                  ))}
                                </div>
                                <p className="truncate text-xs text-muted-foreground">
                                  {item.title}
                                </p>
                              </div>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant={item.pending ? 'outline' : 'default'}
                              className="h-8 shrink-0 px-3 text-xs"
                              disabled={item.pending || isBusy || !item.javdb_id}
                              title={
                                !item.javdb_id
                                  ? '缺少 JavDB 编号，请先重新刮削或在 JavDB 页面直接洗版'
                                  : undefined
                              }
                              onClick={() => {
                                setUpgradingID(item.id)
                                startUpgrade.mutate(
                                  { movieID: item.id, note: '片库洗版中心' },
                                  {
                                    onSuccess: () => {
                                      toast.success(
                                        `${item.code} 已推送离线洗版，新版入库后将自动回收旧版`
                                      )
                                      void upgrades.refetch()
                                    },
                                    onError: err => toast.error(describeApiError(err)),
                                    onSettled: () => setUpgradingID(null)
                                  }
                                )
                              }}
                            >
                              {isBusy ? (
                                <LoaderCircleIcon className="size-3.5 animate-spin" />
                              ) : (
                                <SparklesIcon className="size-3.5" />
                              )}
                              {item.pending ? '洗版中' : '一键洗版'}
                            </Button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex min-h-0 flex-col gap-2.5 overflow-hidden rounded-xl border border-border/80 bg-muted/15 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold">
                      洗版队列与记录
                      {upData ? (
                        <span className="ml-1.5 font-mono text-[11px] font-normal text-muted-foreground">
                          进行中 {upData.pending_count} · 已完成 {upData.done_count}
                        </span>
                      ) : null}
                    </h3>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      新版整理入库后，旧版自动移入 115 回收站。
                    </p>
                  </div>
                  {(upData?.done_count ?? 0) > 0 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 shrink-0 px-2 text-[11px]"
                      disabled={clearUpgrades.isPending}
                      onClick={() =>
                        clearUpgrades.mutate(undefined, {
                          onSuccess: () => {
                            toast.success('已清空已完成的洗版记录')
                            void upgrades.refetch()
                          }
                        })
                      }
                    >
                      清空已完成
                    </Button>
                  ) : null}
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                  {!upData || upData.upgrades.length === 0 ? (
                    <div className="flex h-full min-h-40 flex-col items-center justify-center rounded-lg border border-dashed border-border/70 px-4 text-center text-xs text-muted-foreground">
                      <SparklesIcon className="mb-2 size-5 opacity-50" />
                      <p>暂无洗版任务</p>
                      <p className="mt-1 text-[11px] opacity-80">
                        在左侧点「一键洗版」或在 JavDB 油猴卡片点「🔄 洗版」后，进度会显示在这里。
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {upData.upgrades.map(rec => (
                        <div
                          key={rec.id}
                          className="flex items-start justify-between gap-2 rounded-lg border border-border/80 bg-card/80 p-2.5 text-xs"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={cn(
                                  'size-2 shrink-0 rounded-full',
                                  rec.status === 'pending'
                                    ? 'animate-pulse bg-amber-500'
                                    : 'bg-emerald-500'
                                )}
                              />
                              <Link
                                to="/movie/$id"
                                params={{ id: String(rec.movie_id) }}
                                onClick={() => onOpenChange(false)}
                                className="font-mono font-semibold hover:text-gold"
                              >
                                {rec.code}
                              </Link>
                              {rec.status === 'pending' ? (
                                <Badge variant="outline" className="text-[10px]">
                                  洗版中
                                </Badge>
                              ) : (
                                <Badge variant="success" className="text-[10px]">
                                  已回收旧版
                                </Badge>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                              <span>{rec.old_summary}</span>
                              {rec.new_summary ? (
                                <>
                                  <ArrowRightIcon className="size-3 shrink-0" />
                                  <span className="font-medium text-foreground">
                                    {rec.new_summary}
                                  </span>
                                </>
                              ) : (
                                <span>· 等待下载整理入库</span>
                              )}
                            </div>
                            {rec.note ? (
                              <p className="truncate text-[10px] text-muted-foreground/80">
                                来源：{rec.note}
                              </p>
                            ) : null}
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 shrink-0 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                            disabled={cancelUpgrade.isPending}
                            onClick={() =>
                              cancelUpgrade.mutate(rec.id, {
                                onSuccess: () => {
                                  toast.info(
                                    rec.status === 'pending'
                                      ? `已取消 ${rec.code} 的洗版监听`
                                      : '已删除洗版记录'
                                  )
                                  void upgrades.refetch()
                                }
                              })
                            }
                          >
                            <XIcon className="size-3.5" />
                            {rec.status === 'pending' ? '取消' : '删除'}
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {activeTab === 'junk' ? (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <RecycleBar checked={deleteCloud} onCheckedChange={setDeleteCloud} />
                </div>
                {report && (report.junk_files?.length ?? 0) > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={deleteJunkFiles.isPending}
                    onClick={() =>
                      deleteJunkFiles.mutate(
                        {
                          fileIDs: report.junk_files.map(item => item.file_id),
                          deleteCloud
                        },
                        {
                          onSuccess: res => {
                            toast.success(`已清理 ${res.removed} 个广告分片 / 残留文件`)
                            void audit.refetch()
                          },
                          onError: err => toast.error(describeApiError(err))
                        }
                      )
                    }
                  >
                    {deleteJunkFiles.isPending ? (
                      <LoaderCircleIcon className="size-3.5 animate-spin" />
                    ) : (
                      <Trash2Icon className="size-3.5" />
                    )}
                    一键全部清理 ({report.junk_files.length})
                  </Button>
                ) : null}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                {audit.isPending ? (
                  <p className="py-12 text-center text-xs text-muted-foreground">正在扫描片库…</p>
                ) : !report || (report.junk_files?.length ?? 0) === 0 ? (
                  <EmptyState
                    className="min-h-56 py-10"
                    title="没有发现同大小广告分片或本地 .strm 残留"
                  />
                ) : (
                  <div className="space-y-2">
                    {report.junk_files.map(item => (
                      <div
                        key={item.file_id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <MovieThumb src={item.poster || item.cover} alt={item.code} />
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                to="/movie/$id"
                                params={{ id: String(item.movie_id) }}
                                onClick={() => onOpenChange(false)}
                                className="font-mono text-xs font-semibold hover:text-gold"
                              >
                                {item.code}
                              </Link>
                              <Badge variant="outline">{formatSize(item.size)}</Badge>
                              <Badge
                                variant={item.reason === 'strm_leftover' ? 'secondary' : 'outline'}
                                className={
                                  item.reason === 'promo_duplicate'
                                    ? 'border-amber-500/40 text-amber-500'
                                    : undefined
                                }
                              >
                                {item.reason_label}
                              </Badge>
                              {!item.cloud_backed ? (
                                <Badge variant="secondary">本地索引</Badge>
                              ) : null}
                            </div>
                            <p className="truncate font-mono text-xs text-muted-foreground">
                              {item.name}
                            </p>
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="shrink-0"
                          disabled={deleteJunkFiles.isPending}
                          onClick={() =>
                            deleteJunkFiles.mutate(
                              { fileIDs: [item.file_id], deleteCloud },
                              {
                                onSuccess: () => {
                                  toast.success(`已清理 ${item.code} 的冗余文件`)
                                  void audit.refetch()
                                },
                                onError: err => toast.error(describeApiError(err))
                              }
                            )
                          }
                        >
                          <Trash2Icon className="size-3.5" />
                          清理
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {activeTab === 'low' ? (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              <RecycleBar checked={deleteCloud} onCheckedChange={setDeleteCloud} />
              <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                {audit.isPending ? (
                  <p className="py-12 text-center text-xs text-muted-foreground">正在扫描片库…</p>
                ) : !report || report.low_quality.length === 0 ? (
                  <EmptyState
                    className="min-h-56 py-10"
                    title="没有发现小于 300MB 的疑似预告或假片"
                  />
                ) : (
                  <div className="space-y-2">
                    {report.low_quality.map(item => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <MovieThumb src={item.poster || item.cover} alt={item.code} />
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <Link
                                to="/movie/$id"
                                params={{ id: String(item.id) }}
                                onClick={() => onOpenChange(false)}
                                className="font-mono text-xs font-semibold hover:text-gold"
                              >
                                {item.code}
                              </Link>
                              <Badge variant="outline">{formatSize(item.size)}</Badge>
                            </div>
                            <p className="truncate font-mono text-xs text-muted-foreground">
                              {item.file_name}
                            </p>
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="shrink-0"
                          disabled={removeMovie.isPending}
                          onClick={() =>
                            removeMovie.mutate(
                              { id: item.id, deleteCloud },
                              {
                                onSuccess: () => {
                                  toast.success(
                                    deleteCloud
                                      ? `${item.code} 已移除并移入 115 回收站`
                                      : `${item.code} 已从片库移除`
                                  )
                                  void audit.refetch()
                                },
                                onError: err => toast.error(describeApiError(err))
                              }
                            )
                          }
                        >
                          <Trash2Icon className="size-3.5" />
                          删除
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {activeTab === 'subtitles' ? (
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              <div className="space-y-4 rounded-xl border border-border bg-card/50 p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h4 className="flex items-center gap-1.5 text-sm font-semibold">
                      <SubtitlesIcon className="size-4 text-gold" />
                      批量补齐与升级外挂中文字幕
                    </h4>
                    <p className="text-xs text-muted-foreground">
                      接入 JavBuzz（65,000+ 番号 AI 精校）+ SubtitleCat 原传中字优先 +
                      迅雷时长对齐，下载后自动校验时长与完整度。
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Select value={subLimit} onValueChange={setSubLimit}>
                      <SelectTrigger className="h-8 w-28 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="20">单次 20 部</SelectItem>
                        <SelectItem value="50">单次 50 部</SelectItem>
                        <SelectItem value="100">单次 100 部</SelectItem>
                        <SelectItem value="200">单次 200 部</SelectItem>
                        <SelectItem value="500">单次 500 部</SelectItem>
                      </SelectContent>
                    </Select>
                    {batch?.running ? (
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={cancelSubBatch.isPending}
                        onClick={() =>
                          cancelSubBatch.mutate(undefined, {
                            onSuccess: () => toast.info('已停止字幕处理任务')
                          })
                        }
                      >
                        <SquareIcon className="size-3.5" />
                        停止
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        disabled={
                          startSubBatch.isPending ||
                          (subMode === 'missing'
                            ? (batch?.missing_count ?? 0) === 0
                            : (batch?.online_movie_count ?? 0) === 0)
                        }
                        onClick={() =>
                          startSubBatch.mutate(
                            { limit: Number(subLimit) || 100, mode: subMode },
                            {
                              onSuccess: () =>
                                toast.success(
                                  subMode === 'missing'
                                    ? '已启动外挂字幕批量补齐'
                                    : subMode === 'fix_invalid'
                                      ? '已启动不合格在线字幕智能修复'
                                      : '已启动全部旧在线字幕重新优选'
                                ),
                              onError: err => toast.error(describeApiError(err))
                            }
                          )
                        }
                      >
                        {startSubBatch.isPending ? (
                          <LoaderCircleIcon className="size-3.5 animate-spin" />
                        ) : (
                          <PlayIcon className="size-3.5" />
                        )}
                        {subMode === 'missing'
                          ? '开始补齐'
                          : subMode === 'fix_invalid'
                            ? '开始体检修复'
                            : '开始全量升级'}
                      </Button>
                    )}
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-3">
                  {(
                    [
                      {
                        value: 'missing',
                        title: `补齐缺字影片 (${batch?.missing_count ?? 0})`,
                        desc: '仅扫描无中字标记且尚无外挂字幕的影片'
                      },
                      {
                        value: 'fix_invalid',
                        title: `修复不合格在线字幕 (${batch?.online_movie_count ?? 0})`,
                        desc: '检测已有在线字幕的时长与完整度，仅替换有问题的旧字幕'
                      },
                      {
                        value: 'upgrade_online',
                        title: `全部旧在线字幕升级 (${batch?.online_movie_count ?? 0})`,
                        desc: '把旧 SubtitleCat / 迅雷字幕重刷为 JavBuzz 与原传精校源'
                      }
                    ] as const
                  ).map(option => (
                    <button
                      key={option.value}
                      type="button"
                      disabled={batch?.running}
                      onClick={() => setSubMode(option.value)}
                      className={cn(
                        'rounded-lg border p-3 text-left transition-colors',
                        subMode === option.value
                          ? 'border-gold/70 bg-gold/10'
                          : 'border-border/80 bg-background/40 hover:bg-muted/40',
                        batch?.running && 'opacity-60'
                      )}
                    >
                      <p className="text-xs font-semibold">{option.title}</p>
                      <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                        {option.desc}
                      </p>
                    </button>
                  ))}
                </div>

                <p className="rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-[11px] text-muted-foreground">
                  安全保护：绝不会修改或删除片源自带的本地原装字幕（
                  <code className="font-mono">local</code>
                  ）；升级已有在线字幕时，只有拉取到且通过时长/完整度校验的新字幕才会替换旧文件，否则原样保留。
                </p>

                {batch && (batch.running || batch.total > 0) ? (
                  <div className="space-y-2.5 rounded-lg bg-muted/40 p-4 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">
                        {batch.running
                          ? `正在处理：${batch.current_code || '准备中…'}`
                          : '最近一次处理已完成'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {batch.processed} / {batch.total}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-gold transition-all"
                        style={{
                          width: `${batch.total > 0 ? Math.min(100, Math.round((batch.processed / batch.total) * 100)) : 0}%`
                        }}
                      />
                    </div>
                    <div className="flex flex-wrap gap-4 text-muted-foreground">
                      <span>已更新/挂载：{batch.attached} 部</span>
                      <span>保持不变/跳过：{batch.skipped} 部</span>
                      <span>失败：{batch.failed} 部</span>
                    </div>
                    {batch.last_error ? (
                      <p className="text-destructive">最近错误：{batch.last_error}</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function TabTile({
  active,
  icon,
  label,
  value,
  hint,
  highlight,
  onClick
}: {
  active: boolean
  icon: React.ReactNode
  label: string
  value: number
  hint: string
  highlight?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex flex-col rounded-xl border px-3.5 py-2.5 text-left transition-all',
        active
          ? 'border-gold/70 bg-gold/10 shadow-xs'
          : 'border-border bg-card/50 hover:border-foreground/20 hover:bg-muted/40'
      )}
    >
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 font-medium',
            active && 'text-foreground'
          )}
        >
          {icon}
          {label}
        </span>
        {highlight ? <span className="size-2 animate-pulse rounded-full bg-amber-500" /> : null}
      </div>
      <div className="mt-1.5 flex items-baseline justify-between gap-2">
        <span className="font-mono text-xl leading-none font-semibold tabular-nums">{value}</span>
        <span className="truncate text-[11px] text-muted-foreground">{hint}</span>
      </div>
    </button>
  )
}

function RecycleBar({
  checked,
  onCheckedChange
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3.5 py-2">
      <div className="text-xs text-muted-foreground">
        清理 115 网盘文件时，同时移入 115 回收站（本地残留索引仅移除记录，不影响云端）
      </div>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  )
}

function MovieThumb({ src, alt }: { src?: string; alt: string }) {
  if (!src) {
    return (
      <div className="flex h-12 w-9 shrink-0 items-center justify-center rounded border border-border/70 bg-muted/50 text-muted-foreground">
        <FilmIcon className="size-3.5 opacity-60" />
      </div>
    )
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      className="h-12 w-9 shrink-0 rounded border border-border/70 object-cover"
    />
  )
}

function DuplicateRow({
  item,
  deleteCloud,
  busy,
  onNavigate,
  onKeep
}: {
  item: AuditDuplicateMovie
  deleteCloud: boolean
  busy: boolean
  onNavigate: () => void
  onKeep: (fileID: number) => void
}) {
  const recommended = item.files.find(f => f.recommended_keep) ?? item.files[0]
  const [selected, setSelected] = useState(recommended?.id ?? 0)
  const hasCloudToRemove = item.files.some(f => f.id !== selected && f.cloud_backed)

  return (
    <div className="rounded-xl border border-border bg-card/60 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <MovieThumb src={item.poster || item.cover} alt={item.code} />
          <div className="min-w-0">
            <Link
              to="/movie/$id"
              params={{ id: String(item.id) }}
              onClick={onNavigate}
              className="font-mono text-xs font-semibold hover:text-gold"
            >
              {item.code}
            </Link>
            <div className="text-xs text-muted-foreground">
              共 {item.files.length} 个文件 · 预计释放 {formatSize(item.can_save_bytes)}
            </div>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={busy || !selected}
          onClick={() => onKeep(selected)}
        >
          <CheckCircle2Icon className="size-3.5" />
          {hasCloudToRemove
            ? `保留所选，清理其余${deleteCloud ? '（进115回收站）' : ''}`
            : '保留所选，移除残留索引'}
        </Button>
      </div>
      <div className="space-y-1.5">
        {item.files.map(file => (
          <label
            key={file.id}
            className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2 text-xs hover:bg-muted/40"
          >
            <div className="flex min-w-0 items-center gap-2">
              <input
                type="radio"
                name={`keep-${item.id}`}
                checked={selected === file.id}
                onChange={() => setSelected(file.id)}
              />
              <span className="truncate font-mono">{file.name}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {file.recommended_keep ? <Badge variant="success">推荐保留</Badge> : null}
              {!file.cloud_backed ? <Badge variant="outline">本地索引</Badge> : null}
              {file.is_4k ? <Badge variant="outline">4K</Badge> : null}
              {file.uncensored ? <Badge variant="outline">无码</Badge> : null}
              {file.chinese ? <Badge variant="outline">中字</Badge> : null}
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {formatSize(file.size)}
              </span>
            </div>
          </label>
        ))}
      </div>
    </div>
  )
}
