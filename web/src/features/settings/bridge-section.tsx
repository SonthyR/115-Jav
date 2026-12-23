import {
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  GripVerticalIcon,
  LoaderCircleIcon,
  PuzzleIcon,
  RefreshCwIcon,
  Trash2Icon
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import {
  MAGNET_PRIORITY_META,
  MAGNET_PRIORITY_PRESETS,
  type MagnetPriorityKey,
  parseMagnetPriority,
  useBridgeSettings,
  useClearBridgeIgnored,
  useRotateBridgeToken,
  useUpdateBridgeSettings
} from '@/api/bridge'
import { describeApiError } from '@/api/client'
import { InlineError } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { cn } from 'cn'
import { SettingRow, SettingsSection } from './shared'

export function BridgeSection() {
  const settings = useBridgeSettings()
  const update = useUpdateBridgeSettings()
  const rotate = useRotateBridgeToken()
  const clearIgnored = useClearBridgeIgnored()
  const [serverDraft, setServerDraft] = useState<string | null>(null)
  const [showToken, setShowToken] = useState(false)
  const [dragKey, setDragKey] = useState<MagnetPriorityKey | null>(null)
  const [overKey, setOverKey] = useState<MagnetPriorityKey | null>(null)

  const data = settings.data
  const priorityOrder = parseMagnetPriority(data?.magnet_prefer)
  const currentServer = serverDraft ?? data?.server_url ?? ''
  const busy = settings.isLoading || update.isPending || rotate.isPending || clearIgnored.isPending
  const enabled = data?.enabled ?? false

  function savePriority(nextOrder: MagnetPriorityKey[]) {
    update.mutate(
      { magnet_prefer: nextOrder.join(',') },
      {
        onSuccess: () =>
          toast.success(
            `已同步磁力优先级：${nextOrder.map(k => MAGNET_PRIORITY_META[k].short).join(' > ')}`
          ),
        onError: error => toast.error(describeApiError(error))
      }
    )
  }

  function movePriority(index: number, delta: -1 | 1) {
    const target = index + delta
    if (target < 0 || target >= priorityOrder.length) return
    const next = [...priorityOrder]
    const [moved] = next.splice(index, 1)
    if (!moved) return
    next.splice(target, 0, moved)
    savePriority(next)
  }

  function dropPriority(targetKey: MagnetPriorityKey) {
    if (!dragKey || dragKey === targetKey) {
      setDragKey(null)
      setOverKey(null)
      return
    }
    const from = priorityOrder.indexOf(dragKey)
    const to = priorityOrder.indexOf(targetKey)
    setDragKey(null)
    setOverKey(null)
    if (from < 0 || to < 0) return
    const next = [...priorityOrder]
    const [moved] = next.splice(from, 1)
    if (!moved) return
    next.splice(to, 0, moved)
    savePriority(next)
  }

  const installUrl = data?.token
    ? `${window.location.origin}/api/bridge/115-jav.user.js?token=${encodeURIComponent(data.token)}`
    : ''

  async function copyText(text: string, label: string) {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`已复制${label}`)
    } catch {
      toast.error(`复制${label}失败，请手动复制`)
    }
  }

  function handleToggle(checked: boolean) {
    update.mutate(
      { enabled: checked },
      {
        onSuccess: () => toast.success(checked ? '已开启油猴桥接' : '已关闭油猴桥接'),
        onError: error => toast.error(describeApiError(error))
      }
    )
  }

  function handleSaveServer() {
    update.mutate(
      { server_url: currentServer.trim() },
      {
        onSuccess: () => {
          setServerDraft(null)
          toast.success('已保存服务器地址，请重新点击安装脚本同步最新配置')
        },
        onError: error => toast.error(describeApiError(error))
      }
    )
  }

  function handleRotateToken() {
    rotate.mutate(undefined, {
      onSuccess: () => toast.success('已重置桥接令牌，请重新安装或在油猴菜单更新令牌'),
      onError: error => toast.error(describeApiError(error))
    })
  }

  function handleClearIgnored() {
    clearIgnored.mutate(undefined, {
      onSuccess: () => toast.success('已清空屏蔽列表'),
      onError: error => toast.error(describeApiError(error))
    })
  }

  return (
    <SettingsSection icon={<PuzzleIcon className="size-4" />} title="JavDB 油猴插件">
      <p className="text-xs leading-5 text-muted-foreground">
        在浏览器安装 Tampermonkey / Violentmonkey 后，点击下方按钮一键安装脚本。同时原生适配{' '}
        <span className="text-foreground">JavDB</span> 与{' '}
        <span className="text-foreground">Jasna-LTX 资源库 (ltxlib.dpdns.org)</span>
        ：实时透视片库与可洗 LTX 状态、自定义磁力优先级排序与整表重排、剪贴板自动捕获磁力/ED2K
        一键推 115 / 洗版、评论数排序、一键全载、本机播放器直连与 Alt+K 速查。
      </p>

      <SettingRow
        title="启用油猴桥接"
        description={enabled ? `桥接已开启 · 脚本版本 v${data?.version ?? '1.11.5'}` : '桥接已关闭'}
        inline
      >
        <div className="flex items-center gap-3">
          <Badge variant={enabled ? 'success' : 'outline'}>{enabled ? '已开启' : '已关闭'}</Badge>
          <Switch checked={enabled} disabled={busy} onCheckedChange={handleToggle} />
        </div>
      </SettingRow>

      <SettingRow
        title="磁力推荐优先级排序"
        description="拖拽或点击上下箭头自由排先后顺序，第一顺位没有时自动顺延；网页、油猴、洗版中心与 Telegram Bot 实时同步"
      >
        <div className="w-full space-y-2.5 sm:max-w-md">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">快速预设：</span>
            {MAGNET_PRIORITY_PRESETS.map(preset => {
              const active = preset.order.join(',') === priorityOrder.join(',')
              return (
                <Button
                  key={preset.label}
                  type="button"
                  size="sm"
                  variant={active ? 'default' : 'outline'}
                  className="h-6 px-2 text-[11px]"
                  disabled={busy}
                  onClick={() => savePriority(preset.order)}
                >
                  {preset.label}
                </Button>
              )
            })}
          </div>

          <div className="space-y-1.5">
            {priorityOrder.map((key, idx) => {
              const meta = MAGNET_PRIORITY_META[key]
              const isOver = overKey === key && dragKey !== key
              return (
                <div
                  key={key}
                  draggable={!busy}
                  onDragStart={() => setDragKey(key)}
                  onDragOver={event => {
                    event.preventDefault()
                    setOverKey(key)
                  }}
                  onDragLeave={() => {
                    if (overKey === key) setOverKey(null)
                  }}
                  onDrop={event => {
                    event.preventDefault()
                    dropPriority(key)
                  }}
                  onDragEnd={() => {
                    setDragKey(null)
                    setOverKey(null)
                  }}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/20 px-2.5 py-2 transition-colors',
                    !busy && 'cursor-grab active:cursor-grabbing',
                    dragKey === key && 'opacity-50',
                    isOver && 'border-gold bg-gold/10'
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <GripVerticalIcon className="size-3.5 shrink-0 text-muted-foreground/60" />
                    <span
                      className={cn(
                        'inline-flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-semibold',
                        idx === 0 ? 'bg-gold/20 text-gold' : 'bg-muted text-muted-foreground'
                      )}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-foreground">{meta.label}</p>
                      <p className="truncate text-[11px] text-muted-foreground">{meta.hint}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="size-7"
                      title="上移优先级"
                      disabled={busy || idx === 0}
                      onClick={() => movePriority(idx, -1)}
                    >
                      <ArrowUpIcon className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="size-7"
                      title="下移优先级"
                      disabled={busy || idx === priorityOrder.length - 1}
                      onClick={() => movePriority(idx, 1)}
                    >
                      <ArrowDownIcon className="size-3.5" />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </SettingRow>

      <SettingRow
        title="一键安装脚本"
        description="安装脚本会自动写入当前服务器地址与桥接令牌，无需手动配置"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!enabled || !installUrl}
            onClick={() => window.open(installUrl, '_blank', 'noopener')}
          >
            <DownloadIcon />
            一键安装油猴脚本
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!data?.script_url}
            onClick={() => void copyText(data?.script_url ?? installUrl, '安装链接')}
          >
            <CopyIcon />
            复制安装链接
          </Button>
        </div>
      </SettingRow>

      <SettingRow
        title="脚本回调地址"
        description={`留空默认使用 ${data?.effective_server_url || window.location.origin}（需确保浏览器能直接访问）`}
      >
        <div className="flex w-full items-center gap-2 sm:w-80">
          <Input
            value={currentServer}
            placeholder={data?.effective_server_url || window.location.origin}
            disabled={busy}
            onChange={event => setServerDraft(event.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || serverDraft === null}
            onClick={handleSaveServer}
          >
            {update.isPending ? <LoaderCircleIcon className="animate-spin" /> : null}
            保存
          </Button>
        </div>
      </SettingRow>

      <SettingRow
        title="桥接令牌 (Token)"
        description="油猴脚本请求 115-JAV 时使用的独立凭证，与登录密码隔离，可随时重置"
      >
        <div className="flex w-full items-center gap-2 sm:w-96">
          <Input
            readOnly
            type={showToken ? 'text' : 'password'}
            value={data?.token ?? ''}
            className="font-mono text-xs"
          />
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            title={showToken ? '隐藏令牌' : '显示令牌'}
            onClick={() => setShowToken(prev => !prev)}
          >
            {showToken ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            title="复制令牌"
            disabled={!data?.token}
            onClick={() => void copyText(data?.token ?? '', '桥接令牌')}
          >
            <CopyIcon />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={handleRotateToken}
          >
            {rotate.isPending ? <LoaderCircleIcon className="animate-spin" /> : <RefreshCwIcon />}
            重置
          </Button>
        </div>
      </SettingRow>

      <SettingRow
        title="已屏蔽影片"
        description={`在 JavDB 点击「屏蔽」隐藏的影片共 ${data?.ignored_count ?? 0} 部`}
        inline
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || !data?.ignored_count}
          onClick={handleClearIgnored}
        >
          {clearIgnored.isPending ? <LoaderCircleIcon className="animate-spin" /> : <Trash2Icon />}
          清空屏蔽
        </Button>
      </SettingRow>

      {settings.isError ? (
        <InlineError onRetry={() => void settings.refetch()} retrying={settings.isFetching}>
          无法读取油猴插件配置，请重试。
        </InlineError>
      ) : null}
    </SettingsSection>
  )
}
