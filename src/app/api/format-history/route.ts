// AI 排版历史（v2.10.0+）— 完整时间轴。
// GET  /api/format-history?cardId=&q=&limit=  -> { items }（列表：含 source
//      徽标、prompt、变更数、时间；before/after 只回前 200 字预览，详情走 [id]）
// POST /api/format-history  { cardId, cardTitle?, blockIndex?, before, after,
//      source?, prompt?, changes? } -> { item } 落一条历史记录。
//      source: ai | ai-approve | ai-refine | manual | revert
//      changes: [{ from, to, reason, approved }] 审批明细
// session 鉴权。
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSessionUser } from '@/lib/auth'

export const runtime = 'nodejs'

const PREVIEW_LEN = 200

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 })

    const url = new URL(req.url)
    const cardId = url.searchParams.get('cardId') || ''
    const q = (url.searchParams.get('q') || '').trim()
    const limit = Math.min(
      500,
      Math.max(1, Number(url.searchParams.get('limit')) || 100),
    )

    const rows = await db.formatHistory.findMany({
      where: {
        ...(cardId ? { cardId } : {}),
        ...(q
          ? {
              OR: [
                { before: { contains: q } },
                { after: { contains: q } },
                { prompt: { contains: q } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })

    const items = rows.map((r) => {
      let changes: unknown[] = []
      try {
        const parsed = JSON.parse(r.changes || '[]')
        if (Array.isArray(parsed)) changes = parsed
      } catch {
        changes = []
      }
      return {
        id: r.id,
        cardId: r.cardId,
        cardTitle: r.cardTitle,
        blockIndex: r.blockIndex,
        source: r.source,
        prompt: r.prompt,
        changesCount: changes.length,
        beforePreview: r.before.slice(0, PREVIEW_LEN),
        afterPreview: r.after.slice(0, PREVIEW_LEN),
        beforeLen: r.before.length,
        afterLen: r.after.length,
        createdAt: r.createdAt.toISOString(),
      }
    })

    return NextResponse.json({ items })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[GET /api/format-history] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 })

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const cardId = typeof body?.cardId === 'string' ? body.cardId : ''
    const before = typeof body?.before === 'string' ? body.before : ''
    const after = typeof body?.after === 'string' ? body.after : ''
    if (!cardId || !before.trim() || !after.trim()) {
      return NextResponse.json(
        { error: '参数不正确（cardId / before / after 必填）' },
        { status: 400 },
      )
    }
    const source =
      typeof body?.source === 'string' && ['ai', 'ai-approve', 'ai-refine', 'manual', 'revert'].includes(body.source)
        ? body.source
        : 'ai'
    const blockIndex =
      typeof body?.blockIndex === 'number' && Number.isFinite(body.blockIndex)
        ? Math.trunc(body.blockIndex)
        : -1
    const prompt = typeof body?.prompt === 'string' ? body.prompt.slice(0, 2000) : ''
    let changes = '[]'
    if (Array.isArray(body?.changes)) {
      changes = JSON.stringify(
        (body.changes as unknown[]).slice(0, 200).map((c) => {
          const cc = (c ?? {}) as Record<string, unknown>
          return {
            from: typeof cc.from === 'string' ? cc.from.slice(0, 500) : '',
            to: typeof cc.to === 'string' ? cc.to.slice(0, 500) : '',
            reason: typeof cc.reason === 'string' ? cc.reason.slice(0, 300) : '',
            approved: cc.approved !== false,
          }
        }),
      )
    }

    const item = await db.formatHistory.create({
      data: {
        cardId,
        cardTitle: typeof body?.cardTitle === 'string' ? body.cardTitle.slice(0, 120) : '',
        blockIndex,
        before,
        after,
        source,
        prompt,
        changes,
      },
    })
    return NextResponse.json({ item: { id: item.id, createdAt: item.createdAt.toISOString() } }, { status: 201 })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[POST /api/format-history] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
