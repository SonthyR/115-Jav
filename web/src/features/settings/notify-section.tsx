import { BellIcon, LoaderCircleIcon, SaveIcon, SendIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import {
  type NotifyConfig,
  useNotifyConfig,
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

          <SettingRow title="Telegram Chat ID" description="接收消息的个人或群组 Chat ID">
            <Input
              value={current.telegram_chat_id}
              placeholder="例如 123456789"
              disabled={busy}
              onChange={event => patch({ telegram_chat_id: event.target.value })}
            />
          </SettingRow>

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
