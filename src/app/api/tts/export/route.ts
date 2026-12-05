// TTS 导出（v2.10.0+）— 把朗读内容下载为音频文件。
// POST /api/tts/export  session 鉴权，body:
//   { books: [{ cardId, cardTitle, blocks: [{ index?, text }] }],
//     voice?, speed?, provider?, fromCache?: boolean }
//
//   • 一块 → 直接返回该音频文件（Content-Disposition 附件下载）
//   • 多块 / 多本书 → ZIP（jszip），默认按区块分区：
//       <书名>/<序号>-<前缀文本>.<wav|mp3> + manifest.json（含每块原文）
//   • fromCache: true 时只导出已在 TtsCache 里的块（缺的跳过并在 manifest 标记
//     skipped）——「导出缓存」场景，不再花 token 重新合成。
// 复用 lib/tts-engine 合成管线 + TtsCache 缓存（相同内容命中不再调 API）。
import { NextRequest, NextResponse } from 'next/server'
import JSZip from 'jszip'
import { db } from '@/lib/db'
import { getSessionUser } from '@/lib/auth'
import { mergeAudios, synthesize, ttsCacheHash, type TtsProvider } from '@/lib/tts-engine'

export const runtime = 'nodejs'
export const maxDuration = 300

const SETTINGS_ID = 'singleton'

function asProvider(v: unknown): TtsProvider | null {
  return v === 'zai' || v === 'custom' || v === 'browser' ? v : null
}

