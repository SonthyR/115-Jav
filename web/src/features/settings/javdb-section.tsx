import { useState } from 'react'
import { KeyRoundIcon, LoaderCircleIcon, LogOutIcon, RefreshCwIcon } from 'lucide-react'
import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import {
  useClearJavDBAccount,
  useJavDBAccount,
  useJavDBCaptcha,
  useLoginJavDB,
  type JavDBCaptcha
} from '@/api/javdb'
import { InlineError } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { SettingRow, SettingsSection } from './shared'

function captchaImageSrc(image: string) {
  return image.startsWith('data:') ? image : `data:image/gif;base64,${image}`
}

export function JavDBSection() {
  const account = useJavDBAccount()
  const captchaRequest = useJavDBCaptcha()
  const login = useLoginJavDB()
  const logout = useClearJavDBAccount()
  const [username, setUsername] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [captchaOpen, setCaptchaOpen] = useState(false)
  const [captcha, setCaptcha] = useState<JavDBCaptcha | null>(null)
  const [captchaCode, setCaptchaCode] = useState('')
  const [captchaError, setCaptchaError] = useState<string | null>(null)

  const currentUsername = username ?? account.data?.username ?? ''
  const busy = account.isLoading || captchaRequest.isPending || login.isPending || logout.isPending
  const loggedIn = account.data?.logged_in === true
  const status = account.isLoading
    ? '正在读取…'
    : loggedIn
      ? '已登录'
      : account.data?.configured
        ? '登录已失效，请重新登录'
        : '未登录'

  function refreshCaptcha(clearError = true) {
    if (clearError) setCaptchaError(null)
    setCaptchaCode('')
    setCaptcha(null)
    captchaRequest.mutate(undefined, {
      onSuccess: challenge => setCaptcha(challenge),
      onError: error => setCaptchaError(describeApiError(error))
    })
  }

  function handleOpenCaptcha() {
    const trimmed = currentUsername.trim()
    if (!trimmed) {
      toast.error('请填写 JavDB 用户名')
      return
    }
    if (!password) {
      toast.error('请填写 JavDB 密码')
      return
    }
    setCaptchaOpen(true)
    refreshCaptcha(true)
  }

  function handleCaptchaSubmit() {
    const trimmed = currentUsername.trim()
    const code = captchaCode.trim()
    if (!captcha) return
    if (!code) {
      setCaptchaError('请输入图形验证码')
      return
    }
    login.mutate(
      {
        username: trimmed,
        password,
        captcha_key: captcha.captcha_key,
        captcha: code
      },
      {
        onSuccess: () => {
          setCaptchaOpen(false)
          setCaptcha(null)
          setCaptchaCode('')
          setCaptchaError(null)
          setUsername(null)
          setPassword('')
          toast.success('JavDB 登录成功')
        },
        onError: error => {
          setCaptchaError(describeApiError(error))
          refreshCaptcha(false)
        }
      }
    )
  }

  return (
    <SettingsSection icon={<KeyRoundIcon className="size-4" />} title="JavDB 账号">
      <p className="text-xs text-muted-foreground">
        JavDB
        的部分数据需要登录后才能获取。登录时需输入图形验证码，登录凭证会保存在本地数据库，过期后在此重新验证即可。
      </p>

      <SettingRow title="登录状态" description={status} inline>
        <Badge variant={loggedIn ? 'success' : 'outline'}>{status}</Badge>
      </SettingRow>

      <SettingRow title="用户名" description="JavDB 账号的用户名或邮箱">
        <Input
          value={currentUsername}
          placeholder="用户名或邮箱"
          disabled={busy}
          onChange={event => setUsername(event.target.value)}
        />
      </SettingRow>

      <SettingRow title="密码" description="仅用于获取登录凭证，保存在本地数据库">
        <Input
          type="password"
          value={password}
          placeholder="JavDB 密码"
          disabled={busy}
          onChange={event => setPassword(event.target.value)}
        />
      </SettingRow>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {account.data?.configured || loggedIn ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              logout.mutate(undefined, {
                onSuccess: () => {
                  setUsername('')
                  setPassword('')
                  toast.success('已退出 JavDB 账号并切回匿名模式')
                },
                onError: error => toast.error(describeApiError(error))
              })
            }
          >
            {logout.isPending ? (
              <LoaderCircleIcon className="animate-spin" />
            ) : (
              <LogOutIcon className="size-3.5" />
            )}
            退出并切回匿名
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          disabled={busy || !currentUsername.trim() || !password}
          onClick={handleOpenCaptcha}
        >
          {captchaRequest.isPending && !captchaOpen ? (
            <LoaderCircleIcon className="animate-spin" />
          ) : null}
          {loggedIn ? '重新登录' : '登录'}
        </Button>
      </div>

      <Dialog
        open={captchaOpen}
        onOpenChange={open => {
          if (!login.isPending) {
            setCaptchaOpen(open)
            if (!open) {
              setCaptcha(null)
              setCaptchaCode('')
              setCaptchaError(null)
            }
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>JavDB 登录验证</DialogTitle>
            <DialogDescription>请输入图片中的验证码，验证通过后完成登录。</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={event => {
              event.preventDefault()
              handleCaptchaSubmit()
            }}
          >
            <div className="flex items-center gap-3">
              {captcha ? (
                <img
                  src={captchaImageSrc(captcha.image)}
                  alt="JavDB 验证码"
                  className="h-[70px] w-auto cursor-pointer rounded border bg-white select-none"
                  onClick={() => {
                    if (!captchaRequest.isPending && !login.isPending) refreshCaptcha()
                  }}
                />
              ) : captchaRequest.isPending ? (
                <div className="flex h-[70px] w-[200px] items-center justify-center rounded border">
                  <LoaderCircleIcon className="size-4 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <div className="flex h-[70px] w-[200px] items-center justify-center rounded border px-2 text-center text-xs text-destructive">
                  验证码加载失败，请点击「换一张」
                </div>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={captchaRequest.isPending || login.isPending}
                onClick={() => refreshCaptcha()}
              >
                <RefreshCwIcon />
                换一张
              </Button>
            </div>
            <div className="space-y-1.5">
              <Input
                value={captchaCode}
                onChange={event => {
                  setCaptchaCode(event.target.value)
                  setCaptchaError(null)
                }}
                placeholder="请输入验证码"
                maxLength={16}
                autoComplete="off"
                autoFocus
                disabled={login.isPending}
              />
              {captchaError ? <p className="text-xs text-destructive">{captchaError}</p> : null}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={login.isPending}
                onClick={() => setCaptchaOpen(false)}
              >
                取消
              </Button>
              <Button
                type="submit"
                disabled={login.isPending || captchaRequest.isPending || !captcha}
              >
                {login.isPending ? <LoaderCircleIcon className="animate-spin" /> : null}
                登录
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {account.isError ? (
        <InlineError onRetry={() => void account.refetch()} retrying={account.isFetching}>
          JavDB 登录状态读取失败，请重试。
        </InlineError>
      ) : null}
    </SettingsSection>
  )
}
