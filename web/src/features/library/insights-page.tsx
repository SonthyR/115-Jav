import { Link } from '@tanstack/react-router'
import {
  ArrowUpRightIcon,
  BarChart3Icon,
  FilmIcon,
  HardDriveIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SubtitlesIcon
} from 'lucide-react'
import { useState } from 'react'

import { describeApiError } from '@/api/client'
import { type InsightRank, useLibraryInsights } from '@/api/library'
import { AppPage } from '@/components/app-page'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LibraryAuditDialog } from '@/features/library/audit-dialog'
import { formatSize } from '@/lib/format'

function pct(part: number, total: number) {
  if (total <= 0) return 0
  return Math.round((part / total) * 100)
}

function formatHours(minutes: number) {
  if (minutes <= 0) return '0 小时'
  const hours = Math.round(minutes / 60)
  if (hours >= 24) {
    return `${hours.toLocaleString()} 小时（约 ${(hours / 24).toFixed(1)} 天）`
  }
  return `${hours} 小时`
}

export function LibraryInsightsPage() {
  const insights = useLibraryInsights()
  const [rankMode, setRankMode] = useState<'count' | 'size'>('count')
  const [auditOpen, setAuditOpen] = useState(false)
  const [auditTab, setAuditTab] = useState<'duplicates' | 'upgrade'>('upgrade')

  const data = insights.data
  const overview = data?.overview

  return (
    <AppPage contentClassName="gap-6">
      <PageHeader
        title="片库数据画像"
        description="影片健康度、中字与画质覆盖率、偏好排行及 115 网盘空间占用分布。"
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setAuditTab('upgrade')
            setAuditOpen(true)
          }}
        >
          <SparklesIcon className="size-3.5" />
          洗版与体检
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={insights.isFetching}
          onClick={() => void insights.refetch()}
        >
          <RefreshCwIcon className={insights.isFetching ? 'size-3.5 animate-spin' : 'size-3.5'} />
          刷新
        </Button>
      </PageHeader>

      {insights.isPending ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div
              key={i}
              className="h-28 animate-pulse rounded-xl border border-border bg-card/50"
            />
          ))}
        </div>
      ) : insights.isError ? (
        <ErrorState
          message={describeApiError(insights.error)}
          onRetry={() => void insights.refetch()}
        />
      ) : !data || !overview || overview.total_movies === 0 ? (
        <EmptyState title="片库里还没有可统计的影片，同步 115 媒体库后自动展示画像" />
      ) : (
        <>
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricCard
              icon={<FilmIcon className="size-4 text-muted-foreground" />}
              label="片库总计"
              value={`${overview.total_movies.toLocaleString()} 部`}
              sub={`${overview.total_files.toLocaleString()} 个视频 · 平均评分 ${overview.avg_rating > 0 ? overview.avg_rating.toFixed(2) : '—'}`}
            />
            <MetricCard
              icon={<HardDriveIcon className="size-4 text-muted-foreground" />}
              label="115 占用空间"
              value={formatSize(overview.total_bytes)}
              sub={`均片 ${formatSize(overview.avg_bytes_per_movie)} · 总片长 ${formatHours(overview.total_duration_min)}`}
            />
            <MetricCard
              icon={<SubtitlesIcon className="size-4 text-muted-foreground" />}
              label="中文字幕覆盖"
              value={`${pct(overview.chinese_count, overview.total_movies)}%`}
              sub={`${overview.chinese_count} / ${overview.total_movies} 部（含外挂 ${overview.external_sub_count} 部）`}
              progress={pct(overview.chinese_count, overview.total_movies)}
            />
            <MetricCard
              icon={<BarChart3Icon className="size-4 text-muted-foreground" />}
              label="观影进度"
              value={`${pct(overview.watched_count, overview.total_movies)}%`}
              sub={`已看 ${overview.watched_count} 部 · 未看 ${overview.unwatched_count} 部`}
              progress={pct(overview.watched_count, overview.total_movies)}
            />
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-border bg-card/50 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold">画质与片库健康度</h2>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setAuditTab('upgrade')
                    setAuditOpen(true)
                  }}
                >
                  <ShieldCheckIcon className="size-3.5" />
                  去洗版升级
                </button>
              </div>
              <div className="space-y-3">
                <CoverageBar
                  label="✨ LTX 破解版"
                  count={overview.ltx_count}
                  total={overview.total_movies}
                  tone="bg-violet-500"
                  link={{ to: '/browse', search: { ltx: 'only' } }}
                />
                <CoverageBar
                  label="中文字幕"
                  count={overview.chinese_count}
                  total={overview.total_movies}
                  tone="bg-emerald-500"
                  link={{ to: '/browse', search: { chinese: true } }}
                />
                <CoverageBar
                  label="无码 / 破解版"
                  count={overview.uncensored_count}
                  total={overview.total_movies}
                  tone="bg-amber-500"
                />
                <CoverageBar
                  label="4K / 2160P 高码"
                  count={overview.four_k_count}
                  total={overview.total_movies}
                  tone="bg-sky-500"
                />
                <CoverageBar
                  label="已挂载外挂字幕"
                  count={overview.external_sub_count}
                  total={overview.total_movies}
                  tone="bg-violet-500"
                  link={{ to: '/browse', search: { subtitle: 'external' } }}
                />
                <CoverageBar
                  label="低画质可洗版 (<2GB)"
                  count={overview.small_video_count}
                  total={overview.total_movies}
                  tone="bg-orange-500"
                />
                <CoverageBar
                  label="缺失中文字幕"
                  count={Math.max(0, overview.total_movies - overview.chinese_count)}
                  total={overview.total_movies}
                  tone="bg-rose-500/85"
                  link={{ to: '/browse', search: { subtitle: 'missing' } }}
                />
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card/50 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold">单部体积分布</h2>
                <span className="font-mono text-[11px] text-muted-foreground">
                  总计 {formatSize(overview.total_bytes)}
                </span>
              </div>
              <div className="space-y-3">
                {data.size_buckets.map(bucket => {
                  const maxCount = Math.max(1, ...data.size_buckets.map(b => b.count))
                  const width = Math.max(
                    bucket.count > 0 ? 4 : 0,
                    Math.round((bucket.count / maxCount) * 100)
                  )
                  return (
                    <div key={bucket.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-medium">{bucket.label}</span>
                        <span className="font-mono text-muted-foreground tabular-nums">
                          {bucket.count} 部 · {formatSize(bucket.bytes)}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-gold/80 transition-all"
                          style={{ width: `${width}%` }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">演员与片商排行榜</h2>
                <p className="text-xs text-muted-foreground">
                  点击任意条目可直接跳转到片库筛选对应影片。
                </p>
              </div>
              <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setRankMode('count')}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    rankMode === 'count'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  按影片数
                </button>
                <button
                  type="button"
                  onClick={() => setRankMode('size')}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    rankMode === 'size'
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  按 115 空间占用
                </button>
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <RankCard
                title={rankMode === 'count' ? 'Top 12 收藏演员' : 'Top 10 最占空间演员'}
                items={rankMode === 'count' ? data.top_actors : data.top_actors_by_size}
                mode={rankMode}
                buildLink={name => ({ to: '/browse', search: { actor: name } })}
              />
              <RankCard
                title={rankMode === 'count' ? 'Top 10 收藏片商' : 'Top 10 最占空间片商'}
                items={rankMode === 'count' ? data.top_makers : data.top_makers_by_size}
                mode={rankMode}
                buildLink={name => ({ to: '/browse', search: { maker: name } })}
              />
            </div>
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <RankCard
              title="Top 10 热门系列"
              items={data.top_series}
              mode="count"
              buildLink={name => ({ to: '/browse', search: { series: name } })}
            />

            <div className="flex flex-col gap-4">
              <div className="rounded-xl border border-border bg-card/50 p-4">
                <h2 className="mb-3 text-sm font-semibold">高频标签</h2>
                {data.top_tags.length === 0 ? (
                  <p className="text-xs text-muted-foreground">暂无标签数据</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {data.top_tags.map(tag => (
                      <Link
                        key={tag.name}
                        to="/browse"
                        search={{ tag: tag.name }}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background/60 px-2.5 py-1 text-xs transition-colors hover:border-gold/50 hover:text-foreground"
                      >
                        <span>{tag.name}</span>
                        <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                          {tag.count}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-border bg-card/50 p-4">
                <h2 className="mb-3 text-sm font-semibold">发行年份分布</h2>
                {data.year_trend.length === 0 ? (
                  <p className="text-xs text-muted-foreground">暂无发行年份数据</p>
                ) : (
                  <div className="flex h-32 items-end gap-2 pt-2">
                    {data.year_trend.map(item => {
                      const maxYear = Math.max(1, ...data.year_trend.map(y => y.count))
                      const heightPct = Math.max(8, Math.round((item.count / maxYear) * 100))
                      return (
                        <Link
                          key={item.year}
                          to="/browse"
                          search={{ year: Number(item.year) }}
                          className="group flex min-w-0 flex-1 flex-col items-center gap-1"
                          title={`${item.year} 年：${item.count} 部 · ${formatSize(item.bytes)}`}
                        >
                          <span className="font-mono text-[10px] text-muted-foreground tabular-nums opacity-80 group-hover:text-foreground">
                            {item.count}
                          </span>
                          <div className="flex h-20 w-full items-end">
                            <div
                              className="w-full rounded-t bg-gold/70 transition-colors group-hover:bg-gold"
                              style={{ height: `${heightPct}%` }}
                            />
                          </div>
                          <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                            {item.year.slice(2)}
                          </span>
                        </Link>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-border bg-card/50 p-4">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold">单部空间占用 Top 12</h2>
                <p className="text-xs text-muted-foreground">
                  找出最占 115 空间的超大高码片或合集，点击可查看详情与文件列表。
                </p>
              </div>
            </div>
            <div className="divide-y divide-border/70">
              {data.largest_movies.map((m, idx) => (
                <Link
                  key={m.id}
                  to="/movie/$id"
                  params={{ id: String(m.id) }}
                  className="flex items-center justify-between gap-3 py-2.5 text-xs transition-colors hover:text-gold"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="w-5 shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                      #{idx + 1}
                    </span>
                    <span className="shrink-0 font-mono font-semibold">{m.code}</span>
                    <span className="truncate text-muted-foreground">{m.title}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {m.ltx ? (
                      <Badge
                        variant="outline"
                        className="border-violet-500/45 bg-violet-500/10 text-violet-500"
                      >
                        LTX
                      </Badge>
                    ) : null}
                    {m.is_4k ? <Badge variant="outline">4K</Badge> : null}
                    {m.uncensored ? <Badge variant="outline">无码</Badge> : null}
                    {m.chinese ? <Badge variant="outline">中字</Badge> : null}
                    {m.file_count > 1 ? <Badge variant="outline">{m.file_count} 文件</Badge> : null}
                    <span className="w-20 text-right font-mono font-medium tabular-nums">
                      {formatSize(m.size_bytes)}
                    </span>
                    <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
                  </div>
                </Link>
              ))}
            </div>
          </section>
        </>
      )}

      {auditOpen ? (
        <LibraryAuditDialog open={auditOpen} onOpenChange={setAuditOpen} initialTab={auditTab} />
      ) : null}
    </AppPage>
  )
}

function MetricCard({
  icon,
  label,
  value,
  sub,
  progress
}: {
  icon: React.ReactNode
  label: string
  value: string
  sub: string
  progress?: number
}) {
  return (
    <div className="rounded-xl border border-border bg-card/55 px-4 py-3.5">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        {icon}
      </div>
      <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
        {value}
      </div>
      {progress !== undefined ? (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-gold"
            style={{ width: `${Math.min(100, progress)}%` }}
          />
        </div>
      ) : null}
      <p className="mt-2 text-[11px] text-muted-foreground">{sub}</p>
    </div>
  )
}

function CoverageBar({
  label,
  count,
  total,
  tone,
  link
}: {
  label: string
  count: number
  total: number
  tone: string
  link?: { to: '/browse'; search: Record<string, unknown> }
}) {
  const ratio = pct(count, total)
  const content = (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className={link ? 'transition-colors hover:text-gold' : ''}>{label}</span>
        <span className="font-mono text-muted-foreground tabular-nums">
          {count} 部 ({ratio}%)
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${ratio}%` }} />
      </div>
    </div>
  )
  if (!link) return content
  return (
    <Link to={link.to} search={link.search} className="block">
      {content}
    </Link>
  )
}

function RankCard({
  title,
  items,
  mode,
  buildLink
}: {
  title: string
  items: InsightRank[]
  mode: 'count' | 'size'
  buildLink: (name: string) => { to: '/browse'; search: Record<string, unknown> }
}) {
  const maxVal = Math.max(1, ...items.map(item => (mode === 'count' ? item.count : item.bytes)))

  return (
    <div className="rounded-xl border border-border bg-card/50 p-4">
      <h3 className="mb-3 text-sm font-semibold">{title}</h3>
      {items.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">暂无数据</p>
      ) : (
        <div className="space-y-2.5">
          {items.map((item, idx) => {
            const val = mode === 'count' ? item.count : item.bytes
            const width = Math.max(4, Math.round((val / maxVal) * 100))
            const target = buildLink(item.name)
            return (
              <Link
                key={item.name}
                to={target.to}
                search={target.search}
                className="group block space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="w-5 shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                      {idx + 1}.
                    </span>
                    <span className="truncate font-medium transition-colors group-hover:text-gold">
                      {item.name}
                    </span>
                  </div>
                  <div className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                    {mode === 'count'
                      ? `${item.count} 部 · ${formatSize(item.bytes)}`
                      : `${formatSize(item.bytes)} · ${item.count} 部`}
                    {item.watched > 0 ? ` · 已看 ${item.watched}` : ''}
                  </div>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-gold/75 transition-all group-hover:bg-gold"
                    style={{ width: `${width}%` }}
                  />
                </div>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
