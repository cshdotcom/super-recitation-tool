'use client'
import { safeFetch } from '@/lib/api'

import * as React from 'react'
import { BarChart3, ChevronLeft, ChevronRight, Loader2, Search, Settings2, X } from 'lucide-react'
import { toast } from 'sonner'

import type { Mastery, ReviewStats } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

interface ReviewStatsViewProps {
  onBack: () => void
  /** 打开复习计划管理（页面拥有者接线）；不传则隐藏入口 */
  onOpenPlanManager?: () => void
  /** 打开 FSRS 算法统计仪表盘（v2.8.0+）；不传则隐藏入口 */
  onOpenAlgorithmStats?: () => void
}

const MASTERY_COLORS: Record<Mastery, string> = {
  familiar: '#5b5bf0', // 熟悉 蓝紫
  fuzzy: '#f59e0b', // 模糊 橙
  forget: '#ef4444', // 忘记 红
  none: '#d4d4d8', // 未复习 灰
}

const MASTERY_LEGEND: { key: Mastery; label: string }[] = [
  { key: 'familiar', label: '熟悉' },
  { key: 'fuzzy', label: '模糊' },
  { key: 'forget', label: '忘记' },
  { key: 'none', label: '未复习' },
]

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function StatCell({ value, unit, label }: { value: number; unit: string; label: string }) {
  return (
    <div className="flex flex-col items-center">
      <p className="text-4xl font-bold tabular-nums">
        {value}
        <span className="ml-0.5 text-sm font-medium text-muted-foreground">{unit}</span>
      </p>
      <p className="mt-1.5 text-sm text-muted-foreground">{label}</p>
    </div>
  )
}

// SVG donut 饼图：4 色分段，值为 0 时不画；全为 0 时整圆灰色。
function MasteryDonut({ mastery }: { mastery: Record<Mastery, number> }) {
  const R = 78
  const C = 2 * Math.PI * R
  const entries = (Object.keys(MASTERY_COLORS) as Mastery[]).map(
    (k) => [k, mastery[k] ?? 0] as const,
  )
  const total = entries.reduce((s, [, v]) => s + v, 0)

  let acc = 0
  const segs = (
    total > 0
      ? entries
          .filter(([, v]) => v > 0)
          .map(([k, v]) => {
            const len = (v / total) * C
            const seg = { color: MASTERY_COLORS[k], len, off: acc }
            acc += len
            return seg
          })
      : []
  ) as { color: string; len: number; off: number }[]

  return (
    <svg viewBox="0 0 220 220" className="size-[220px]" role="img" aria-label="掌握情况饼图">
      {total === 0 ? (
        <circle cx="110" cy="110" r={R} fill="none" stroke={MASTERY_COLORS.none} strokeWidth={30} />
      ) : (
        segs.map((s, i) => (
          <circle
            key={i}
            cx="110"
            cy="110"
            r={R}
            fill="none"
            stroke={s.color}
            strokeWidth={30}
            strokeDasharray={`${s.len} ${C - s.len}`}
            strokeDashoffset={-s.off}
            transform="rotate(-90 110 110)"
          />
        ))
      )}
    </svg>
  )
}

