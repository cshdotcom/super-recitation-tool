// TTS 朗读缓存管理（v2.10.0+）。
// GET    /api/tts-cache?cardId=&q=  -> { stats, groups }
//   stats : { count, totalBytes, totalHits, savedCalls } — 命中即省一次合成调用
//   groups: 按书分组 [{ cardId, cardTitle, count, bytes, hits, lastUsedAt,
//           items: [{ id, text, voice, speed, bytes, hits, mime, lastUsedAt }] }]
//           未归属书的缓存归入 cardId='' 的「其他」组。
// DELETE /api/tts-cache  body:
//   { scope:'all' }                  清除全部 TTS 缓存
//   { scope:'card', cardId }          清除某本书的全部缓存
//   { ids:['a','b'] }                 清除指定缓存条目（每段/每个播放位置）
// session 鉴权。
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSessionUser } from '@/lib/auth'

export const runtime = 'nodejs'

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

function iso(d: Date): string {
  return d.toISOString()
}

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 })

    const url = new URL(req.url)
    const cardId = url.searchParams.get('cardId') || ''
    const q = (url.searchParams.get('q') || '').trim()

    const rows = await db.ttsCache.findMany({
      where: {
        ...(cardId ? { cardId } : {}),
        ...(q ? { text: { contains: q } } : {}),
      },
      orderBy: { lastUsedAt: 'desc' },
    })

    const totalBytes = rows.reduce((s, r) => s + r.bytes, 0)
    const totalHits = rows.reduce((s, r) => s + r.hits, 0)

    // 按书分组（cardId='' 为未归属/其他）
    const groupMap = new Map<
      string,
      {
        cardId: string
        cardTitle: string
        count: number
        bytes: number
        hits: number
        lastUsedAt: string
        items: CacheItem[]
      }
    >()
    for (const r of rows) {
      const key = r.cardId || ''
      let g = groupMap.get(key)
      if (!g) {
        g = {
          cardId: key,
          cardTitle: r.cardTitle || '未归属书名',
          count: 0,
          bytes: 0,
          hits: 0,
          lastUsedAt: iso(r.lastUsedAt),
          items: [],
        }
        groupMap.set(key, g)
      }
      g.count += 1
      g.bytes += r.bytes
      g.hits += r.hits
      if (r.lastUsedAt.getTime() > 0 && new Date(g.lastUsedAt) < r.lastUsedAt) {
        g.lastUsedAt = iso(r.lastUsedAt)
      }
      g.items.push({
        id: r.id,
        text: r.text, // 全文返回（导出缓存需要完整文本；UI 层自行截断展示）
        voice: r.voice,
        speed: r.speed,
        bytes: r.bytes,
        hits: r.hits,
        mime: r.mime,
        lastUsedAt: iso(r.lastUsedAt),
        createdAt: iso(r.createdAt),
      })
    }

    return NextResponse.json({
      stats: {
        count: rows.length,
        totalBytes,
        totalHits,
        savedCalls: totalHits,
      },
      groups: [...groupMap.values()].sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt)),
    })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[GET /api/tts-cache] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 })

    const body = (await req.json().catch(() => ({}))) as {
      scope?: unknown
      cardId?: unknown
      ids?: unknown
    }

    if (body?.scope === 'all') {
      const r = await db.ttsCache.deleteMany({})
      return NextResponse.json({ deleted: r.count })
    }
    if (body?.scope === 'card' && typeof body.cardId === 'string' && body.cardId) {
      const r = await db.ttsCache.deleteMany({ where: { cardId: body.cardId } })
      return NextResponse.json({ deleted: r.count })
    }
    if (Array.isArray(body?.ids) && body.ids.length > 0) {
      const ids = (body.ids as unknown[]).filter((v): v is string => typeof v === 'string')
      const r = await db.ttsCache.deleteMany({ where: { id: { in: ids } } })
      return NextResponse.json({ deleted: r.count })
    }
    return NextResponse.json(
      { error: '参数不正确（scope=all|card 或 ids）' },
      { status: 400 },
    )
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[DELETE /api/tts-cache] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
