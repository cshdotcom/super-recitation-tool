// AI 排版历史回退（v2.10.0+）。
// POST /api/format-history/:id/revert -> 把卡片内容回退到该条历史记录的 before
//   • blockIndex >= 0：只回退该块的 back
//   • blockIndex == -1（全文）：before 为当时的「全块合并文本」，按双换行重新
//     分块并保留前 N 块的 front 映射（与全文排版的分块逻辑对称）
// 回退后同步重算 card.content，并落一条 source='revert' 的新历史（时间轴可追溯
// 回退动作本身）。返回更新后的 card。
// session 鉴权。
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSessionUser } from '@/lib/auth'

export const runtime = 'nodejs'

interface MaterialBlockLike {
  front?: string
  back?: string
  hidden?: boolean
}

function parseBlocks(json: string): MaterialBlockLike[] {
  try {
    const parsed = JSON.parse(json || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((b) => {
        const rb = (b ?? {}) as Record<string, unknown>
        return {
          front: typeof rb.front === 'string' ? rb.front : '',
          back: typeof rb.back === 'string' ? rb.back : '',
          hidden: rb.hidden === true,
        }
      })
      .filter((b) => (b.front || '').trim() || (b.back || '').trim())
  } catch {
    return []
  }
}

/** 与 page.tsx 的 blocksToContent 同口径：front/back 拼接、块间空行。 */
function blocksToContent(blocks: MaterialBlockLike[]): string {
  return blocks
    .map((b) => [b.front, b.back].filter((x) => x && x.trim()).join('\n'))
    .filter((x) => x.trim())
    .join('\n\n')
}

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await getSessionUser()
    if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 })

    const { id } = await params
    const h = await db.formatHistory.findUnique({ where: { id } })
    if (!h) return NextResponse.json({ error: '历史记录不存在' }, { status: 404 })
    if (!h.cardId) {
      return NextResponse.json({ error: '该历史记录未关联卡片，无法回退' }, { status: 400 })
    }

    const card = await db.card.findUnique({ where: { id: h.cardId } })
    if (!card) return NextResponse.json({ error: '卡片已不存在' }, { status: 404 })

    const current = parseBlocks(card.blocks)
    const before = h.before

    let next: MaterialBlockLike[]
    if (h.blockIndex >= 0) {
      // 单块回退：只替换该块的 back
      next = current.map((b, i) =>
        i === h.blockIndex ? { ...b, back: before } : b,
      )
      if (next.length === 0) {
        next = [{ front: '', back: before, hidden: false }]
      }
    } else {
      // 全文回退：before 是当时的全块合并文本 → 按双换行重新分块，
      // 保留当前前 N 块的 front 映射（与「全文排版」的重新分块逻辑对称）
      const parts = before
        .split(/\n{2,}/)
        .map((s) => s.trim())
        .filter(Boolean)
      if (parts.length === 0) {
        return NextResponse.json({ error: '历史记录内容为空，无法回退' }, { status: 400 })
      }
      next = parts.map((p) => ({ front: '', back: p, hidden: false }))
      for (let i = 0; i < current.length && i < next.length; i++) {
        if (current[i].front) next[i].front = current[i].front
      }
    }

    const content = blocksToContent(next).trim() || card.content
    const updated = await db.card.update({
      where: { id: card.id },
      data: { blocks: JSON.stringify(next), content },
    })

    // 回退本身也进时间轴（可追溯「谁在何时回退到什么」）
    await db.formatHistory.create({
      data: {
        cardId: card.id,
        cardTitle: card.title,
        blockIndex: h.blockIndex,
        before: h.after, // 回退的「改前」= 被回退那条的 after
        after: before, // 回退的「改后」= 被回退那条的 before
        source: 'revert',
        prompt: `回退到 ${h.createdAt.toISOString()} 的记录`,
        changes: '[]',
      },
    })

    return NextResponse.json({
      card: {
        id: updated.id,
        title: updated.title,
        content: updated.content,
        blocks: JSON.parse(updated.blocks || '[]'),
      },
    })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[POST /api/format-history/:id/revert] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
