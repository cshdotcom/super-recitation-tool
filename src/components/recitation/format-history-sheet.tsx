'use client'
import { safeFetch } from '@/lib/api'

// FormatHistorySheet — AI 排版历史（v2.10.0+）：完整时间轴 + 搜索 + 详情 diff + 回退。
// 数据：GET /api/format-history?cardId=&q=（列表）→ /api/format-history/:id（详情）
// 回退：POST /api/format-history/:id/revert（服务端改卡片 blocks + 落 revert 记录）
// 详情 diff：客户端行级 LCS 比对 before/after，红=删除 / 绿=新增，改动的行成对展示；
// 审批明细（AI 去噪勾选记录）原样展示。支持单条删除。
import * as React from 'react'
import {
  History,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'

import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'

interface HistoryItem {
  id: string
  cardId: string
  cardTitle: string
  blockIndex: number
  source: string
  prompt: string
  changesCount: number
  beforePreview: string
  afterPreview: string
  beforeLen: number
  afterLen: number
  createdAt: string
}

interface DetailItem extends HistoryItem {
  changes: Array<{ from: string; to: string; reason: string; approved: boolean }>
  before: string
  after: string
}

const SOURCE_META: Record<string, { label: string; className: string }> = {
  ai: { label: 'AI 排版', className: 'bg-primary/10 text-primary' },
  'ai-approve': { label: '审批去噪', className: 'bg-emerald-500/10 text-emerald-600' },
  'ai-refine': { label: '需求再改', className: 'bg-amber-500/10 text-amber-600' },
  manual: { label: '手动保存', className: 'bg-muted text-foreground/80' },
  revert: { label: '回退', className: 'bg-destructive/10 text-destructive' },
}

/** 行级 diff（LCS）：改动的行成对返回（del + add）。 */
function lineDiff(
  before: string,
  after: string,
): Array<{ type: 'same' | 'del' | 'add'; text: string }> {
  const a = before.split(/\n/)
  const b = after.split(/\n/)
  // LCS 表（限长保护：超长时退化为简化对比）
  const MAX = 600
  if (a.length > MAX || b.length > MAX) {
    return [
      { type: 'del', text: before.slice(0, 500) },
      { type: 'add', text: after.slice(0, 500) },
    ]
  }
  const n = a.length
  const m = b.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const out: Array<{ type: 'same' | 'del' | 'add'; text: string }> = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      if (out.length === 0 || out[out.length - 1].type !== 'same') {
        out.push({ type: 'same', text: a[i] })
      } else {
        // 连续相同行合并成一条（展示压缩）
        out[out.length - 1].text += `\n${a[i]}`
      }
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', text: a[i] })
      i++
    } else {
      out.push({ type: 'add', text: b[j] })
      j++
    }
  }
  while (i < n) {
    out.push({ type: 'del', text: a[i] })
    i++
  }
  while (j < m) {
    out.push({ type: 'add', text: b[j] })
    j++
  }
  return out
}

function fmtTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('zh-CN', { hour12: false })
}

interface FormatHistorySheetProps {
  open: boolean
  onOpenChange: (v: boolean) => void
  cardId: string
  /** 回退成功后把服务端返回的 blocks 更新回编辑器。 */
  onReverted?: (blocks: Array<{ front: string; back: string; hidden?: boolean }>) => void
}

