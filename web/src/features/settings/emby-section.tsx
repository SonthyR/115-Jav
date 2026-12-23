import { useMemo, useState } from 'react'
import { LoaderCircleIcon, RefreshCwIcon, TvMinimalIcon } from 'lucide-react'
import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import {
  type EmbyClientViewKey,
  type EmbyConfig,
  useEmbyConfig,
  useTestEmbyConfig,
  useUpdateEmbyClientViews,
  useUpdateEmbyConfig
} from '@/api/emby'
import { InlineError } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { combineServerUrl, splitServerUrl } from './emby-url'
import { SettingRow, SettingsSection } from './shared'

interface EmbyFormData {
  enabled: boolean
  host: string
  port: string
  api_key: string
  media_path: string
  sync_actors: boolean
  public_url: string
}

function configToFormData(config?: EmbyConfig | null): EmbyFormData {
  const { host, port } = splitServerUrl(config?.server_url ?? '')
  return {
    enabled: config?.enabled ?? false,
    host,
    port,
    api_key: config?.api_key ?? '',
    media_path: config?.media_path ?? '',
    sync_actors: config?.sync_actors ?? true,
    public_url: config?.public_url ?? ''
  }
}

const EMBY_VIEW_OPTIONS: Array<{ key: EmbyClientViewKey; label: string; hint: string }> = [
  { key: 'ltx', label: '✨ LTX 破解', hint: 'LTX / Jasna AI 去码版' },
  { key: 'chinese', label: '中文字幕', hint: '含中字标记或外挂中字' },
  { key: 'uncensored', label: '无码破解', hint: '无码流出、-U/-UC 与 LTX' },
  { key: 'high_rated', label: '高分精选', hint: '评分 ≥ 4.5 的高口碑影片' },
  { key: 'unwatched', label: '未看影片', hint: '尚未播完的影片' },
  { key: 'four_k', label: '4K 高清', hint: '有 4K/2160P 时自动显示' },
  { key: 'recent_year', label: '今年新片', hint: '当年发行的新作' },
  { key: 'boxsets', label: '收藏夹', hint: '自定义合集（有创建时显示）' }
]

const DEFAULT_CLIENT_VIEWS: EmbyClientViewKey[] = [
  'chinese',
  'ltx',
  'uncensored',
  'high_rated',
  'unwatched',
  'four_k',
  'boxsets'
]

