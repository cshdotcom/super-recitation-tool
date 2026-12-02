// Review plan template endpoints (require login).
// GET    /api/plans              -> list all plans (built-in first, then oldest custom); seeds the built-in 标准艾宾浩斯 when the table is empty
// GET    /api/plans?assignments=1 -> { assignments: Record<cardId, planId> } 仅返回绑定了 activePlanId 的卡片
// POST   /api/plans              -> create a custom plan { name, days }
// PATCH  /api/plans              -> update a custom plan { id, name?, days? } (built-in plans are rejected)
// PATCH  /api/plans { action: 'assign', id, cardIds } -> 把计划应用到所选卡片（设置 activePlanId）
// PATCH  /api/plans { action: 'clear', cardIds }      -> 清除所选卡片的 activePlanId（回到 FSRS 调度）
// DELETE /api/plans?id=          -> delete a custom plan (built-in plans are rejected)
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSessionUser } from '@/lib/auth'
import { nextReviewDate } from '@/lib/card'
import type { ReviewPlanData } from '@/lib/types'

const DAY_MS = 86_400_000

/** UTC 日索引（按 tzOffset 偏移到当地日历日）。 */
function localDayIndex(d: Date, tzOffsetMin: number): number {
  const localMs = d.getTime() - tzOffsetMin * 60_000
  return Math.floor(localMs / DAY_MS)
}

/** 解析 ReviewPlan.days（JSON number[]），过滤非有限数并升序排序。 */
function parsePlanDays(raw: string): number[] {
  try {
    const parsed: unknown = JSON.parse(raw || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((d): d is number => typeof d === 'number' && Number.isFinite(d))
      .sort((a, b) => a - b)
  } catch {
    return []
  }
}

export const runtime = 'nodejs'

// Built-in Ebbinghaus schedule seeded on first GET.
const BUILTIN_NAME = '标准艾宾浩斯'
const BUILTIN_DAYS = [0, 1, 2, 4, 7, 15]

// Prisma row shape (days is a JSON string).
interface PlanRow {
  id: string
  name: string
  days: string
  builtIn: boolean
  createdAt: Date
  updatedAt: Date
}

// Parse the stored days JSON, keeping only finite numbers.
function parseDays(raw: string): number[] {
  try {
    const parsed: unknown = JSON.parse(raw || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter((d): d is number => typeof d === 'number' && Number.isFinite(d))
  } catch {
    return []
  }
}

function serializePlan(p: PlanRow): ReviewPlanData {
  return {
    id: p.id,
    name: p.name,
    days: parseDays(p.days),
    builtIn: p.builtIn,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  }
}

// ---------- input validation ----------

type Valid<T> = { ok: true; value: T }
type Invalid = { ok: false; error: string }

/** name: non-empty trimmed string, ≤ 30 chars. */
function validateName(raw: unknown): Valid<string> | Invalid {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: '名称不能为空' }
  }
  const name = raw.trim()
  if (name.length > 30) {
    return { ok: false, error: '名称不能超过30个字符' }
  }
  return { ok: true, value: name }
}

