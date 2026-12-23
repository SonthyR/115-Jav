import { RotateCcwIcon, SearchIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { useLite } from '@/api/auth'
import type {
  LibraryFacetKind,
  LibraryFilter,
  LibraryLTX,
  LibraryProblem,
  LibrarySort,
  LibrarySubtitle,
  LibraryWatched
} from '@/api/library'
import { cn } from 'cn'
import { ChoiceChip, chipClass, FacetFilters } from './facet-filters'

const sortLabels: Record<LibrarySort, string> = {
  added: '最近入库',
  release: '发行日期',
  code: '番号',
  rating: '评分'
}

const watchedLabels: Record<LibraryWatched | 'all', string> = {
  all: '看过与否',
  no: '没看过',
  yes: '看过'
}

const subtitleLabels: Record<LibrarySubtitle | 'all', string> = {
  all: '字幕状态',
  has: '有中字/外挂',
  external: '有外挂字幕',
  missing: '缺字幕'
}

const ltxLabels: Record<LibraryLTX | 'all', string> = {
  all: 'LTX 版本',
  only: '仅 LTX 破解',
  none: '非 LTX 版本'
}

export const problemLabels: Record<LibraryProblem, string> = {
  failed: '刮削失败',
  nocover: '缺封面',
  versions: '多个文件'
}

// Typing waits this long before the listing is filtered.
const searchDelay = 300

// Search, the switches and the facet chips sit in one band between two thin
// lines; on phones the chips scroll sideways instead of stacking up.
export function LibraryFilters({
  filter,
  locked,
  total,
  onChange
}: {
  filter: LibraryFilter
  locked?: LibraryFacetKind
  // How many movies match, once known.
  total?: number
  onChange: (filter: LibraryFilter) => void
}) {
  const lite = useLite()
  const [text, setText] = useState(filter.q ?? '')
  const emitted = useRef(filter.q ?? '')
  const latest = useRef({ filter, onChange })

  useEffect(() => {
    latest.current = { filter, onChange }
  })

  useEffect(() => {
    const q = filter.q ?? ''
    if (q === emitted.current) return
    emitted.current = q
    setText(q)
  }, [filter.q])

  useEffect(() => {
    const q = text.trim()
    if (q === (filter.q ?? '')) return
    const timer = setTimeout(() => {
      emitted.current = q
      const current = latest.current
      current.onChange({ ...current.filter, q: q || undefined })
    }, searchDelay)
    return () => clearTimeout(timer)
  }, [text, filter.q])

  const effectiveSubtitle: LibrarySubtitle | 'all' =
    filter.subtitle ?? (filter.chinese ? 'has' : 'all')
  const hasActiveFilters = Boolean(
    filter.q ||
    filter.chinese ||
    filter.subtitle ||
    filter.ltx ||
    filter.watched ||
    filter.problem ||
    (locked !== 'actor' && filter.actor) ||
    (locked !== 'maker' && filter.maker) ||
    (locked !== 'series' && filter.series) ||
    (locked !== 'tag' && filter.tag) ||
    (locked !== 'year' && filter.year)
  )

  function clearAllFilters() {
    setText('')
    emitted.current = ''
    const preserved: LibraryFilter = {}
    if (filter.sort) preserved.sort = filter.sort
    if (filter.collection) preserved.collection = filter.collection
    if (locked === 'actor' && filter.actor) preserved.actor = filter.actor
    if (locked === 'maker' && filter.maker) preserved.maker = filter.maker
    if (locked === 'series' && filter.series) preserved.series = filter.series
    if (locked === 'tag' && filter.tag) preserved.tag = filter.tag
    if (locked === 'year' && filter.year) preserved.year = filter.year
    onChange(preserved)
  }

  return (
    <div className="space-y-3.5 border-y border-border py-4">
      <div className="flex items-center gap-2.5">
        <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full border border-border bg-card/55 px-3.5 transition-colors focus-within:border-foreground/35 sm:h-9 sm:max-w-[340px]">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
          <input
            value={text}
            placeholder="番号、标题或演员"
            aria-label="在片库里筛选"
            className="min-w-0 flex-1 bg-transparent text-xs tracking-wide outline-none placeholder:text-muted-foreground/75"
            onChange={event => setText(event.target.value)}
          />
          {text ? (
            <button
              type="button"
              title="清空搜索"
              className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              onClick={() => {
                setText('')
                emitted.current = ''
                onChange({ ...filter, q: undefined })
              }}
            >
              <XIcon className="size-3.5" />
            </button>
          ) : null}
        </label>
        <span className="ml-auto shrink-0 font-mono text-[11px] tracking-[0.04em] text-muted-foreground tabular-nums">
          {total === undefined ? null : `共 ${total} 部`}
        </span>
        <ChoiceChip
          plain
          value={filter.sort ?? 'added'}
          choices={sortLabels}
          onChange={sort => onChange({ ...filter, sort: sort === 'added' ? undefined : sort })}
        />
      </div>
      <div className="-mx-4 flex [scrollbar-width:none] items-center gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
        <ChoiceChip
          value={effectiveSubtitle}
          choices={subtitleLabels}
          onChange={subtitle =>
            onChange({
              ...filter,
              chinese: undefined,
              subtitle: subtitle === 'all' ? undefined : subtitle
            })
          }
        />
        <ChoiceChip
          value={filter.ltx ?? 'all'}
          choices={ltxLabels}
          onChange={ltx => onChange({ ...filter, ltx: ltx === 'all' ? undefined : ltx })}
        />
        {lite ? null : (
          <ChoiceChip
            value={filter.watched ?? 'all'}
            choices={watchedLabels}
            onChange={watched =>
              onChange({ ...filter, watched: watched === 'all' ? undefined : watched })
            }
          />
        )}
        {filter.problem ? (
          <button
            type="button"
            className={cn(chipClass('picked'), 'border-warning text-warning')}
            title="去掉这个条件"
            onClick={() => onChange({ ...filter, problem: undefined })}
          >
            只看{problemLabels[filter.problem]}
            <XIcon className="size-3.5" strokeWidth={1.75} />
          </button>
        ) : null}
        <span className="mx-1 h-4 w-px shrink-0 bg-foreground/15" />
        <FacetFilters filter={filter} locked={locked} onChange={onChange} />
        {hasActiveFilters ? (
          <button
            type="button"
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            onClick={clearAllFilters}
          >
            <RotateCcwIcon className="size-3" />
            重置筛选
          </button>
        ) : null}
      </div>
    </div>
  )
}
