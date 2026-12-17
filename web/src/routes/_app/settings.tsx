import { createFileRoute } from '@tanstack/react-router'
import {
  BellIcon,
  CloudIcon,
  FolderInputIcon,
  GlobeIcon,
  PuzzleIcon,
  RssIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TvIcon,
  type LucideIcon
} from 'lucide-react'
import { Fragment, type ReactNode, useEffect, useRef } from 'react'

import { AppPage } from '@/components/app-page'
import { PageHeader } from '@/components/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AppearanceSection } from '@/features/settings/appearance-section'
import { BridgeSection } from '@/features/settings/bridge-section'
import { DataSection } from '@/features/settings/data-section'
import { EmbySection } from '@/features/settings/emby-section'
import { JavDBSection } from '@/features/settings/javdb-section'
import { NetworkSection } from '@/features/settings/network-section'
import { NotifySection } from '@/features/settings/notify-section'
import { OrganizeSection } from '@/features/settings/organize-section'
import { PanSection } from '@/features/settings/pan-section'
import { PrivacySection } from '@/features/settings/privacy-section'
import { ScrapingSection } from '@/features/settings/scraping-section'
import { SubscriptionSection } from '@/features/settings/subscription-section'
import { TasksSection } from '@/features/settings/tasks-section'
import { cn } from 'cn'

const tabs = [
  {
    id: 'pan',
    group: '存储与媒体',
    label: '115 网盘',
    icon: CloudIcon,
    sections: [<PanSection key="pan" />, <TasksSection key="tasks" />]
  },
  {
    id: 'organize',
    group: '存储与媒体',
    label: '自动整理',
    icon: FolderInputIcon,
    sections: [<OrganizeSection key="organize" />]
  },
  {
    id: 'emby',
    group: '存储与媒体',
    label: 'Emby',
    icon: TvIcon,
    sections: [<EmbySection key="emby" />]
  },
  {
    id: 'scraping',
    group: '刮削与订阅',
    label: '刮削与 JavDB',
    icon: SparklesIcon,
    sections: [<ScrapingSection key="scraping" />, <JavDBSection key="javdb" />]
  },
  {
    id: 'subscription',
    group: '刮削与订阅',
    label: '订阅偏好',
    icon: RssIcon,
    sections: [<SubscriptionSection key="subscription" />]
  },
  {
    id: 'bridge',
    group: '扩展与通知',
    label: '油猴插件',
    icon: PuzzleIcon,
    sections: [<BridgeSection key="bridge" />]
  },
  {
    id: 'notify',
    group: '扩展与通知',
    label: '消息通知',
    icon: BellIcon,
    sections: [<NotifySection key="notify" />]
  },
  {
    id: 'network',
    group: '系统',
    label: '网络代理',
    icon: GlobeIcon,
    sections: [<NetworkSection key="network" />]
  },
  {
    id: 'general',
    group: '系统',
    label: '通用与数据',
    icon: SlidersHorizontalIcon,
    sections: [
      <AppearanceSection key="appearance" />,
      <PrivacySection key="privacy" />,
      <DataSection key="data" />
    ]
  }
] as const satisfies {
  id: string
  group: string
  label: string
  icon: LucideIcon
  sections: ReactNode[]
}[]

type SettingsTab = (typeof tabs)[number]['id']

const groups = ['存储与媒体', '刮削与订阅', '扩展与通知', '系统'] as const

export const Route = createFileRoute('/_app/settings')({
  validateSearch: (search: Record<string, unknown>): { tab?: SettingsTab } =>
    tabs.some(tab => tab.id === search.tab) ? { tab: search.tab as SettingsTab } : {},
  component: SettingsPage
})

function SettingsPage() {
  const { tab = 'pan' } = Route.useSearch()
  const navigate = Route.useNavigate()
  const tabListRef = useRef<HTMLDivElement>(null)

  const selectTab = (value: SettingsTab) =>
    void navigate({ search: value === 'pan' ? {} : { tab: value } })

  useEffect(() => {
    const list = tabListRef.current
    const active = list?.querySelector<HTMLElement>(`[data-settings-tab="${tab}"]`)
    if (!list || !active) return
    const left = active.offsetLeft - (list.clientWidth - active.clientWidth) / 2
    list.scrollTo({
      left: Math.max(0, Math.min(left, list.scrollWidth - list.clientWidth)),
      behavior: 'smooth'
    })
  }, [tab])

  return (
    <AppPage showBackTop={false}>
      <PageHeader title="设置" description="管理 115 网盘、整理规则、刮削来源、插件与通知配置" />

      <Tabs
        value={tab}
        className="gap-5 lg:grid lg:grid-cols-[210px_minmax(0,1fr)] lg:items-start lg:gap-6"
        onValueChange={value => selectTab(value as SettingsTab)}
      >
        <div className="-mx-4 overflow-x-auto px-4 lg:hidden">
          <TabsList
            ref={tabListRef}
            aria-label="设置分类"
            className="h-auto w-max [scrollbar-width:none] flex-row! gap-1 bg-transparent p-0 [&::-webkit-scrollbar]:hidden"
          >
            {tabs.map(item => (
              <TabsTrigger
                key={item.id}
                value={item.id}
                data-settings-tab={item.id}
                className="h-9 w-auto! flex-none gap-1.5 rounded-lg border border-transparent px-3 data-active:border-border data-active:bg-muted data-active:shadow-none"
              >
                <item.icon className="size-3.5 opacity-80" strokeWidth={1.6} />
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <aside className="sticky top-[76px] hidden space-y-4 rounded-xl border border-border bg-card/40 p-3 lg:block">
          {groups.map(group => (
            <div key={group} className="space-y-1">
              <p className="px-2.5 pb-0.5 font-mono text-[10px] tracking-[0.12em] text-muted-foreground/75 uppercase">
                {group}
              </p>
              {tabs
                .filter(item => item.group === group)
                .map(item => {
                  const active = item.id === tab
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectTab(item.id)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors',
                        active
                          ? 'bg-gold/12 font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                      )}
                    >
                      <item.icon
                        className={cn('size-3.5 shrink-0', active ? 'text-gold' : 'opacity-75')}
                        strokeWidth={1.6}
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  )
                })}
            </div>
          ))}
        </aside>

        <div className="min-w-0">
          {tabs.map(item => (
            <TabsContent key={item.id} value={item.id} className="mt-0 min-w-0">
              <Card>
                <CardContent className="space-y-8">
                  {item.sections.map((section, index) => (
                    <Fragment key={index}>
                      {index > 0 ? <Separator /> : null}
                      {section}
                    </Fragment>
                  ))}
                </CardContent>
              </Card>
            </TabsContent>
          ))}
        </div>
      </Tabs>
    </AppPage>
  )
}
