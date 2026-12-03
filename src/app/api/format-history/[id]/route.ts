// AI 排版历史详情（v2.10.0+）。
// GET    /api/format-history/:id -> { item } 完整 before / after / changes 审批明细
// DELETE /api/format-history/:id -> 删除该条历史（不影响卡片内容）
// session 鉴权。
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSessionUser } from '@/lib/auth'

export const runtime = 'nodejs'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await getSessionUser()
    if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 })
    const { id } = await params
    const r = await db.formatHistory.findUnique({ where: { id } })
    if (!r) return NextResponse.json({ error: '历史记录不存在' }, { status: 404 })
    let changes: unknown[] = []
    try {
      const parsed = JSON.parse(r.changes || '[]')
      if (Array.isArray(parsed)) changes = parsed
    } catch {
      changes = []
    }
    return NextResponse.json({
      item: {
        id: r.id,
        cardId: r.cardId,
        cardTitle: r.cardTitle,
        blockIndex: r.blockIndex,
        source: r.source,
        prompt: r.prompt,
        changes,
        before: r.before,
        after: r.after,
        createdAt: r.createdAt.toISOString(),
      },
    })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[GET /api/format-history/:id] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await getSessionUser()
    if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 })
    const { id } = await params
    await db.formatHistory.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[DELETE /api/format-history/:id] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