function readString(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

async function getTtsSettings(): Promise<{
  provider: TtsProvider
  baseURL: string
  apiKey: string
  model: string
  chunkMax: number
}> {
  try {
    const row = (await db.settings.findUnique({
      where: { id: SETTINGS_ID },
    })) as unknown as Record<string, unknown> | null
    return {
      provider: asProvider(row?.ttsProvider) ?? 'zai',
      baseURL: readString(row?.ttsBaseURL),
      apiKey: readString(row?.ttsApiKey),
      model: readString(row?.ttsModel),
      chunkMax: Number(row?.ttsChunkMax) || 900,
    }
  } catch {
    return { provider: 'zai', baseURL: '', apiKey: '', model: '', chunkMax: 900 }
  }
}

/** 文件名安全化（去非法字符，限长）。 */
function safeName(t: string, fallback = '朗读'): string {
  const s = (t || fallback).replace(/[\\/:*?"<>|\n\r\t]/g, '_').trim()
  return (s.slice(0, 40) || fallback).replace(/^_+|_+$/g, '') || fallback
}

interface ReqBlock {
  index: number
  text: string
}

/** 生成/取缓存：返回音频 Buffer + mime + cache 状态。 */
async function synthWithCache(opts: {
  text: string
  voice: string
  speed: number
  provider: TtsProvider
  settings: { baseURL: string; apiKey: string; model: string; chunkMax?: number }
  cardId: string
  cardTitle: string
  fromCache: boolean
}): Promise<{ audio: Buffer; mime: string; cached: boolean } | null> {
  const { text, voice, speed, provider, settings, cardId, cardTitle, fromCache } = opts
  const hash = ttsCacheHash(provider, voice, speed, text, {
    model: settings.model,
    baseURL: settings.baseURL,
    chunkMax: settings.chunkMax,
  })
  const cached = await db.ttsCache.findUnique({ where: { textHash: hash } }).catch(() => null)
  if (cached && cached.data && cached.bytes > 0) {
    void db.ttsCache
      .update({ where: { id: cached.id }, data: { hits: { increment: 1 }, lastUsedAt: new Date() } })
      .catch(() => {})
    if (cardId && !cached.cardId) {
      void db.ttsCache.update({ where: { id: cached.id }, data: { cardId, cardTitle } }).catch(() => {})
    }
    return { audio: Buffer.from(cached.data, 'base64'), mime: cached.mime, cached: true }
  }
  if (fromCache) {
    // 只导缓存模式：先按完整口径找；兜底也必须限定同一音色/引擎/语速，
    // 否则会把别的音色的缓存当成当前音色导出（串音）
    const alt = await db.ttsCache
      .findFirst({ where: { text, provider, voice, speed } })
      .catch(() => null)
    if (alt && alt.data) {
      return { audio: Buffer.from(alt.data, 'base64'), mime: alt.mime, cached: true }
    }
    return null // 缓存里确实没有这块 → 跳过
  }
  const { audio, mime } = await synthesize({
    text,
    voice,
    speed,
    settings: { provider, baseURL: settings.baseURL, apiKey: settings.apiKey, model: settings.model },
    maxChunk: settings.chunkMax,
  })
  try {
    if (audio.length > 0 && audio.length <= 6 * 1024 * 1024) {
      await db.ttsCache.upsert({
        where: { textHash: hash },
        create: {
          cardId,
          cardTitle,
          text,
          textHash: hash,
          provider,
          voice,
          speed,
          mime,
          data: audio.toString('base64'),
          bytes: audio.length,
        },
        update: { data: audio.toString('base64'), bytes: audio.length, mime },
      })
    }
  } catch {
    /* 缓存写失败不影响导出 */
  }
  return { audio, mime, cached: false }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 })

    const body = (await req.json().catch(() => ({}))) as {
      books?: unknown
      voice?: unknown
      speed?: unknown
      provider?: unknown
      fromCache?: unknown
      /** true = 多块合并成一条音频（一个文件）而不是 ZIP 分块 */
      merge?: unknown
    }

    // 解析 books：[{ cardId, cardTitle, blocks: [{ index, text }] }]
    const rawBooks = Array.isArray(body?.books) ? body.books : []
    const books: {
      cardId: string
      cardTitle: string
      blocks: ReqBlock[]
    }[] = []
    for (const b of rawBooks) {
      if (!b || typeof b !== 'object') continue
      const rb = b as Record<string, unknown>
      const blocksRaw = Array.isArray(rb.blocks) ? rb.blocks : []
      const blocks: ReqBlock[] = []
      for (const k of blocksRaw) {
        if (!k || typeof k !== 'object') continue
        const rk = k as Record<string, unknown>
        const text = typeof rk.text === 'string' ? rk.text : ''
        if (!text.trim()) continue
        blocks.push({
          index: typeof rk.index === 'number' && Number.isFinite(rk.index) ? rk.index : blocks.length,
          text,
        })
      }
      if (blocks.length === 0) continue
      books.push({
        cardId: typeof rb.cardId === 'string' ? rb.cardId : '',
        cardTitle: typeof rb.cardTitle === 'string' ? rb.cardTitle : '',
        blocks,
      })
    }
    if (books.length === 0) {
      return NextResponse.json({ error: '没有可导出的内容' }, { status: 400 })
    }

    const totalBlocks = books.reduce((s, b) => s + b.blocks.length, 0)
    const settings = await getTtsSettings()
    const provider: TtsProvider = asProvider(body?.provider) ?? settings.provider
    if (provider === 'browser') {
      return NextResponse.json(
        { error: '浏览器语音无法导出音频文件，请切换 z-ai 或第三方引擎' },
        { status: 400 },
      )
    }
    let speed: number =
      typeof body?.speed === 'number' && Number.isFinite(body.speed) ? body.speed : 1.0
    if (speed < 0.5) speed = 0.5
    if (speed > 2.0) speed = 2.0
    const voice: string =
      typeof body?.voice === 'string' && body.voice.trim()
        ? body.voice.trim()
        : provider === 'custom'
          ? 'alloy'
          : 'tongtong'
    const fromCache = body?.fromCache === true
    const merge = body?.merge === true

    // ---- 逐块合成（命中缓存直接复用）----
    const files: { path: string; audio: Buffer; mime: string }[] = []
    const manifest: {
      exportedAt: string
      engine: string
      voice: string
      speed: number
      books: { title: string; cardId: string; blocks: { file: string; text: string; cached: boolean }[] }[]
    } = {
      exportedAt: new Date().toISOString(),
      engine: provider,
      voice,
      speed,
      books: [],
    }

    for (const book of books) {
      const bookDir = books.length > 1 || books[0].cardTitle ? safeName(book.cardTitle, '未命名') : ''
      const mBook = { title: book.cardTitle, cardId: book.cardId, blocks: [] as { file: string; text: string; cached: boolean }[] }
      for (const block of book.blocks) {
        const r = await synthWithCache({
          text: block.text,
          voice,
          speed,
          provider,
          settings,
          cardId: book.cardId,
          cardTitle: book.cardTitle,
          fromCache,
        })
        if (!r) {
          mBook.blocks.push({ file: '', text: block.text, cached: false })
          continue
        }
        const ext = r.mime.includes('mpeg') || r.mime.includes('mp3') ? 'mp3' : 'wav'
        const prefix = safeName(block.text.slice(0, 18), '块')
        const idxLabel = String(block.index + 1).padStart(2, '0')
        const fname = `${idxLabel}-${prefix}.${ext}`
        const path = bookDir ? `${bookDir}/${fname}` : fname
        files.push({ path, audio: r.audio, mime: r.mime })
        mBook.blocks.push({ file: path, text: block.text, cached: r.cached })
      }
      manifest.books.push(mBook)
    }

    if (files.length === 0) {
      return NextResponse.json(
        { error: fromCache ? '所选内容暂无缓存音频（请先朗读一遍再导出缓存）' : '合成失败' },
        { status: 404 },
      )
    }

    // ---- 合并模式：所有块压成一条音频（一个文件，方便整段播放/转存）----
    if (merge) {
      const merged = mergeAudios(files.map((f) => ({ audio: f.audio, mime: f.mime })))
      if (!merged) {
        return NextResponse.json({ error: '合成失败，没有可合并的音频' }, { status: 404 })
      }
      const ext = merged.mime.includes('wav') ? 'wav' : 'mp3'
      const name = safeName(
        books.map((b) => b.cardTitle).filter(Boolean).join('-') || '朗读',
        '朗读',
      )
      return new NextResponse(new Uint8Array(merged.audio), {
        status: 200,
        headers: {
          'Content-Type': merged.mime,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${name}.${ext}`)}`,
          'Content-Length': String(merged.audio.length),
        },
      })
    }

    // ---- 单文件：直接附件下载；多文件：ZIP（按区块分区）----
    if (files.length === 1 && totalBlocks === 1) {
      const f = files[0]
      return new NextResponse(new Uint8Array(f.audio), {
        status: 200,
        headers: {
          'Content-Type': f.mime,
          'Content-Disposition': `attachment; filename="tts-export.${f.mime.includes('mpeg') ? 'mp3' : 'wav'}"`,
          'Content-Length': String(f.audio.length),
        },
      })
    }

    const zip = new JSZip()
    for (const f of files) zip.file(f.path, f.audio)
    zip.file('manifest.json', JSON.stringify(manifest, null, 2))
    const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    return new NextResponse(new Uint8Array(out), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="tts-export-${Date.now()}.zip"`,
        'Content-Length': String(out.length),
      },
    })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[POST /api/tts/export] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
