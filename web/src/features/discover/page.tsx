import { AppPage } from '@/components/app-page'
import { PageHeader } from '@/components/page-header'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getRouteApi } from '@tanstack/react-router'
import {
  categoryFromSearch,
  updateCategorySearch,
  updateSortSearch,
  type DiscoverView
} from './search'
import { BrowseResults } from './browse-results'
import { CategoryContent } from './category-content'
import { DISCOVER_PAGE_SIZE as PAGE_SIZE } from './constants'
import { SearchForm, SearchResults } from '@/features/search/page'

const route = getRouteApi('/_app/discover')

export function DiscoverPage() {
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const view = search.view ?? 'released'
  const page = search[`${view}Page`] ?? 1
  const setPage = (view: DiscoverView, page: number) =>
    void navigate({
      search: previous => ({ ...previous, [`${view}Page`]: page > 1 ? page : undefined })
    })

  return (
    <AppPage
      className="pb-[calc(86px+env(safe-area-inset-bottom))] md:pb-20"
      contentClassName="gap-5"
    >
      <PageHeader
        title="发现"
        description="浏览最新发行、即将发行和分类内容，或搜索 JavDB 的所有影片"
      />
      <div className="flex flex-col gap-3 border-b border-border pb-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          value={search.q ? '' : view}
          onValueChange={value => {
            if (!value) return
            void navigate({
              search: previous => ({
                ...previous,
                q: undefined,
                searchPage: undefined,
                view: value === 'released' ? undefined : (value as DiscoverView)
              }),
              replace: true,
              resetScroll: false
            })
          }}
        >
          <TabsList
            variant="line"
            className="h-auto w-full [scrollbar-width:none] justify-start gap-6 overflow-x-auto pb-0 sm:w-auto sm:gap-7"
          >
            <TabsTrigger
              value="released"
              className="h-10 flex-none px-0 text-xs tracking-[0.04em] after:bottom-0"
            >
              最新发行
            </TabsTrigger>
            <TabsTrigger
              value="upcoming"
              className="h-10 flex-none px-0 text-xs tracking-[0.04em] after:bottom-0"
            >
              即将发行
            </TabsTrigger>
            <TabsTrigger
              value="category"
              className="h-10 flex-none px-0 text-xs tracking-[0.04em] after:bottom-0"
            >
              分类浏览
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <SearchForm
          key={`form:${search.q ?? ''}`}
          keyword={search.q ?? ''}
          onSearch={q =>
            void navigate({
              search: previous => ({ ...previous, q: q || undefined, searchPage: undefined })
            })
          }
        />
      </div>
      {search.q ? (
        <SearchResults
          key={`results:${search.q}`}
          keyword={search.q}
          page={search.searchPage ?? 1}
          onPageChange={next =>
            void navigate({
              search: previous => ({ ...previous, searchPage: next > 1 ? next : undefined }),
              resetScroll: false
            })
          }
        />
      ) : (
        <div className="min-w-0 space-y-6">
          {view === 'category' ? (
            <CategoryContent
              category={categoryFromSearch(search)}
              onCategoryChange={filters =>
                void navigate({ search: previous => updateCategorySearch(previous, filters) })
              }
              sort={search.sort ?? 'release'}
              onSortChange={sort =>
                void navigate({ search: previous => updateSortSearch(previous, sort) })
              }
              page={page}
              onPageChange={next => setPage('category', next)}
            />
          ) : (
            <BrowseResults
              key={view}
              params={{
                page,
                limit: PAGE_SIZE,
                order: 'desc',
                ...(view === 'released' ? { main: ['m'], sort: 'update' } : { sort: 'release' })
              }}
              featured={view === 'released' && page === 1}
              onPageChange={next => setPage(view, next)}
            />
          )}
        </div>
      )}
    </AppPage>
  )
}
