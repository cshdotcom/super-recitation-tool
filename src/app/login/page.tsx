'use client'

// Standalone login / first-run registration page (independent route so the
// main app shell is never rendered under it).
import * as React from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'

import { LoginView } from '@/components/recitation/login-view'
import type { AccountData } from '@/lib/types'

export default function LoginPage() {
  const router = useRouter()
  const [registered, setRegistered] = React.useState<boolean | null>(null)
  const [detectionFailed, setDetectionFailed] = React.useState(false)

  React.useEffect(() => {
    let alive = true
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((r) => {
        if (!r.ok) throw new Error(`auth/me ${r.status}`)
        return r.json()
      })
      .then((res) => {
        if (!alive) return
        if (res?.account) {
          // Already logged in -> straight to the app.
          router.replace('/')
          return
        }
        setRegistered(!!res?.registered)
      })
      .catch(() => {
        // 探测失败（500/网络错误）：默认显示登录表单并给出告警与手动切换入口，
        // 不再伪装成"未注册"把老用户锁在注册表单外面。
        if (!alive) return
        setDetectionFailed(true)
        setRegistered(true)
      })
    return () => {
      alive = false
    }
  }, [router])

  const handleAuthed = React.useCallback(
    (_acc: AccountData) => {
      router.replace('/')
    },
    [router]
  )

  if (registered === null) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
        <Loader2 className="size-6 animate-spin" />
      </div>
    )
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <LoginView registered={registered} onAuthed={handleAuthed} detectionFailed={detectionFailed} />
    </div>
  )
}
