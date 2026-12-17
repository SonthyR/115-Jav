import { SearchIcon, XIcon } from 'lucide-react'
import { useDeferredValue, useState } from 'react'

import { useLibraryFacets } from '@/api/library'
import { AppPage } from '@/components/app-page'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from 'cn'
import { ActorTile } from './actor-tile'

// Portraits are many; they render a batch at a time as the list is extended.
const batch = 120

type Sort = 'count' | 'name'

export function ActorsPage() {
  const facets = useLibraryFacets()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('count')
  const [minCount, setMinCount] = useState<number>(0)
  const [shown, setShown] = useState(batch)
  const deferred = useDeferredValue(query.trim().toLowerCase())

  const actors = (facets.data?.actors ?? []).filter(actor => {
    if (minCount > 0 && actor.count < minCount) return false
    if (!deferred) return true
    if (actor.name.toLowerCase().includes(deferred)) return true
    if (actor.alias?.toLowerCase().includes(deferred)) return true
    return actor.names?.some(n => n.toLowerCase().includes(deferred)) ?? false
  })
  const sorted =
    sort === 'name' ? actors.toSorted((a, b) => a.name.localeCompare(b.name, 'ja')) : actors

  return (
    <AppPage>
      <PageHeader
        title="演员"
        description={
          facets.data
            ? `媒体库里共 ${facets.data.actors.length} 位演员${
                deferred || minCount > 0 ? ` · 当前筛选 ${sorted.length} 位` : ''
              }`
            : '媒体库里的演员'
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            placeholder="搜索演员（支持中/日文名）"
            className="pr-8 pl-9"
            onChange={event => {
              setQuery(event.target.value)
              setShown(batch)
            }}
          />
          {query ? (
            <button
              type="button"
              title="清空搜索"
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => {
                setQuery('')
                setShown(batch)
              }}
            >
              <XIcon className="size-3.5" />
            </button>
          ) : null}
        </div>
        <Toggle active={sort === 'count'} onClick={() => setSort('count')}>
          按作品数
        </Toggle>
        <Toggle active={sort === 'name'} onClick={() => setSort('name')}>
          按名字
        </Toggle>
        <span className="mx-0.5 hidden h-4 w-px bg-border sm:inline-block" />
        {(
          [
            [0, '全部'],
            [5, '≥ 5 部'],
            [10, '≥ 10 部']
          ] as const
        ).map(([n, label]) => (
          <Toggle
            key={n}
            active={minCount === n}
            onClick={() => {
              setMinCount(n)
              setShown(batch)
            }}
          >
            {label}
          </Toggle>
        ))}
      </div>

      {facets.isPending ? (
        <p className="text-sm text-muted-foreground">正在读取演员…</p>
      ) : facets.isError ? (
        <ErrorState
          message="演员列表加载失败"
          onRetry={() => void facets.refetch()}
          retrying={facets.isFetching}
        />
      ) : sorted.length === 0 ? (
        <EmptyState
          className="py-12"
          title={deferred || minCount > 0 ? '没有符合条件的演员' : '媒体库里还没有演员'}
        />
      ) : (
        <>
          <div className="grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8">
            {sorted.slice(0, shown).map(actor => (
              <ActorTile key={actor.name} actor={actor} />
            ))}
          </div>
          {sorted.length > shown ? (
            <Button
              variant="outline"
              className="self-center"
              onClick={() => setShown(value => value + batch)}
            >
              显示更多（还有 {sorted.length - shown} 位）
            </Button>
          ) : null}
        </>
      )}
    </AppPage>
  )
}

function Toggle({
  active,
  onClick,
  children
}: {
  active: boolean
  onClick: () => void
  children: string
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={active ? 'default' : 'outline'}
      className={cn('rounded-full')}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}
