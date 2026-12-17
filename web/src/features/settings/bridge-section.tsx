import {
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  LoaderCircleIcon,
  PuzzleIcon,
  RefreshCwIcon,
  Trash2Icon
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import {
  type MagnetPrefer,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { SettingRow, SettingsSection } from './shared'

const MAGNET_PREFER_OPTIONS: Array<{ value: MagnetPrefer; label: string }> = [
  { value: 'hd_sub', label: '高清中字正片优先' },
  { value: 'uncensored', label: '无码 / 破解优先' },
  { value: 'restored', label: 'AI 修复 (restored) 优先' }
]

export function BridgeSection() {
  const settings = useBridgeSettings()
  const update = useUpdateBridgeSettings()
  const rotate = useRotateBridgeToken()
  const clearIgnored = useClearBridgeIgnored()
  const [serverDraft, setServerDraft] = useState<string | null>(null)
  const [showToken, setShowToken] = useState(false)

  const data = settings.data
  const currentServer = serverDraft ?? data?.server_url ?? ''
  const busy = settings.isLoading || update.isPending || rotate.isPending || clearIgnored.isPending
  const enabled = data?.enabled ?? false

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
        在浏览器安装 Tampermonkey / Violentmonkey 后，点击下方按钮一键安装脚本。逛 JavDB
        时可直接透视片库、按评论数/评分/日期排序、多维筛选与多页连载翻页、磁力自动评分推荐与置顶、原地收藏夹/已看同步、唤起本机播放器、外挂字幕下载与一键挂载、Alt+K
        片库速查及磁力/ED2K 精准离线。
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
        title="最佳磁力推荐偏好"
        description="Web 详情页与油猴脚本全局同步，自动置顶并高亮最符合偏好的资源"
        inline
      >
        <Select
          value={data?.magnet_prefer ?? 'hd_sub'}
          disabled={busy}
          onValueChange={value =>
            update.mutate(
              { magnet_prefer: value as MagnetPrefer },
              {
                onSuccess: () => toast.success('已同步最佳磁力偏好（Web 与油猴脚本立即生效）'),
                onError: error => toast.error(describeApiError(error))
              }
            )
          }
        >
          <SelectTrigger className="w-52">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MAGNET_PREFER_OPTIONS.map(option => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
