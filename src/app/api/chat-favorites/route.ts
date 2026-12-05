// AI 对话收藏：GET / POST / PATCH / DELETE
// GET    ?conversationId=xxx  -> { favorites: [...] }（不传 = 全部收藏）
// POST   { conversationId, messageId, conversationTitle, role, content, segment?, category? }
//        -> { favorite }（同消息同片段已存在则直接返回，幂等）
// PATCH  { id, category } 或 { ids:[...], category } -> 批量改分类
// DELETE ?id=xxx 或 ?ids=a,b 或 ?messageId=xxx&segment=xxx -> { ok: true }
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAccount } from '@/lib/auth'

const MAX_CONTENT = 400_000
const DEFAULT_CATEGORY = '默认'

export async function GET(req: NextRequest) {
  const account = await requireAccount()
  if (!account) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const conversationId = req.nextUrl.searchParams.get('conversationId') || ''
  const favorites = await db.chatFavorite.findMany({
    where: conversationId ? { conversationId } : {},
    orderBy: { createdAt: 'desc' },
    take: 500,
  })
  return NextResponse.json({ favorites })
}

export async function POST(req: NextRequest) {
  const account = await requireAccount()
  if (!account) return NextResponse.json({ error: '未登录' }, { status: 401 })
  try {
    const body = await req.json().catch(() => ({}))
    const conversationId = String(body?.conversationId || '')
    const messageId = String(body?.messageId || '')
    const content = String(body?.content || '').slice(0, MAX_CONTENT)
    const segment = String(body?.segment || '').slice(0, 4000)
    if (!conversationId || !messageId || !content) {
      return NextResponse.json({ error: '缺少对话/消息/内容' }, { status: 400 })
    }
    const existing = await db.chatFavorite.findFirst({
      where: { conversationId, messageId, segment },
    })
    if (existing) return NextResponse.json({ favorite: existing })
    const favorite = await db.chatFavorite.create({
      data: {
        conversationId,
        messageId,
        conversationTitle: String(body?.conversationTitle || '').slice(0, 120),
        role: body?.role === 'user' ? 'user' : 'assistant',
        content,
        segment,
        category: String(body?.category || DEFAULT_CATEGORY).trim().slice(0, 24) || DEFAULT_CATEGORY,
      },
    })
    return NextResponse.json({ favorite })
  } catch (err) {
    console.error('[POST /api/chat-favorites] failed:', err)
    return NextResponse.json({ error: '收藏失败' }, { status: 500 })
  }
}

/** 修改收藏分类（单条 id 或批量 ids）。 */
export async function PATCH(req: NextRequest) {
  const account = await requireAccount()
  if (!account) return NextResponse.json({ error: '未登录' }, { status: 401 })
  try {
    const body = await req.json().catch(() => ({}))
    const category = String(body?.category || DEFAULT_CATEGORY).trim().slice(0, 24) || DEFAULT_CATEGORY
    const ids = Array.isArray(body?.ids)
      ? body.ids.map((x: unknown) => String(x || '')).filter(Boolean)
      : body?.id
        ? [String(body.id)]
        : []
    if (ids.length === 0) return NextResponse.json({ error: '缺少 id' }, { status: 400 })
    const r = await db.chatFavorite.updateMany({
      where: { id: { in: ids } },
      data: { category },
    })
    return NextResponse.json({ ok: true, count: r.count, category })
  } catch (err) {
    console.error('[PATCH /api/chat-favorites] failed:', err)
    return NextResponse.json({ error: '修改分类失败' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  const account = await requireAccount()
  if (!account) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const id = req.nextUrl.searchParams.get('id') || ''
  const idsRaw = req.nextUrl.searchParams.get('ids') || ''
  const ids = idsRaw.split(',').map((x) => x.trim()).filter(Boolean)
  const messageId = req.nextUrl.searchParams.get('messageId') || ''
  const segment = req.nextUrl.searchParams.get('segment')
  if (ids.length > 0) {
    const r = await db.chatFavorite.deleteMany({ where: { id: { in: ids } } })
    return NextResponse.json({ ok: true, count: r.count })
  }
  if (!id && !messageId) return NextResponse.json({ error: '缺少 id' }, { status: 400 })
  const where = id ? { id } : { messageId, ...(segment !== null ? { segment } : {}) }
  await db.chatFavorite.deleteMany({ where })
  return NextResponse.json({ ok: true })
}