export function EmbySection() {
  const emby = useEmbyConfig()
  const updateConfig = useUpdateEmbyConfig()
  const updateViews = useUpdateEmbyClientViews()
  const testConfig = useTestEmbyConfig()

  const config = emby.data
  const activeViews = config?.client_views ?? DEFAULT_CLIENT_VIEWS
  const ltxTitleBadge = config?.ltx_title_badge ?? true

  function toggleClientView(key: EmbyClientViewKey) {
    const exists = activeViews.includes(key)
    const next = exists ? activeViews.filter(v => v !== key) : [...activeViews, key]
    updateViews.mutate(
      { views: next },
      {
        onSuccess: () => {
          toast.success('Emby 客户端分类已更新，在播放器下拉刷新即可生效')
        },
        onError: error => toast.error(describeApiError(error))
      }
    )
  }

  function toggleLtxTitleBadge(checked: boolean) {
    updateViews.mutate(
      { ltx_title_badge: checked },
      {
        onSuccess: () => {
          toast.success(
            checked
              ? '已开启 Emby 客户端 [LTX] 标题标识，播放器刷新后生效'
              : '已关闭 Emby 客户端 [LTX] 标题前缀（详情标签仍保留）'
          )
        },
        onError: error => toast.error(describeApiError(error))
      }
    )
  }
  const initial = useMemo(() => configToFormData(config), [config])
  const [form, setForm] = useState<EmbyFormData | null>(null)

  const current = form ?? initial

  const isDirty =
    Boolean(config) &&
    form !== null &&
    (current.enabled !== initial.enabled ||
      current.host !== initial.host ||
      current.port !== initial.port ||
      current.api_key !== initial.api_key ||
      current.media_path !== initial.media_path ||
      current.public_url !== initial.public_url ||
      current.sync_actors !== initial.sync_actors)

  // Keep the saved form visible until the query observer receives the same
  // values. Clearing it in the success callback can briefly reveal old data.
  if (form !== null && !isDirty && !updateConfig.isPending) setForm(null)

  const disabled = emby.isLoading || emby.isError || updateConfig.isPending

  function updateField<K extends keyof EmbyFormData>(key: K, value: EmbyFormData[K]) {
    setForm(prev => ({
      ...(prev ?? initial),
      [key]: value
    }))
  }

  function handleToggle(checked: boolean) {
    if (checked) {
      updateField('enabled', true)
      return
    }

    const dirty = isDirty
    if (dirty) updateField('enabled', false)
    else setForm(null)
    if (!config?.enabled) return

    updateConfig.mutate(
      { ...config, enabled: false },
      {
        onSuccess: next => {
          if (!dirty) setForm(configToFormData(next))
          toast.success('已关闭 Emby')
        },
        onError: error => {
          if (dirty) updateField('enabled', config.enabled)
          toast.error(describeApiError(error))
        }
      }
    )
  }

  function handleHostBlur() {
    const raw = current.host.trim()
    if (!raw) return
    const { host, port } = splitServerUrl(raw)
    if (host !== raw) {
      setForm(prev => ({
        ...(prev ?? initial),
        host,
        port
      }))
    }
  }

  function handleTest() {
    const trimmedHost = current.host.trim()
    const trimmedKey = current.api_key.trim()

    if (!trimmedHost) {
      toast.error('请填写 Emby 服务器地址')
      return
    }
    if (!trimmedKey) {
      toast.error('请填写 Emby API Key')
      return
    }

    const serverUrl = combineServerUrl(trimmedHost, current.port)

    testConfig.mutate(
      { server_url: serverUrl, api_key: trimmedKey },
      {
        onSuccess: data => {
          toast.success('Emby 连接成功', {
            description: `${data.server_name} (v${data.version})`
          })
        },
        onError: error => {
          toast.error(describeApiError(error))
        }
      }
    )
  }

  function handleSave() {
    const trimmedHost = current.host.trim()
    const trimmedKey = current.api_key.trim()

    if (current.enabled) {
      if (!trimmedHost) {
        toast.error('启用 Emby 集成时必须填写服务器地址')
        return
      }
      if (!trimmedKey) {
        toast.error('启用 Emby 集成时必须填写 API Key')
        return
      }
    }

    const serverUrl = combineServerUrl(trimmedHost, current.port)

    const payload: EmbyConfig = {
      enabled: current.enabled,
      server_url: serverUrl,
      api_key: trimmedKey,
      media_path: current.media_path.trim(),
      sync_actors: current.sync_actors,
      public_url: current.public_url.trim()
    }

    updateConfig.mutate(payload, {
      onSuccess: next => {
        setForm(configToFormData(next))
        toast.success('Emby 设置已保存')
      },
      onError: error => {
        toast.error(describeApiError(error))
      }
    })
  }

  return (
    <SettingsSection icon={<TvMinimalIcon className="size-4" />} title="Emby">
      <div className="space-y-3 rounded-xl border border-border/70 bg-muted/20 p-4">
        <div className="space-y-1">
          <div className="text-sm font-medium">内置 Emby 客户端分类</div>
          <p className="text-xs leading-5 text-muted-foreground">
            控制 Infuse / VidHub / SenPlayer / Emby
            连接本服务时首页显示的媒体库分类（全部影片始终保留，数量为 0 的分类自动隐藏）
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="inline-flex items-center rounded-full border border-border bg-muted/60 px-3 py-1 text-xs font-medium text-muted-foreground">
            全部影片（默认保留）
          </span>
          {EMBY_VIEW_OPTIONS.map(opt => {
            const on = activeViews.includes(opt.key)
            return (
              <button
                key={opt.key}
                type="button"
                title={opt.hint}
                disabled={emby.isLoading || updateViews.isPending}
                onClick={() => toggleClientView(opt.key)}
                className={
                  on
                    ? 'inline-flex items-center rounded-full border border-foreground bg-foreground px-3 py-1 text-xs font-medium text-background transition-colors hover:opacity-90 disabled:opacity-50'
                    : 'inline-flex items-center rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground disabled:opacity-50'
                }
              >
                {on ? '✓ ' : '+ '}
                {opt.label}
              </button>
            )
          })}
        </div>
        <div className="border-t border-border/60 pt-3">
          <SettingRow
            title="标题透出 [LTX] 标识"
            description="在 Infuse / VidHub / SenPlayer 等播放器浏览「全部影片」时，LTX 破解版自动在标题前显示 [LTX]（详情页始终保留「LTX 破解」标签与版本名，不改原文件名）"
            inline
          >
            <Switch
              checked={ltxTitleBadge}
              disabled={emby.isLoading || updateViews.isPending}
              onCheckedChange={toggleLtxTitleBadge}
            />
          </SettingRow>
        </div>
      </div>

      <SettingRow
        title="启用 Emby"
        description="媒体扫描与刮削完成后，主动通知 Emby 增量刷新"
        inline
      >
        <Switch checked={current.enabled} disabled={disabled} onCheckedChange={handleToggle} />
      </SettingRow>

      {current.enabled ? (
        <>
          <SettingRow
            title="同步演员头像"
            description="自动匹配 GFriends 高清女优头像并同步至 Emby"
            inline
          >
            <Switch
              checked={current.sync_actors}
              disabled={disabled}
              onCheckedChange={checked => updateField('sync_actors', checked)}
            />
          </SettingRow>

          <SettingRow title="服务器地址" description="Emby 服务的 IP 或域名">
            <Input
              autoFocus={form?.enabled === true && !initial.enabled}
              value={current.host}
              placeholder="http://192.168.1.100"
              disabled={disabled}
              onChange={e => updateField('host', e.target.value)}
              onBlur={handleHostBlur}
            />
          </SettingRow>

          <SettingRow title="端口" description="Emby 服务端口，默认 8096">
            <Input
              value={current.port}
              placeholder="8096"
              disabled={disabled}
              onChange={e => updateField('port', e.target.value)}
            />
          </SettingRow>

          <SettingRow
            title="115-JAV 对外服务地址"
            description="生成 STRM 播放文件时写入的对外地址，供播放器直接访问。留空自动使用局域网 IP"
          >
            <Input
              value={current.public_url}
              placeholder="http://<局域网IP>:8080"
              disabled={disabled}
              onChange={e => updateField('public_url', e.target.value)}
            />
          </SettingRow>

          <SettingRow title="API Key" description="在 Emby 管理后台「高级」→「API 密钥」中生成">
            <Input
              type="password"
              value={current.api_key}
              placeholder="填入 Emby API Key"
              disabled={disabled}
              onChange={e => updateField('api_key', e.target.value)}
            />
          </SettingRow>

          <SettingRow
            title="Emby 媒体库路径"
            description="Emby 容器内挂载的对应目录。留空则默认使用本地导出路径"
          >
            <Input
              value={current.media_path}
              placeholder="/media"
              disabled={disabled}
              onChange={e => updateField('media_path', e.target.value)}
            />
          </SettingRow>

          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || testConfig.isPending}
              onClick={handleTest}
            >
              <RefreshCwIcon className={testConfig.isPending ? 'animate-spin' : undefined} />
              测试连接
            </Button>
            <Button type="button" size="sm" disabled={disabled || !isDirty} onClick={handleSave}>
              {updateConfig.isPending ? <LoaderCircleIcon className="animate-spin" /> : null}
              保存
            </Button>
          </div>
        </>
      ) : null}

      {emby.isError ? <InlineError>后端服务暂不可用，无法读取 Emby 配置。</InlineError> : null}
    </SettingsSection>
  )
}
