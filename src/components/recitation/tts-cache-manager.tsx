'use client'
import { safeFetch } from '@/lib/api'

// TtsCacheManager（v2.10.0+）— 设置页「TTS 朗读缓存」管理区。
//   • 统计：缓存条数 / 总体积 / 命中次数（= 省掉的合成调用）
//   • 清除全部 TTS 缓存（一键清空）
//   • 按书分组：每本书 [清除本书缓存] [导出本书缓存音频 ZIP]；展开后逐条
//     [清除该段缓存]（每个播放位置独立清除）
//   • 搜索：按内容关键词过滤缓存条目
// 数据：GET /api/tts-cache?q=  DELETE {scope:'all'|'card'|ids:[…]}
//       POST /api/tts/export { fromCache:true }（导出缓存音频，不重新合成）
import * as React from 'react'
import {
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  Loader2,
  Search,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface CacheItem {
  id: string
  text: string
  voice: string
  speed: number
  bytes: number
  hits: number
  mime: string
  lastUsedAt: string
  createdAt: string
}

interface CacheGroup {
  cardId: string
  cardTitle: string
  count: number
  bytes: number
  hits: number
  lastUsedAt: string
  items: CacheItem[]
}

interface CacheStats {
  count: number
  totalBytes: number
  totalHits: number
  savedCalls: number
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function safeName(t: string, fallback = '朗读'): string {
  const s = (t || fallback).replace(/[\\/:*?"<>|\n\r\t]/g, '_').trim()
  return s.slice(0, 40) || fallback
}

/** 触发浏览器下载二进制 blob。 */
function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 8000)
}

export function TtsCacheManager() {
  const [stats, setStats] = React.useState<CacheStats | null>(null)
  const [groups, setGroups] = React.useState<CacheGroup[]>([])
  const [loading, setLoading] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [q, setQ] = React.useState('')
  const [expanded, setExpanded] = React.useState<string | null>(null)

  const load = React.useCallback(async (query: string) => {
    setLoading(true)
    try {
      const res = await safeFetch(
        `/api/tts-cache${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''}`,
      )
      const data = (await res.json().catch(() => ({}))) as {
        stats?: CacheStats
        groups?: CacheGroup[]
      }
      setStats(data.stats ?? null)
      setGroups(data.groups ?? [])
    } catch {
      toast.error('缓存数据加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void load('')
  }, [load])

  const clearAll = async () => {
    if (busy) return
    setBusy(true)
    const tid = toast.loading('正在清除全部 TTS 缓存…')
    try {
      const res = await safeFetch('/api/tts-cache', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'all' }),
      })
      const data = (await res.json().catch(() => ({}))) as { deleted?: number }
      toast.success(`已清除 ${data.deleted ?? 0} 条朗读缓存`, { id: tid })
      void load(q)
    } catch {
      toast.error('清除失败', { id: tid })
    } finally {
      setBusy(false)
    }
  }

  const clearCard = async (cardId: string, title: string) => {
    if (busy) return
    setBusy(true)
    const tid = toast.loading(`正在清除「${title}」的缓存…`)
    try {
      const res = await safeFetch('/api/tts-cache', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'card', cardId }),
      })
      const data = (await res.json().catch(() => ({}))) as { deleted?: number }
      toast.success(`已清除 ${data.deleted ?? 0} 条`, { id: tid })
      void load(q)
    } catch {
      toast.error('清除失败', { id: tid })
    } finally {
      setBusy(false)
    }
  }

  const clearItem = async (id: string) => {
    if (busy) return
    try {
      const res = await safeFetch('/api/tts-cache', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [id] }),
      })
      if (!res.ok) throw new Error('失败')
      toast.success('已清除该段缓存')
      void load(q)
    } catch {
      toast.error('清除失败')
    }
  }

  /** 导出一本书的全部缓存音频（ZIP，按区块分区；不重新合成，不花 token）。 */
  const exportCard = async (g: CacheGroup) => {
    if (busy || g.items.length === 0) return
    setBusy(true)
    const tid = toast.loading(`正在打包「${g.cardTitle}」的 ${g.items.length} 段缓存音频…`)
    try {
      const res = await safeFetch('/api/tts/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          books: [
            {
              cardId: g.cardId,
              cardTitle: g.cardTitle,
              blocks: g.items.map((it, i) => ({ index: i, text: it.text })),
            },
          ],
          fromCache: true,
        }),
      })
      if (!res.ok) {
        const e = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(e.error || '导出失败')
      }
      const blob = await res.blob()
      downloadBlob(`${safeName(g.cardTitle)}-缓存音频.zip`, blob)
      toast.success('已导出缓存音频（ZIP 按区块分区）', { id: tid })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出失败', { id: tid })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-card px-4 py-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold">
          <Database className="size-4 text-muted-foreground" strokeWidth={1.75} />
          TTS 朗读缓存
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void clearAll()}
          disabled={busy || (stats?.count ?? 0) === 0}
          className="h-8 rounded-xl text-xs text-destructive hover:text-destructive"
        >
          <Trash2 className="mr-1 size-3.5" strokeWidth={1.75} />
          清除全部
        </Button>
      </div>

      {stats && (
        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
          {stats.count} 段 · {fmtBytes(stats.totalBytes)} · 命中 {stats.totalHits} 次
          （相同内容不再重新合成，已省 {stats.totalHits} 次调用）
        </p>
      )}
      <p className="mt-0.5 text-[11px] text-muted-foreground/70">
        相同书内同一块内容再次朗读直接复用缓存音频 —— 省 token、秒出声
      </p>

      {/* 搜索 */}
      <div className="relative mt-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void load(q.trim())
          }}
          placeholder="搜索缓存内容关键词，回车搜索…"
          className="h-9 rounded-xl pl-9 text-sm"
        />
      </div>

      {/* 分组列表 */}
      <div className="mt-3 max-h-72 overflow-y-auto pr-0.5">
        {loading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : groups.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            暂无缓存 —— 朗读过的内容会自动缓存到这里
          </p>
        ) : (
          groups.map((g) => {
            const key = g.cardId || '__none__'
            const open = expanded === key
            return (
              <div key={key} className="mb-1.5 rounded-xl border border-border">
                <button
                  type="button"
                  onClick={() => setExpanded(open ? null : key)}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left"
                  aria-expanded={open}
                >
                  {open ? (
                    <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                    {g.cardTitle || '未归属书名'}
                  </span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {g.count} 段 · {fmtBytes(g.bytes)}
                  </span>
                </button>
                {open && (
                  <div className="border-t border-border px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2 pb-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void exportCard(g)}
                        disabled={busy || g.items.length === 0}
                        className="h-7 rounded-lg px-2.5 text-[11px]"
                      >
                        <Download className="mr-1 size-3" strokeWidth={1.75} />
                        导出本书缓存
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void clearCard(g.cardId, g.cardTitle)}
                        disabled={busy}
                        className="h-7 rounded-lg px-2.5 text-[11px] text-destructive hover:text-destructive"
                      >
                        <Trash2 className="mr-1 size-3" strokeWidth={1.75} />
                        清除本书缓存
                      </Button>
                    </div>
                    <div className="flex flex-col gap-1">
                      {g.items.map((it) => (
                        <div
                          key={it.id}
                          className="flex items-start gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5"
                        >
                          <button
                            type="button"
                            onClick={() => void clearItem(it.id)}
                            aria-label="清除该段缓存"
                            className="mt-0.5 shrink-0 text-muted-foreground transition-colors hover:text-destructive"
                          >
                            <Trash2 className="size-3.5" strokeWidth={1.75} />
                          </button>
                          <div className="min-w-0 flex-1">
                            <p className="line-clamp-2 break-all text-[12px] leading-snug">
                              {it.text}
                            </p>
                            <p className="mt-0.5 text-[10px] text-muted-foreground">
                              {it.voice || '默认音色'} · {it.speed}x · {fmtBytes(it.bytes)} · 命中{' '}
                              {it.hits} 次
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
