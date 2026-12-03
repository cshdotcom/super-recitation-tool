'use client'

// SharedTtsView — 访客端「TTS 朗读分享」页（kind='tts'，v2.10.0+）。
// GET /api/share/:token → { tts: { title, items: [{ title, url, mime, bytes }] } }
// 逐块渲染原生 <audio> 播放器（音频来自公开的 /api/upload/:id，无需登录）。
// embedded 模式嵌入分享管理的预览弹窗；独立模式用于 /s/[token] 路由。
// 无效/过期 token 显示友好空态。
import * as React from 'react'
import { AudioLines, Clock3, Volume2 } from 'lucide-react'

import { cn } from '@/lib/utils'

interface SharedTtsItem {
  title: string
  url: string
  mime: string
  bytes: number
}

interface SharedTtsState {
  status: 'loading' | 'tts' | 'error'
  title?: string
  items?: SharedTtsItem[]
  error?: string
  expiresAt?: string | null
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function SharedTtsView({
  token,
  embedded = false,
}: {
  token: string
  embedded?: boolean
}) {
  const [state, setState] = React.useState<SharedTtsState>({ status: 'loading' })

  React.useEffect(() => {
    if (!token) return
    let alive = true
    void (async () => {
      try {
        const res = await fetch(`/api/share/${encodeURIComponent(token)}`)
        const data = (await res.json().catch(() => ({}))) as {
          tts?: { title?: string; items?: SharedTtsItem[] }
          share?: { expiresAt?: string | null }
          error?: string
        }
        if (!alive) return
        if (res.ok && data.tts) {
          setState({
            status: 'tts',
            title: data.tts.title || '朗读分享',
            items: Array.isArray(data.tts.items) ? data.tts.items : [],
            expiresAt: data.share?.expiresAt ?? null,
          })
        } else {
          setState({ status: 'error', error: data.error || '分享不存在或已取消' })
        }
      } catch {
        if (alive) setState({ status: 'error', error: '加载失败，请刷新重试' })
      }
    })()
    return () => {
      alive = false
    }
  }, [token])

  const inner = (
    <div
      className={cn(
        'flex w-full flex-col gap-4',
        embedded ? 'p-4' : 'mx-auto w-full max-w-xl px-4 py-8',
      )}
    >
      {state.status === 'loading' && (
        <div className="flex flex-col items-center justify-center gap-3 py-16">
          <Volume2 className="size-8 animate-pulse text-muted-foreground" />
          <p className="text-sm text-muted-foreground">正在加载朗读分享…</p>
        </div>
      )}

      {state.status === 'error' && (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
          <AudioLines className="size-10 text-muted-foreground/50" />
          <p className="text-sm text-muted-foreground">{state.error}</p>
        </div>
      )}

      {state.status === 'tts' && (
        <>
          <div className="flex flex-col items-center gap-1.5 text-center">
            <div className="flex items-center gap-2">
              <AudioLines className="size-5 text-primary" />
              <h1 className="text-lg font-bold">{state.title}</h1>
            </div>
            <p className="text-xs text-muted-foreground">
              {state.items?.length ?? 0} 段朗读 · 点击播放即可收听
              {state.expiresAt && ` · ${new Date(state.expiresAt).toLocaleDateString('zh-CN')} 前有效`}
            </p>
          </div>

          {(state.items ?? []).length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              该分享已没有可播放的音频
            </p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {state.items!.map((it, i) => (
                <div
                  key={i}
                  className="rounded-2xl border border-border bg-card px-3.5 py-3"
                >
                  <div className="flex items-center gap-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold tabular-nums text-primary">
                      {i + 1}
                    </span>
                    <p className="min-w-0 flex-1 truncate text-[13px] font-medium">
                      {it.title || `第 ${i + 1} 段`}
                    </p>
                    {it.bytes > 0 && (
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {fmtBytes(it.bytes)}
                      </span>
                    )}
                  </div>
                  {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                  <audio
                    controls
                    preload="none"
                    src={it.url}
                    className="mt-2 w-full"
                    aria-label={`播放第 ${i + 1} 段朗读`}
                  />
                </div>
              ))}
            </div>
          )}

          {!embedded && (
            <p className="flex items-center justify-center gap-1 pt-2 text-[11px] text-muted-foreground/70">
              <Clock3 className="size-3" /> 来自「背书吧」· 分享到期后链接自动失效
            </p>
          )}
        </>
      )}
    </div>
  )

  if (embedded) return inner
  return <div className="min-h-dvh bg-background">{inner}</div>
}