// 复习统计页：今日/连续/用时 + 掌握情况饼图 + 复习日历。
export function ReviewStatsView({ onBack, onOpenPlanManager, onOpenAlgorithmStats }: ReviewStatsViewProps) {
  const now = new Date()
  const [stats, setStats] = React.useState<ReviewStats | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [year, setYear] = React.useState(now.getFullYear())
  const [month, setMonth] = React.useState(now.getMonth() + 1)
  const [onlyReviewed, setOnlyReviewed] = React.useState(false)
  const [selectedDay, setSelectedDay] = React.useState<string | null>(null)

  // 某天复习明细（点日历后加载）：支持关键词搜索 + 结果筛选。
  type DayReviewItem = {
    id: string
    cardId: string
    cardTitle: string
    action: 'familiar' | 'fuzzy' | 'forget'
    durationSec: number
    createdAt: string
  }
  const [dayItems, setDayItems] = React.useState<DayReviewItem[]>([])
  const [dayLoading, setDayLoading] = React.useState(false)
  const [dayQuery, setDayQuery] = React.useState('')
  const [dayGrade, setDayGrade] = React.useState<'all' | 'familiar' | 'fuzzy' | 'forget'>('all')

  React.useEffect(() => {
    if (!selectedDay) {
      setDayItems([])
      return
    }
    let cancelled = false
    setDayLoading(true)
    const timer = setTimeout(() => {
      const params = new URLSearchParams({
        date: selectedDay,
        tzOffset: String(new Date().getTimezoneOffset()),
        grade: dayGrade,
      })
      if (dayQuery.trim()) params.set('q', dayQuery.trim())
      void (async () => {
        try {
          const res = await safeFetch(`/api/review?${params.toString()}`)
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const data = (await res.json()) as { items: DayReviewItem[] }
          if (!cancelled) setDayItems(data.items ?? [])
        } catch {
          if (!cancelled) {
            setDayItems([])
            toast.error('当天复习明细加载失败')
          }
        } finally {
          if (!cancelled) setDayLoading(false)
        }
      })()
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [selectedDay, dayQuery, dayGrade])

  const todayKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  // 年份下拉完全由真实 ReviewLog 数据驱动：日历里出现过的年份 + 当前年。
  const years = React.useMemo(() => {
    const currentYear = new Date().getFullYear()
    const ys = new Set<number>([currentYear])
    for (const key of Object.keys(stats?.calendar ?? {})) {
      const y = Number.parseInt(key.slice(0, 4), 10)
      if (!Number.isNaN(y) && y > 2000 && y <= currentYear) ys.add(y)
    }
    return [...ys].sort((a, b) => a - b)
  }, [stats])

  React.useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await safeFetch(`/api/review?tzOffset=${new Date().getTimezoneOffset()}`)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as ReviewStats
        if (!cancelled) setStats(data)
      } catch (err) {
        console.error('[ReviewStatsView] load failed:', err)
        if (!cancelled) toast.error('复习统计加载失败，请稍后重试')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const mastery: Record<Mastery, number> = stats?.mastery ?? {
    familiar: 0,
    fuzzy: 0,
    forget: 0,
    none: 0,
  }
  const calendar = stats?.calendar ?? {}

  // 日历格子（周一开头）
  const firstWeekday = (new Date(year, month - 1, 1).getDay() + 6) % 7
  const daysInMonth = new Date(year, month, 0).getDate()
  const cells: (number | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ]
  const dayKey = (d: number) => `${year}-${pad(month)}-${pad(d)}`

  // 上/下一个月导航：跨年时自动滚转。
  const goPrevMonth = React.useCallback(() => {
    setMonth((m) => {
      if (m === 1) {
        setYear((y) => y - 1)
        return 12
      }
      return m - 1
    })
    setSelectedDay(null)
  }, [])
  const goNextMonth = React.useCallback(() => {
    setMonth((m) => {
      if (m === 12) {
        setYear((y) => y + 1)
        return 1
      }
      return m + 1
    })
    setSelectedDay(null)
  }, [])

  // 选中的某天详情：根据 calendar 计数显示该日复习次数。
  const selectedInfo = React.useMemo(() => {
    if (!selectedDay) return null
    const [sy, sm, sd] = selectedDay.split('-').map(Number)
    if (!sy || !sm || !sd) return null
    const count = calendar[selectedDay] ?? 0
    return {
      key: selectedDay,
      year: sy,
      month: sm,
      day: sd,
      count,
      isToday: selectedDay === todayKey,
    }
  }, [selectedDay, calendar, todayKey])

  return (
    <div className="flex min-h-screen flex-col bg-muted/40">
      {/* 顶栏 */}
      <header className="sticky top-0 z-40 border-b border-border bg-background/85 backdrop-blur">
        <div className="relative mx-auto flex h-14 max-w-2xl items-center px-4">
          <button
            type="button"
            onClick={onBack}
            aria-label="返回"
            className="z-10 flex size-9 items-center justify-center rounded-full transition-colors hover:bg-muted"
          >
            <ChevronLeft className="size-6" strokeWidth={2} />
          </button>
          {onOpenPlanManager && (
            <button
              type="button"
              onClick={onOpenPlanManager}
              aria-label="复习计划设置"
              title="复习计划设置"
              className="z-10 ml-1 flex size-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Settings2 className="size-5" strokeWidth={1.9} />
            </button>
          )}
          {onOpenAlgorithmStats && (
            <button
              type="button"
              onClick={onOpenAlgorithmStats}
              aria-label="算法仪表盘"
              title="算法统计仪表盘（FSRS 记忆模型 / 间隔分布 / 热力图）"
              className="z-10 ml-auto flex size-10 items-center justify-center rounded-full text-emerald-600 transition-colors hover:bg-emerald-500/10"
            >
              <BarChart3 className="size-5" strokeWidth={1.9} />
            </button>
          )}
          <h1 className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-lg font-bold">
            复习统计
          </h1>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 pb-16 pt-5">
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-24 text-muted-foreground">
            <Loader2 className="size-6 animate-spin" />
            <p className="text-sm">加载中…</p>
          </div>
        ) : !stats ? (
          <div className="py-24 text-center text-sm text-muted-foreground">暂无统计数据</div>
        ) : (
          <>
            {/* 顶部三项统计 */}
            <div className="grid grid-cols-3 rounded-2xl bg-card py-5 shadow-sm">
              <StatCell value={stats.todayCount} unit="次" label="今日复习" />
              <StatCell value={stats.streakDays} unit="天" label="连续复习" />
              <StatCell value={Math.floor(stats.todaySeconds / 60)} unit="分钟" label="今日用时" />
            </div>

            {/* 掌握情况 */}
            <h2 className="mb-3 mt-7 text-xl font-bold">掌握情况</h2>
            <div className="rounded-2xl bg-card p-5 shadow-sm">
              <div className="flex items-center justify-center">
                {mastery.none > 0 && (
                  <div className="flex items-center gap-2 pr-2">
                    <div className="text-right leading-tight">
                      <p className="text-xl font-bold tabular-nums">{mastery.none}</p>
                      <p className="text-xs text-muted-foreground">未复习</p>
                    </div>
                    <span aria-hidden className="h-px w-5 bg-zinc-400" />
                  </div>
                )}
                <MasteryDonut mastery={mastery} />
              </div>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
                {MASTERY_LEGEND.map((l) => (
                  <span
                    key={l.key}
                    className="flex items-center gap-1.5 text-sm text-muted-foreground"
                  >
                    <span
                      aria-hidden
                      className="size-2.5 rounded-full"
                      style={{ backgroundColor: MASTERY_COLORS[l.key] }}
                    />
                    {l.label}
                  </span>
                ))}
              </div>
            </div>

            {/* 复习日历 */}
            <h2 className="mb-3 mt-7 text-xl font-bold">复习日历</h2>
            <div className="rounded-2xl bg-card p-4 shadow-sm">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={goPrevMonth}
                  aria-label="上个月"
                  className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ChevronLeft className="size-5" strokeWidth={2} />
                </button>
                <Select value={String(year)} onValueChange={(v) => { setYear(Number(v)); setSelectedDay(null) }}>
                  <SelectTrigger
                    size="sm"
                    aria-label="选择年份"
                    className="w-[92px] border-0 bg-transparent px-2 text-base font-bold shadow-none focus-visible:ring-0"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {years.map((y) => (
                      <SelectItem key={y} value={String(y)}>
                        {y}年
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={String(month)} onValueChange={(v) => { setMonth(Number(v)); setSelectedDay(null) }}>
                  <SelectTrigger
                    size="sm"
                    aria-label="选择月份"
                    className="w-[76px] border-0 bg-transparent px-2 text-base font-bold shadow-none focus-visible:ring-0"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MONTHS.map((m) => (
                      <SelectItem key={m} value={String(m)}>
                        {m}月
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <button
                  type="button"
                  onClick={goNextMonth}
                  aria-label="下个月"
                  className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ChevronRight className="size-5" strokeWidth={2} />
                </button>
                <label className="ml-auto flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox
                    checked={onlyReviewed}
                    onCheckedChange={(v) => setOnlyReviewed(v === true)}
                    aria-label="只显示已复习的日期"
                    className="size-4"
                  />
                  已复习
                </label>
              </div>

              <div className="mt-3 grid grid-cols-7 gap-1">
                {WEEKDAYS.map((w) => (
                  <div
                    key={w}
                    className="flex h-8 items-center justify-center text-sm text-muted-foreground"
                  >
                    {w}
                  </div>
                ))}
                {cells.map((d, i) => {
                  if (d === null) return <div key={`blank-${i}`} aria-hidden />
                  const key = dayKey(d)
                  const count = calendar[key] ?? 0
                  const isToday = key === todayKey
                  const isSelected = key === selectedDay
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSelectedDay(key)}
                      aria-pressed={isSelected}
                      aria-label={`${year}年${month}月${d}日，复习 ${count} 次`}
                      className={cn(
                        'flex h-9 items-center justify-center rounded-lg text-sm tabular-nums transition-colors',
                        count > 0
                          ? 'bg-emerald-600 font-semibold text-white hover:bg-emerald-700'
                          : 'text-foreground hover:bg-muted',
                        count === 0 && onlyReviewed && 'invisible',
                        isToday && 'ring-1 ring-inset ring-zinc-900',
                        isSelected && 'outline outline-2 outline-offset-1 outline-zinc-900',
                      )}
                    >
                      {d}
                    </button>
                  )
                })}
              </div>

              {/* 选中某天的详情面板：展示该日复习次数 */}
              {selectedInfo && (
                <div className="mt-4 rounded-xl border border-border bg-muted/30 px-4 py-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-bold">
                        {selectedInfo.year}年{selectedInfo.month}月{selectedInfo.day}日
                        {selectedInfo.isToday && (
                          <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                            今天
                          </span>
                        )}
                      </p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {selectedInfo.count > 0
                          ? `当天复习了 ${selectedInfo.count} 次`
                          : '当天没有复习记录'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedDay(null)}
                      aria-label="关闭"
                      className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <X className="size-4" strokeWidth={2} />
                    </button>
                  </div>

                  {selectedInfo.count > 0 && (
                    <div className="mt-3 flex items-center gap-2">
                      <label className="relative flex h-9 min-w-0 flex-1 items-center">
                        <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
                        <input
                          value={dayQuery}
                          onChange={(e) => setDayQuery(e.target.value)}
                          placeholder="搜索当天复习的内容…"
                          aria-label="搜索当天复习内容"
                          className="h-9 w-full rounded-full border border-border bg-background pl-8 pr-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      </label>
                      <Select
                        value={dayGrade}
                        onValueChange={(v) => setDayGrade(v as typeof dayGrade)}
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label="按复习结果筛选"
                          className="h-9 w-[92px] shrink-0 rounded-full text-xs"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">全部结果</SelectItem>
                          <SelectItem value="familiar">熟悉</SelectItem>
                          <SelectItem value="fuzzy">模糊</SelectItem>
                          <SelectItem value="forget">忘记</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {selectedInfo.count > 0 && (
                    <div className="mt-2 max-h-64 space-y-1 overflow-y-auto [scrollbar-width:thin]">
                      {dayLoading && (
                        <p className="flex items-center gap-1.5 py-3 text-xs text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin" /> 加载中…
                        </p>
                      )}
                      {!dayLoading && dayItems.length === 0 && (
                        <p className="py-3 text-center text-xs text-muted-foreground">
                          {dayQuery.trim() || dayGrade !== 'all'
                            ? '没有符合筛选条件的记录'
                            : '当天没有明细记录'}
                        </p>
                      )}
                      {!dayLoading &&
                        dayItems.map((it) => (
                          <div
                            key={it.id}
                            className="flex items-center gap-2 rounded-lg bg-background px-2.5 py-2 text-xs"
                          >
                            <span
                              className={cn(
                                'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                                it.action === 'familiar'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : it.action === 'fuzzy'
                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    : 'bg-red-500/15 text-red-700 dark:text-red-300',
                              )}
                            >
                              {it.action === 'familiar'
                                ? '熟悉'
                                : it.action === 'fuzzy'
                                  ? '模糊'
                                  : '忘记'}
                            </span>
                            <span className="min-w-0 flex-1 truncate" title={it.cardTitle}>
                              {it.cardTitle}
                            </span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">
                              {new Date(it.createdAt).toLocaleTimeString('zh-CN', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                              {it.durationSec > 0 ? ` · ${it.durationSec}s` : ''}
                            </span>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  )
}