/** days: array of 1-12 integers within 0-365, deduped, ascending. */
function validateDays(raw: unknown): Valid<number[]> | Invalid {
  if (!Array.isArray(raw)) {
    return { ok: false, error: '复习时间安排不能为空' }
  }
  const ints = raw.filter(
    (d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 365,
  )
  if (ints.length !== raw.length) {
    return { ok: false, error: '复习天数需为0-365的整数' }
  }
  const days = Array.from(new Set(ints)).sort((a, b) => a - b)
  if (days.length < 1 || days.length > 12) {
    return { ok: false, error: '复习次数需为1-12次' }
  }
  return { ok: true, value: days }
}

// ---------- handlers ----------

/** 校验 cardIds 入参：string[]，去重，最多 2000 个。 */
function validateCardIds(raw: unknown): Valid<string[]> | Invalid {
  if (!Array.isArray(raw)) return { ok: false, error: 'cardIds 必须为数组' }
  const ids = raw
    .map((id) => (typeof id === 'string' ? id : ''))
    .filter(Boolean)
  if (ids.length === 0) return { ok: false, error: '请至少选择一张卡片' }
  const unique = Array.from(new Set(ids)).slice(0, 2000)
  return { ok: true, value: unique }
}

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) {
      return NextResponse.json({ error: '未登录' }, { status: 401 })
    }

    // 分支：?assignments=1 返回卡片→计划绑定映射（仅含已绑定 activePlanId 的卡片）。
    if (req.nextUrl.searchParams.get('assignments') === '1') {
      const rows = await db.card.findMany({
        where: { activePlanId: { not: null } },
        select: { id: true, activePlanId: true },
      })
      const assignments: Record<string, string> = {}
      for (const c of rows) {
        if (c.activePlanId) assignments[c.id] = c.activePlanId
      }
      return NextResponse.json({ assignments })
    }

    // Seed the built-in Ebbinghaus plan when the table is empty.
    const count = await db.reviewPlan.count()
    if (count === 0) {
      await db.reviewPlan.create({
        data: { name: BUILTIN_NAME, days: JSON.stringify(BUILTIN_DAYS), builtIn: true },
      })
    }

    const rows = await db.reviewPlan.findMany({
      orderBy: [{ builtIn: 'desc' }, { createdAt: 'asc' }],
    })
    return NextResponse.json({ plans: rows.map(serializePlan) })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[GET /api/plans] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) {
      return NextResponse.json({ error: '未登录' }, { status: 401 })
    }
    const body = await req.json().catch(() => ({}))

    const name = validateName(body?.name)
    if (!name.ok) {
      return NextResponse.json({ error: name.error }, { status: 400 })
    }
    const days = validateDays(body?.days)
    if (!days.ok) {
      return NextResponse.json({ error: days.error }, { status: 400 })
    }

    const row = await db.reviewPlan.create({
      data: { name: name.value, days: JSON.stringify(days.value), builtIn: false },
    })
    return NextResponse.json(serializePlan(row), { status: 201 })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[POST /api/plans] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) {
      return NextResponse.json({ error: '未登录' }, { status: 401 })
    }
    const body = await req.json().catch(() => ({}))

    // ---- 动作分支：assign / clear（应用到卡片 / 从卡片移除）----
    // assign：把计划绑定到所选卡片（activePlanId = planId），下次评分时由计划驱动调度。
    // clear ：清除所选卡片的 activePlanId（回到 FSRS 调度）。
    if (body?.action === 'assign' || body?.action === 'clear') {
      const cardIdsRes = validateCardIds(body?.cardIds)
      if (!cardIdsRes.ok) {
        return NextResponse.json({ error: cardIdsRes.error }, { status: 400 })
      }
      const cardIds = cardIdsRes.value

      if (body.action === 'assign') {
        const planId = typeof body?.id === 'string' ? body.id : ''
        if (!planId) {
          return NextResponse.json({ error: '缺少计划ID' }, { status: 400 })
        }
        const plan = await db.reviewPlan.findUnique({ where: { id: planId } })
        if (!plan) {
          return NextResponse.json({ error: '计划不存在' }, { status: 404 })
        }
        await db.card.updateMany({
          where: { id: { in: cardIds } },
          data: { activePlanId: planId },
        })

        // ---- 即时排期（修复「应用计划不生效」：以前要等每张卡被复习一次才安排）----
        // 为每张卡计算计划的下一个里程碑并写入 nextReviewAt，应用后立即出现在待复习队列。
        // 语义与 POST /api/review 的计划驱动调度一致：
        //   无进度记录 → 按 createdAt 推算 elapsed；全部过期（旧卡）→ 以 now 重锚；
        //   已有 ReviewPlanItem 进度 → 按最大 scheduledDay 推进。
        try {
          const days = parsePlanDays(plan.days)
          if (days.length > 0) {
            const now = new Date()
            const cards = await db.card.findMany({
              where: { id: { in: cardIds } },
              select: { id: true, createdAt: true },
            })
            // 只统计已完成的计划项（未完成项是"已排期未做"的里程碑，
            // 误计入 max 会导致重排时找不到下一里程碑而跳过——排期不生效）
            const progress = await db.reviewPlanItem.groupBy({
              by: ['cardId'],
              where: { cardId: { in: cardIds }, planId, completedAt: { not: null } },
              _max: { scheduledDay: true },
            })
            const maxDayByCard = new Map(progress.map((p) => [p.cardId, p._max.scheduledDay ?? -1]))
            for (const c of cards) {
              const anchor = c.createdAt
              let nextDay: number | undefined
              const lastDay = maxDayByCard.get(c.id)
              if (lastDay !== undefined && lastDay >= 0) {
                nextDay = days.find((d) => d > lastDay)
              } else {
                const elapsed = localDayIndex(now, 0) - localDayIndex(anchor, 0)
                nextDay = days.find((d) => d > elapsed)
                if (nextDay === undefined && days[days.length - 1] > 0) {
                  // 旧卡首次应用：以现在为锚重开一轮
                  nextDay = days.find((d) => d > 0)
                }
              }
              if (nextDay === undefined) continue
              let next = nextReviewDate(anchor, nextDay, 0)
              if (next.getTime() <= now.getTime()) {
                next = nextReviewDate(now, nextDay, 0)
              }
              await db.card.update({
                where: { id: c.id },
                data: { nextReviewAt: next },
              })
            }
          }
        } catch (err) {
          // 排期失败不影响绑定结果，仅记录
          console.error('[PATCH /api/plans] schedule after assign failed:', err)
        }
        return NextResponse.json({ ok: true, assigned: cardIds.length, planId })
      }

      // clear
      await db.card.updateMany({
        where: { id: { in: cardIds } },
        data: { activePlanId: null },
      })
      return NextResponse.json({ ok: true, cleared: cardIds.length })
    }

    // ---- 常规更新：name / days ----
    const id: string = typeof body?.id === 'string' ? body.id : ''
    if (!id) {
      return NextResponse.json({ error: '缺少计划ID' }, { status: 400 })
    }

    const existing = await db.reviewPlan.findUnique({ where: { id } })
    if (!existing) {
      return NextResponse.json({ error: '计划不存在' }, { status: 404 })
    }
    if (existing.builtIn) {
      return NextResponse.json({ error: '内置计划不可修改' }, { status: 400 })
    }

    const data: { name?: string; days?: string } = {}
    if (body?.name !== undefined) {
      const name = validateName(body.name)
      if (!name.ok) {
        return NextResponse.json({ error: name.error }, { status: 400 })
      }
      data.name = name.value
    }
    if (body?.days !== undefined) {
      const days = validateDays(body.days)
      if (!days.ok) {
        return NextResponse.json({ error: days.error }, { status: 400 })
      }
      data.days = JSON.stringify(days.value)
    }
    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: '未提供修改内容' }, { status: 400 })
    }

    const row = await db.reviewPlan.update({ where: { id }, data })
    return NextResponse.json(serializePlan(row))
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[PATCH /api/plans] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) {
      return NextResponse.json({ error: '未登录' }, { status: 401 })
    }
    const id = req.nextUrl.searchParams.get('id') || ''
    if (!id) {
      return NextResponse.json({ error: '缺少计划ID' }, { status: 400 })
    }

    const existing = await db.reviewPlan.findUnique({ where: { id } })
    if (!existing) {
      return NextResponse.json({ error: '计划不存在' }, { status: 404 })
    }
    if (existing.builtIn) {
      return NextResponse.json({ error: '内置计划不可删除' }, { status: 400 })
    }

    await db.reviewPlan.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[DELETE /api/plans] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
