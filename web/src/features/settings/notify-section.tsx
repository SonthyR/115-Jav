import { BellIcon, BotIcon, LoaderCircleIcon, SaveIcon, SendIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import {
  type NotifyConfig,
  useNotifyConfig,
  useTelegramBotStatus,
  useTestNotify,
  useUpdateNotifyConfig
} from '@/api/notify'
import { InlineError } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { SettingRow, SettingsSection } from './shared'

const eventItems: Array<{ key: keyof NotifyConfig; title: string; description: string }> = [
  {
    key: 'on_organize_success',
    title: '整理入库成功',
    description: '影片从整理前目录整理入库完成时推送'
  },
  {
    key: 'on_organize_failed',
    title: '整理失败告警',
    description: '影片整理失败并移入失败目录时推送'
  },
  {
    key: 'on_offline_failed',
    title: '离线换源失败',
    description: '自动换源尝试完所有候选磁力仍失败时推送'
  },
  {
    key: 'on_javdb_auth',
    title: 'JavDB 登录失效提醒',
    description: 'JavDB Token 过期需要重新输验证码时推送（6 小时内最多一次）'
  },
  {
    key: 'on_pan_auth',
    title: '115 会话失效提醒',
    description: '115 网盘 Cookie 过期需重新扫码时推送（6 小时内最多一次）'
  }
]

export function NotifySection() {
  const query = useNotifyConfig()
  const update = useUpdateNotifyConfig()
  const testSend = useTestNotify()
  const [draft, setDraft] = useState<NotifyConfig | null>(null)

  const current = draft ?? query.data
  const botStatus = useTelegramBotStatus(Boolean(query.data?.telegram_bot_enabled))
  const busy = query.isLoading || update.isPending || testSend.isPending

  function patch(next: Partial<NotifyConfig>) {
    if (!current) return
    setDraft({ ...current, ...next })
  }

  function handleSave() {
    if (!current) return
    update.mutate(current, {
      onSuccess: () => {
        setDraft(null)
        toast.success('消息推送设置已保存')
      },
      onError: error => toast.error(describeApiError(error))
    })
  }

  function handleTest() {
    if (!current) return
    const runTest = () =>
      testSend.mutate(undefined, {
        onSuccess: () => toast.success('测试推送已发送，请检查手机或接收端'),
        onError: error => toast.error(describeApiError(error))
      })
    if (draft) {
      update.mutate(current, {
        onSuccess: () => {
          setDraft(null)
          runTest()
        },
        onError: error => toast.error(describeApiError(error))
      })
    } else {
      runTest()
    }
  }

  return (
    <SettingsSection icon={<BellIcon className="size-4" />} title="消息推送通知">
      <p className="text-xs leading-5 text-muted-foreground">
        支持 Telegram、Bark 与通用 Webhook（兼容企业微信 / 钉钉 / Discord /
        自定义接口）。可同时配置多个渠道，系统在整理完成、失败或账号凭证过期时自动提醒。
      </p>

      {query.isError ? (
        <InlineError onRetry={() => void query.refetch()} retrying={query.isFetching}>
          推送设置读取失败，请重试。
        </InlineError>
      ) : null}

      {current ? (
        <>
          <SettingRow title="启用消息推送" description="总开关，关闭后不会发出任何事件推送" inline>
            <Switch
              checked={current.enabled}
              disabled={busy}
              onCheckedChange={enabled => patch({ enabled })}
            />
          </SettingRow>

          <SettingRow
            title="Telegram Bot Token"
            description="通过 @BotFather 获取；如配置了网络代理会自动走代理发送"
          >
            <Input
              type="password"
              value={current.telegram_bot_token}
              placeholder="例如 123456:ABC-DEF..."
              disabled={busy}
              onChange={event => patch({ telegram_bot_token: event.target.value })}
            />
          </SettingRow>

          <SettingRow
            title="Telegram Chat ID"
            description="接收消息的个人或群组 Chat ID；不知道时可先填 Token 并开启下方双向 Bot，给机器人发 /id 即可查看"
          >
            <Input
              value={current.telegram_chat_id}
              placeholder="例如 123456789"
              disabled={busy}
              onChange={event => patch({ telegram_chat_id: event.target.value })}
            />
          </SettingRow>

          <div className="space-y-3 rounded-xl border border-border/80 bg-muted/25 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                <BotIcon className="size-4 text-muted-foreground" />
                <span>Telegram 双向 Bot 随身遥控器</span>
              </div>
              <BotStatusPill
                enabled={Boolean(query.data?.telegram_bot_enabled)}
                connected={Boolean(botStatus.data?.connected)}
                running={Boolean(botStatus.data?.running)}
                username={botStatus.data?.bot_username}
                lastError={botStatus.data?.last_error}
              />
            </div>

            <SettingRow
              title="启用双向 Bot 交互"
              description="采用 Long Polling 长轮询，无需公网域名或反代；开启并保存后立即热生效，自动继承上方代理配置"
              inline
            >
              <Switch
                checked={Boolean(current.telegram_bot_enabled)}
                disabled={busy}
                onCheckedChange={telegram_bot_enabled => patch({ telegram_bot_enabled })}
              />
            </SettingRow>

            <SettingRow
              title="额外授权 Chat / User ID（选填）"
              description="默认自动放行上方 Telegram Chat ID；如需多人或群组共同操控，用逗号分隔填入多个 ID"
            >
              <Input
                value={current.telegram_allowed_users}
                placeholder="例如 987654321, -1001234567890"
                disabled={busy}
                onChange={event => patch({ telegram_allowed_users: event.target.value })}
              />
            </SettingRow>

            {botStatus.data?.last_error && query.data?.telegram_bot_enabled ? (
              <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                Bot 连接异常：{botStatus.data.last_error}
              </p>
            ) : null}

            <div className="space-y-1.5 rounded-lg border border-border/60 bg-background/60 px-3 py-2.5 text-[11px] leading-5 text-muted-foreground">
              <p className="font-medium text-foreground/90">
                常用玩法（在 Telegram 对话里直接发）：
              </p>
              <p>
                · <span className="text-foreground">发番号 / JavDB 链接</span>
                ：弹封面详情卡，一键离线最佳源、挑磁力、一键洗版、订演员、挂字幕
              </p>
              <p>
                · <span className="text-foreground">发 magnet / ed2k 链接</span>：直接批量推入 115
                离线整理队列
              </p>
              <p>
                · <span className="text-foreground">发女优或关键词</span>：优先搜片库 + 一键转搜
                JavDB
              </p>
              <p>
                · <span className="text-foreground">快捷命令</span>：<code>/status</code> 总览 ·{' '}
                <code>/tasks</code> 离线进度与换源 · <code>/organize</code> 立即整理 ·{' '}
                <code>/failed</code> 重试失败 · <code>/random</code> 随机抽片 · <code>/sub</code>{' '}
                订阅管理 · <code>/stats</code> 片库画像 · <code>/id</code> 获取 Chat ID
              </p>
            </div>
          </div>

          <SettingRow
            title="Bark 推送地址"
            description="填入完整的 Bark 设备地址，例如 https://api.day.app/你的Key"
          >
            <Input
              value={current.bark_url}
              placeholder="https://api.day.app/xxxxxxxxxxxxxxxx"
              disabled={busy}
              onChange={event => patch({ bark_url: event.target.value })}
            />
          </SettingRow>

          <SettingRow
            title="通用 Webhook 地址"
            description="以 JSON POST 发送事件标题、正文及常见机器人字段（msgtype / text / content）"
          >
            <Input
              value={current.webhook_url}
              placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..."
              disabled={busy}
              onChange={event => patch({ webhook_url: event.target.value })}
            />
          </SettingRow>

          <div className="space-y-3 border-t border-border pt-4">
            <p className="text-xs font-medium text-foreground">推送事件</p>
            {eventItems.map(item => (
              <SettingRow key={item.key} title={item.title} description={item.description} inline>
                <Switch
                  checked={Boolean(current[item.key])}
                  disabled={busy}
                  onCheckedChange={checked => patch({ [item.key]: checked })}
                />
              </SettingRow>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={handleTest}>
              {testSend.isPending ? (
                <LoaderCircleIcon className="animate-spin" />
              ) : (
                <SendIcon className="size-3.5" />
              )}
              发送测试推送
            </Button>
            <Button type="button" size="sm" disabled={busy || !draft} onClick={handleSave}>
              {update.isPending ? (
                <LoaderCircleIcon className="animate-spin" />
              ) : (
                <SaveIcon className="size-3.5" />
              )}
              保存设置
            </Button>
          </div>
        </>
      ) : null}
    </SettingsSection>
  )
}

function BotStatusPill({
  enabled,
  connected,
  running,
  username,
  lastError
}: {
  enabled: boolean
  connected: boolean
  running: boolean
  username?: string
  lastError?: string
}) {
  if (!enabled) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-[11px] text-muted-foreground">
        <span className="size-1.5 rounded-full bg-muted-foreground/50" />
        未启用
      </span>
    )
  }
  if (connected) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-500">
        <span className="size-1.5 rounded-full bg-emerald-500" />
        在线 {username ? `@${username}` : ''}
      </span>
    )
  }
  if (lastError) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-destructive/30 bg-destructive/10 px-2.5 py-0.5 text-[11px] font-medium text-destructive">
        <span className="size-1.5 rounded-full bg-destructive" />
        连接异常
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-500">
      <span className="size-1.5 rounded-full bg-amber-500" />
      {running ? '连接中…' : '等待启动'}
    </span>
  )
}
