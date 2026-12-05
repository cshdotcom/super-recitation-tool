// Auto title generation.
// POST /api/title   { content: string }            -> { title: string }
// POST /api/title   { chunks: string[] }           -> { titles: string[] }（按区块各生成一个）
import { NextRequest, NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth'
import { chatComplete } from '@/lib/ai'
import { getAIConfig } from '@/lib/settings'
import { fallbackChunkTitle, parseChunkTitles } from '@/lib/chunk-titles'
import { describeAiError } from '@/lib/ai-error'

/** 一次最多处理多少块（防止超长课文把上下文打满）。 */
const MAX_CHUNKS = 40
/** 每块送进模型的最大字数。 */
const CHUNK_SAMPLE = 600

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 })

    const body = await req.json().catch(() => ({}))
    const rawChunks = Array.isArray(body?.chunks) ? body.chunks : null
    if (rawChunks) {
      const chunks = rawChunks
        .filter((c: unknown): c is string => typeof c === 'string' && c.trim().length > 0)
        .slice(0, MAX_CHUNKS)
      if (chunks.length === 0) {
        return NextResponse.json({ error: '区块内容不能为空' }, { status: 400 })
      }
      const messages = [
        {
          role: 'system' as const,
          content: `你会收到 ${chunks.length} 个正文区块，请为每一块写一个简短的中文小标题（4-12 字），概括该块内容，用作背诵时的「核心标题」提示。严格按顺序输出 ${chunks.length} 行，每行只写标题本身，不要序号、不要引号、不要解释。`,
        },
        {
          role: 'user' as const,
          content: chunks
            .map((c, i) => `【第${i + 1}块】${c.slice(0, CHUNK_SAMPLE)}`)
            .join('\n\n'),
        },
      ]
      const config = await getAIConfig()
      const raw = await chatComplete(messages, config)
      const titles = parseChunkTitles(raw || '', chunks.length).map((t, i) =>
        t || fallbackChunkTitle(chunks[i]),
      )
      return NextResponse.json({ titles })
    }

    const content: string = typeof body?.content === 'string' ? body.content : ''
    if (!content.trim()) {
      return NextResponse.json({ error: '内容不能为空' }, { status: 400 })
    }

    const messages = [
      {
        role: 'system' as const,
        content:
          '请为下面这段文字生成一个简短的中文标题，不超过12个字，概括核心内容。只返回标题文字本身，不要引号、不要解释、不要标点结尾。',
      },
      { role: 'user' as const, content: content.slice(0, 800) },
    ]

    const config = await getAIConfig()
    const raw = await chatComplete(messages, config)
    const cleaned = (raw || '')
      .trim()
      .replace(/^["“『「『]+|["”』」』]+$/g, '')
      .replace(/[\r\n]+/g, ' ')
      .trim()
    return NextResponse.json({ title: cleaned.slice(0, 30) })
  } catch (err: unknown) {
    console.error('[POST /api/title] failed:', err)
    // 未配置 AI / 超时 / 限流：给出可执行的中文提示，不再把底层配置路径抛到界面
    const failure = describeAiError(err)
    return NextResponse.json(
      { error: failure.message, needsConfig: failure.needsConfig },
      { status: failure.status },
    )
  }
}