export function FormatHistorySheet({
  open,
  onOpenChange,
  cardId,
  onReverted,
}: FormatHistorySheetProps) {
  const [items, setItems] = React.useState<HistoryItem[]>([])
  const [loading, setLoading] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [detail, setDetail] = React.useState<DetailItem | null>(null)
  const [, setDetailLoading] = React.useState(false)
  const [revertTarget, setRevertTarget] = React.useState<HistoryItem | null>(null)
  const [reverting, setReverting] = React.useState(false)
  /** 排序 / 来源 / 时间范围筛选（历史记录多时用）。 */
  const [sortBy, setSortBy] = React.useState<'new' | 'old' | 'changes'>('new')
  const [sourceFilter, setSourceFilter] = React.useState<string>('all')
  const [rangeFilter, setRangeFilter] = React.useState<'all' | '1' | '7' | '30'>('all')

  const load = React.useCallback(
    async (q: string) => {
      setLoading(true)
      try {
        const res = await safeFetch(
          `/api/format-history?cardId=${encodeURIComponent(cardId)}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
        )
        const data = (await res.json().catch(() => ({}))) as { items?: HistoryItem[] }
        setItems(Array.isArray(data.items) ? data.items : [])
      } catch {
        toast.error('历史加载失败')
      } finally {
        setLoading(false)
      }
    },
    [cardId],
  )

  React.useEffect(() => {
    if (open) void load(query)
  }, [open])

  React.useEffect(() => {
    if (!open) {
      setDetail(null)
      setQuery('')
    }
  }, [open])

  const openDetail = async (id: string) => {
    setDetailLoading(true)
    try {
      const res = await safeFetch(`/api/format-history/${encodeURIComponent(id)}`)
      const data = (await res.json().catch(() => ({}))) as { item?: DetailItem }
      if (data.item) setDetail(data.item)
      else toast.error('详情加载失败')
    } finally {
      setDetailLoading(false)
    }
  }

  const doRevert = async () => {
    if (!revertTarget) return
    setReverting(true)
    const tid = toast.loading('正在回退…')
    try {
      const res = await safeFetch(
        `/api/format-history/${encodeURIComponent(revertTarget.id)}/revert`,
        { method: 'POST' },
      )
      const data = (await res.json().catch(() => ({}))) as {
        card?: { blocks?: Array<{ front: string; back: string; hidden?: boolean }> }
        error?: string
      }
      if (!res.ok || !data.card) throw new Error(data.error || '回退失败')
      toast.success('已回退到该记录之前的状态', { id: tid })
      if (onReverted && data.card.blocks) onReverted(data.card.blocks)
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '回退失败', { id: tid })
    } finally {
      setReverting(false)
      setRevertTarget(null)
    }
  }

  const deleteItem = async (id: string) => {
    try {
      const res = await safeFetch(`/api/format-history/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error('删除失败')
      setItems((prev) => prev.filter((x) => x.id !== id))
      if (detail?.id === id) setDetail(null)
      toast.success('已删除该条历史')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    }
  }


  /** 过滤 + 排序后的历史列表（不改服务端数据，纯前端视角切换）。 */
  const visibleItems = React.useMemo(() => {
    const now = Date.now()
    const dayMs = 24 * 60 * 60 * 1000
    const windowMs =
      rangeFilter === 'all' ? 0 : Number(rangeFilter) * dayMs
    const sourceGroup = (src: string) =>
      src === 'ai' || src === 'ai-refine'
        ? 'ai'
        : src === 'ai-approve'
          ? 'ai-approve'
          : src === 'manual'
            ? 'manual'
            : src === 'revert'
              ? 'revert'
              : src
    const list = items.filter((it) => {
      if (sourceFilter !== 'all' && sourceGroup(it.source) !== sourceFilter) return false
      if (windowMs > 0) {
        const t = new Date(it.createdAt).getTime()
        if (!Number.isFinite(t) || now - t > windowMs) return false
      }
      return true
    })
    const sorted = [...list]
    if (sortBy === 'new') {
      sorted.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
    } else if (sortBy === 'old') {
      sorted.sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt))
    } else {
      sorted.sort((a, b) => b.changesCount - a.changesCount)
    }
    return sorted
  }, [items, sourceFilter, rangeFilter, sortBy])

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto flex h-[80vh] max-w-2xl flex-col rounded-t-3xl p-0">
        <SheetHeader className="shrink-0 border-b border-border px-5 pb-3 pt-4">
          <SheetTitle className="flex items-center gap-2 text-base font-bold">
            <History className="size-4.5" strokeWidth={1.75} />
            排版历史 · 时间轴
          </SheetTitle>
          <div className="mt-2 flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void load(query.trim())
                }}
                placeholder="搜索修改内容 / 需求关键词，回车搜索…"
                className="h-9 rounded-xl pl-9 text-sm"
              />
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void load(query.trim())}
              className="h-9 rounded-xl"
            >
              搜索
            </Button>
          </div>

          {/* 排序 / 来源 / 时间范围：快速缩小历史记录 */}
          <div className="flex flex-wrap items-center gap-1.5 pb-2">
            <select
              aria-label="历史排序"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'new' | 'old' | 'changes')}
              className="h-8 rounded-full border border-border bg-background px-2 text-[12px] text-foreground"
            >
              <option value="new">最新在前</option>
              <option value="old">最早在前</option>
              <option value="changes">改动最多</option>
            </select>
            <select
              aria-label="时间范围"
              value={rangeFilter}
              onChange={(e) => setRangeFilter(e.target.value as 'all' | '1' | '7' | '30')}
              className="h-8 rounded-full border border-border bg-background px-2 text-[12px] text-foreground"
            >
              <option value="all">全部时间</option>
              <option value="1">今天</option>
              <option value="7">近 7 天</option>
              <option value="30">近 30 天</option>
            </select>
            {(
              [
                ['all', '全部来源'],
                ['ai', 'AI 排版'],
                ['ai-approve', '审批去噪'],
                ['manual', '手动保存'],
                ['revert', '回退'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={sourceFilter === key}
                onClick={() => setSourceFilter(key)}
                className={cn(
                  'h-8 rounded-full border px-2.5 text-[12px] transition-colors',
                  sourceFilter === key
                    ? 'border-primary/50 bg-primary/10 text-primary'
                    : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : detail ? (
            /* ---------- 详情视图 ---------- */
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDetail(null)}
                  className="rounded-xl"
                >
                  <X className="mr-1 size-3.5" /> 返回列表
                </Button>
                <span
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-[11px] font-medium',
                    (SOURCE_META[detail.source] ?? SOURCE_META.ai).className,
                  )}
                >
                  {(SOURCE_META[detail.source] ?? SOURCE_META.ai).label}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {fmtTime(detail.createdAt)} ·{' '}
                {detail.blockIndex >= 0 ? `第 ${detail.blockIndex + 1} 块` : '全文'} ·{' '}
                {detail.beforeLen} → {detail.afterLen} 字
              </p>
              {detail.prompt && (
                <div className="rounded-xl border border-border bg-muted/40 px-3 py-2">
                  <p className="text-[11px] font-medium text-muted-foreground">自定义需求</p>
                  <p className="mt-0.5 text-[13px] leading-relaxed">{detail.prompt}</p>
                </div>
              )}
              {detail.changes.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-medium text-muted-foreground">
                    AI 去噪审批明细（{detail.changes.length} 处 · 勾选为已同意删除）
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {detail.changes.map((c, i) => (
                      <div
                        key={i}
                        className={cn(
                          'rounded-xl border px-3 py-1.5 text-[13px]',
                          c.approved
                            ? 'border-destructive/25 bg-destructive/5'
                            : 'border-border bg-card',
                        )}
                      >
                        <span className="line-clamp-2 break-all">{c.from || '（片段为空）'}</span>
                        <span className="block text-[11px] text-muted-foreground">
                          {c.reason} · {c.approved ? '已删除' : '已保留'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">
                  内容变化（红 = 删除，绿 = 新增；AI 只允许加排版符号，红行多为去噪删除）
                </p>
                <div className="max-h-72 overflow-y-auto rounded-xl border border-border bg-card font-mono text-[12px] leading-relaxed">
                  {lineDiff(detail.before, detail.after).map((d, i) => (
                    <div
                      key={i}
                      className={cn(
                        'whitespace-pre-wrap break-all border-b border-border/40 px-3 py-1',
                        d.type === 'del' && 'bg-destructive/10 text-destructive',
                        d.type === 'add' && 'bg-emerald-500/10 text-emerald-600',
                        d.type === 'same' && 'text-muted-foreground/70',
                      )}
                    >
                      {d.type === 'del' ? '− ' : d.type === 'add' ? '+ ' : '  '}
                      {d.text.length > 200 ? `${d.text.slice(0, 200)}…` : d.text}
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2 pb-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setRevertTarget(detail)}
                  className="rounded-xl"
                >
                  <RotateCcw className="mr-1 size-3.5" strokeWidth={1.75} />
                  回退到此记录之前
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void deleteItem(detail.id)}
                  className="rounded-xl text-destructive hover:text-destructive"
                >
                  <Trash2 className="mr-1 size-3.5" strokeWidth={1.75} />
                  删除此条历史
                </Button>
              </div>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <History className="size-10 text-muted-foreground/40" strokeWidth={1.5} />
              <p className="text-sm text-muted-foreground">
                {items.length === 0
                  ? '暂无排版历史 —— AI 排版 / 审批去噪 / 手动保存都会记录在这里'
                  : '当前筛选条件下没有记录，换个来源或时间范围试试'}
              </p>
            </div>
          ) : (
            /* ---------- 时间轴列表 ---------- */
            <ol className="flex flex-col">
              {visibleItems.map((it, i) => {
                const meta = SOURCE_META[it.source] ?? SOURCE_META.ai
                return (
                  <li key={it.id} className="relative flex gap-3 pb-1">
                    {/* 时间轴竖线与节点 */}
                    <div className="flex w-4 shrink-0 flex-col items-center">
                      <span
                        className={cn(
                          'z-10 mt-1.5 size-2.5 rounded-full border-2 border-background',
                          i === 0 ? 'bg-primary' : 'bg-muted-foreground/40',
                        )}
                      />
                      {i < visibleItems.length - 1 && (
                        <span className="w-px flex-1 bg-border" />
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void openDetail(it.id)}
                      className="mb-2 flex-1 rounded-2xl border border-border bg-card px-3.5 py-2.5 text-left transition-colors hover:border-primary/30"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-[11px] font-medium',
                            meta.className,
                          )}
                        >
                          {meta.label}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {fmtTime(it.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-1 text-[13px] text-foreground/90">
                        {it.beforePreview.slice(0, 60) || '（空）'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {it.blockIndex >= 0 ? `第 ${it.blockIndex + 1} 块 · ` : '全文 · '}
                        {it.beforeLen} → {it.afterLen} 字
                        {it.changesCount > 0 && ` · 审批 ${it.changesCount} 处`}
                        {it.prompt && ' · 含自定义需求'}
                      </p>
                    </button>
                  </li>
                )
              })}
            </ol>
          )}
        </div>

        <AlertDialog
          open={!!revertTarget}
          onOpenChange={(v) => {
            if (!v) setRevertTarget(null)
          }}
        >
          <AlertDialogContent className="rounded-2xl">
            <AlertDialogHeader>
              <AlertDialogTitle>回退到这条记录之前？</AlertDialogTitle>
              <AlertDialogDescription>
                当前内容将被该次修改前的内容替换（回退动作本身也会记入历史，可再回退）。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={reverting}>取消</AlertDialogCancel>
              <AlertDialogAction onClick={(e) => {
                e.preventDefault()
                void doRevert()
              }}>
                {reverting ? '回退中…' : '确认回退'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  )
}
