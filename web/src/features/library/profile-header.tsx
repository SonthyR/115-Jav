import { Building2Icon, FilmIcon, LayersIcon, TagIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import {
  findFacet,
  type LibraryFacetKind,
  useLibraryFacets,
  useLibraryInsights
} from '@/api/library'
import { Badge } from '@/components/ui/badge'
import { ActorPortrait } from '@/features/watch/actor-portrait'
import { formatSize } from '@/lib/format'
import { facetLabels } from './facet-filters'

const lists = {
  actor: 'actors',
  maker: 'makers',
  series: 'series',
  tag: 'tags',
  year: 'years'
} as const

const kindIcon = {
  actor: FilmIcon,
  maker: Building2Icon,
  series: LayersIcon,
  tag: TagIcon,
  year: FilmIcon
} as const

export function ProfileHeader({
  kind,
  name,
  actions
}: {
  kind: LibraryFacetKind
  name: string
  actions?: ReactNode
}) {
  const facets = useLibraryFacets()
  const insights = useLibraryInsights(kind === 'actor' || kind === 'maker')
  const facet = findFacet(facets.data?.[lists[kind]], name)
  const otherNames = facet?.names?.filter(other => other !== name) ?? []
  const KindIcon = kindIcon[kind]

  const rankItem =
    kind === 'actor'
      ? insights.data?.top_actors.find(item => item.name === name)
      : kind === 'maker'
        ? insights.data?.top_makers.find(item => item.name === name)
        : undefined

  return (
    <section className="relative overflow-hidden rounded-2xl border border-border/70 bg-gradient-to-br from-card via-card/90 to-muted/45 p-5 shadow-sm sm:p-6">
      <div className="pointer-events-none absolute -top-20 -right-16 size-56 rounded-full bg-gold/10 blur-3xl" />
      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-4 sm:gap-5">
          {kind === 'actor' ? (
            <ActorPortrait
              key={name}
              name={name}
              alias={facet?.alias}
              avatar={facet?.avatar}
              className="size-20 shrink-0 shadow-md ring-2 ring-border/70 sm:size-24"
            />
          ) : (
            <div className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-muted/80 text-gold ring-1 ring-border/70 sm:size-20">
              <KindIcon className="size-7 sm:size-8" strokeWidth={1.6} />
            </div>
          )}
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="text-xs">
                {facetLabels[kind]}
              </Badge>
              {facet ? (
                <span className="text-xs text-muted-foreground">
                  片库收录 <strong className="text-foreground">{facet.count}</strong> 部
                </span>
              ) : facets.isPending ? (
                <span className="text-xs text-muted-foreground">统计中…</span>
              ) : null}
              {rankItem && rankItem.bytes > 0 ? (
                <span className="text-xs text-muted-foreground">
                  · 占用 <strong className="text-foreground">{formatSize(rankItem.bytes)}</strong>
                </span>
              ) : null}
            </div>
            <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">
              {name}
            </h1>
            {otherNames.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">别名</span>
                {otherNames.slice(0, 6).map(alias => (
                  <Badge key={alias} variant="secondary" className="font-normal">
                    {alias}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        {actions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">{actions}</div>
        ) : null}
      </div>
    </section>
  )
}
