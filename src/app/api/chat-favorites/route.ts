// AI 对话收藏：GET / POST / DELETE
// GET    ?conversationId=xxx  -> { favorites: [...] }
// POST   { conversationId, messageId, conversationTitle, role, content, segment? }
//        -> { favorite }（同消息同片段已存在则直接返回，幂等）
// DELETE ?id=xxx 或 ?messageId=xxx&segment=xxx -> { ok: true }
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAccount } from '@/lib/auth'

const MAX_CONTENT = 400_000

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
      },
    })
    return NextResponse.json({ favorite })
  } catch (err) {
    console.error('[POST /api/chat-favorites] failed:', err)
    return NextResponse.json({ error: '收藏失败' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  const account = await requireAccount()
  if (!account) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const id = req.nextUrl.searchParams.get('id') || ''
  const messageId = req.nextUrl.searchParams.get('messageId') || ''
  const segment = req.nextUrl.searchParams.get('segment')
  if (!id && !messageId) return NextResponse.json({ error: '缺少 id' }, { status: 400 })
  const where = id ? { id } : { messageId, ...(segment !== null ? { segment } : {}) }
  await db.chatFavorite.deleteMany({ where })
  return NextResponse.json({ ok: true })
}
