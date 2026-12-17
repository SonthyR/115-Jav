import { useNavigate } from '@tanstack/react-router'
import {
  BarChart3Icon,
  BellIcon,
  CompassIcon,
  DicesIcon,
  FilmIcon,
  FolderInputIcon,
  HomeIcon,
  LayoutDashboardIcon,
  PlayIcon,
  PuzzleIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
  UserRoundIcon,
  type LucideIcon
} from 'lucide-react'
import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import { useLibraryFacets, useLibraryMovies } from '@/api/library'
import { useRunOrganize } from '@/api/organize'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { LibraryAuditDialog } from '@/features/library/audit-dialog'
import { RandomPickerDialog } from '@/features/library/random-dialog'
import { cn } from 'cn'

type PaletteItem = {
  id: string
  group: string
  label: string
  hint?: string
  icon: LucideIcon
  keywords?: string
  run: () => void
}

export function CommandPalette() {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [randomOpen, setRandomOpen] = useState(false)
  const [auditOpen, setAuditOpen] = useState(false)
  const runOrganize = useRunOrganize()

  const trimmed = useDeferredValue(query.trim())
  const facets = useLibraryFacets()
  const movies = useLibraryMovies(1, trimmed.length >= 2 ? { q: trimmed } : {}, 6)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen(value => !value)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const items = useMemo<PaletteItem[]>(() => {
    const q = trimmed.toLowerCase()
    const go = (to: string, search?: Record<string, unknown>) => {
      setOpen(false)
      setQuery('')
      void navigate({ to, search: search as never })
    }

    const commands: PaletteItem[] = [
      {
        id: 'act:random',
        group: '快捷操作',
        label: '今天看什么（随机抽片）',
        hint: '按条件抽取',
        icon: DicesIcon,
        keywords: 'random suiji chou 今日',
        run: () => {
          setOpen(false)
          setRandomOpen(true)
        }
      },
      {
        id: 'act:audit',
        group: '快捷操作',
        label: '打开洗版与片库体检工作台',
        hint: '去重 / 洗版 / 补字幕',
        icon: SparklesIcon,
        keywords: 'audit upgrade xiban quchong 体检 洗版 字幕',
        run: () => {
          setOpen(false)
          setAuditOpen(true)
        }
      },
      {
        id: 'act:organize',
        group: '快捷操作',
        label: '立即执行自动整理',
        hint: '扫描整理前目录',
        icon: PlayIcon,
        keywords: 'organize zhengli 立即整理',
        run: () => {
          setOpen(false)
          runOrganize.mutate(undefined, {
            onSuccess: () => toast.success('已触发立即整理，稍后可在整理日志查看结果'),
            onError: err => toast.error(describeApiError(err))
          })
        }
      },
      {
        id: 'nav:home',
        group: '页面导航',
        label: '观看首页',
        icon: HomeIcon,
        keywords: 'home watch 首页',
        run: () => go('/')
      },
      {
        id: 'nav:browse',
        group: '页面导航',
        label: '片库影片',
        icon: FilmIcon,
        keywords: 'browse library 片库',
        run: () => go('/browse')
      },
      {
        id: 'nav:insights',
        group: '页面导航',
        label: '片库数据画像 & 空间统计',
        hint: 'Top 排行 / 115 空间',
        icon: BarChart3Icon,
        keywords: 'insights stats 统计 画像 空间',
        run: () => go('/insights')
      },
      {
        id: 'nav:actors',
        group: '页面导航',
        label: '演员列表',
        icon: UserRoundIcon,
        keywords: 'actors 演员',
        run: () => go('/actors')
      },
      {
        id: 'nav:discover',
        group: '页面导航',
        label: '发现与订阅',
        icon: CompassIcon,
        keywords: 'discover javdb 发现 订阅',
        run: () => go('/discover')
      },
      {
        id: 'nav:me',
        group: '管理与设置',
        label: '管理概览',
        icon: LayoutDashboardIcon,
        keywords: 'me dashboard 管理 概览',
        run: () => go('/me')
      },
      {
        id: 'nav:organize',
        group: '管理与设置',
        label: '下载与整理（离线任务 / 失败 / 黑名单）',
        icon: FolderInputIcon,
        keywords: 'organize offline blacklist 下载 整理 离线 黑名单',
        run: () => go('/organize')
      },
      {
        id: 'nav:bridge',
        group: '管理与设置',
        label: '油猴插件设置与一键安装',
        icon: PuzzleIcon,
        keywords: 'bridge userscript 油猴 脚本',
        run: () => go('/settings', { tab: 'bridge' })
      },
      {
        id: 'nav:notify',
        group: '管理与设置',
        label: '消息通知（Telegram / Bark / Webhook）',
        icon: BellIcon,
        keywords: 'notify telegram bark webhook 通知',
        run: () => go('/settings', { tab: 'notify' })
      },
      {
        id: 'nav:settings',
        group: '管理与设置',
        label: '全部设置',
        icon: SettingsIcon,
        keywords: 'settings 设置 115 代理 刮削',
        run: () => go('/settings')
      }
    ]

    const list: PaletteItem[] = []

    if (q.length >= 1) {
      list.push({
        id: 'search:library',
        group: '搜索',
        label: `在片库中搜索「${trimmed}」`,
        hint: '片库筛选',
        icon: FilmIcon,
        run: () => go('/browse', { q: trimmed })
      })
      list.push({
        id: 'search:discover',
        group: '搜索',
        label: `去 JavDB 发现页搜索「${trimmed}」`,
        hint: '全站检索',
        icon: CompassIcon,
        run: () => go('/discover', { q: trimmed })
      })
    }

    if (q.length >= 2 && movies.data?.movies.length) {
      for (const m of movies.data.movies) {
        list.push({
          id: `movie:${m.id}`,
          group: '片库影片',
          label: `${m.code}  ${m.title}`,
          hint: m.rating > 0 ? `★ ${m.rating.toFixed(1)}` : undefined,
          icon: FilmIcon,
          run: () => {
            setOpen(false)
            setQuery('')
            void navigate({ to: '/movie/$id', params: { id: String(m.id) } })
          }
        })
      }
    }

    if (q.length >= 1 && facets.data?.actors.length) {
      const matchedActors = facets.data.actors
        .filter(
          a =>
            a.name.toLowerCase().includes(q) ||
            a.alias?.toLowerCase().includes(q) ||
            a.names?.some(n => n.toLowerCase().includes(q))
        )
        .slice(0, 5)
      for (const actor of matchedActors) {
        list.push({
          id: `actor:${actor.name}`,
          group: '片库演员',
          label: actor.name,
          hint: `${actor.count} 部`,
          icon: UserRoundIcon,
          run: () => go('/browse', { actor: actor.name })
        })
      }
    }

    for (const cmd of commands) {
      if (
        !q ||
        cmd.label.toLowerCase().includes(q) ||
        cmd.hint?.toLowerCase().includes(q) ||
        cmd.keywords?.toLowerCase().includes(q)
      ) {
        list.push(cmd)
      }
    }

    return list
  }, [trimmed, movies.data, facets.data, navigate, runOrganize])

  const safeIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : 0

  return (
    <>
      <button
        type="button"
        title="搜索影片、演员或快捷跳转 (Ctrl+K)"
        onClick={() => setOpen(true)}
        className="inline-flex h-8 items-center gap-2 rounded-full border border-border bg-card/55 px-2.5 text-xs text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground sm:px-3"
      >
        <SearchIcon className="size-3.5 shrink-0" />
        <span className="hidden sm:inline">搜索或跳转…</span>
        <kbd className="hidden rounded border border-border/80 bg-muted/60 px-1.5 py-px font-mono text-[10px] text-muted-foreground md:inline">
          Ctrl K
        </kbd>
      </button>

      <Dialog
        open={open}
        onOpenChange={next => {
          setOpen(next)
          if (!next) {
            setQuery('')
            setActiveIndex(0)
          }
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="w-[min(94vw,620px)] gap-0 overflow-hidden border-border/80 bg-popover/95 p-0 shadow-[0_24px_70px_rgba(0,0,0,0.45)] backdrop-blur-2xl sm:max-w-xl"
        >
          <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
            <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={event => {
                setQuery(event.target.value)
                setActiveIndex(0)
              }}
              onKeyDown={event => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  setActiveIndex(cur => (items.length ? (cur + 1) % items.length : 0))
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  setActiveIndex(cur =>
                    items.length ? (cur - 1 + items.length) % items.length : 0
                  )
                } else if (event.key === 'Enter' && items[safeIndex]) {
                  event.preventDefault()
                  items[safeIndex]!.run()
                }
              }}
              placeholder="搜番号、演员，或快速跳转页面 / 执行操作…"
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/70"
            />
            <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              ESC
            </span>
          </div>

          <div className="max-h-[min(62vh,440px)] overflow-y-auto p-2">
            {items.length === 0 ? (
              <p className="py-10 text-center text-xs text-muted-foreground">没有匹配的结果</p>
            ) : (
              <div className="space-y-1">
                {items.map((item, idx) => {
                  const prevGroup = idx > 0 ? items[idx - 1]?.group : undefined
                  const showGroup = item.group !== prevGroup
                  const active = idx === safeIndex
                  return (
                    <div key={item.id}>
                      {showGroup ? (
                        <div className="px-2.5 pt-2 pb-1 font-mono text-[10px] tracking-[0.12em] text-muted-foreground uppercase">
                          {item.group}
                        </div>
                      ) : null}
                      <button
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={item.run}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors',
                          active
                            ? 'bg-gold/15 text-foreground'
                            : 'text-foreground/85 hover:bg-muted'
                        )}
                      >
                        <item.icon
                          className={cn(
                            'size-4 shrink-0',
                            active ? 'text-gold' : 'text-muted-foreground'
                          )}
                          strokeWidth={1.6}
                        />
                        <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                        {item.hint ? (
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                            {item.hint}
                          </span>
                        ) : null}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {randomOpen ? <RandomPickerDialog open={randomOpen} onOpenChange={setRandomOpen} /> : null}
      {auditOpen ? (
        <LibraryAuditDialog open={auditOpen} onOpenChange={setAuditOpen} initialTab="upgrade" />
      ) : null}
    </>
  )
}
