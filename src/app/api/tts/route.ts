// Text-to-speech — provider-aware + server-side TtsCache (v2.10.0+).
// POST /api/tts   { text, voice?, speed?, provider?, cardId?, cardTitle? }
//
// Providers (request `provider` overrides the settings ttsProvider):
//   zai     -> z-ai SDK (default). Splits the text into <=900-char chunks on
//              sentence boundaries, synthesises each chunk as WAV, extracts
//              the PCM payload from each WAV, and concatenates the PCM into
//              a single valid 44-byte-header WAV file. -> audio/wav
//   custom  -> any OpenAI-compatible POST {baseURL}/audio/speech endpoint
//              (frames concatenate). -> upstream content-type or audio/mpeg
//   browser -> Web Speech API on the client; the server only answers 400
//              browser_mode (graceful fallback).
//
// 【服务端朗读缓存】相同书内同一块内容（provider+voice+speed+text 相同）再次
// 朗读时直接复用缓存音频，不再重新调用 API —— 省 token。响应头
// X-Tts-Cache: hit|miss 标记命中情况（设置页的缓存统计用它/数据库统计）。
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSessionUser } from '@/lib/auth'
import { synthesize, ttsCacheHash, type TtsProvider } from '@/lib/tts-engine'

const SETTINGS_ID = 'singleton'
/** 单条缓存体积上限（解 base64 后字节数）— 超大块不入库，防数据库膨胀。 */
const MAX_CACHE_BYTES = 6 * 1024 * 1024

type TtsProviderRaw = 'zai' | 'custom' | 'browser'

function asProvider(v: unknown): TtsProviderRaw | null {
  return v === 'zai' || v === 'custom' || v === 'browser' ? v : null
}

function readString(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/** Read the persisted TTS provider config (same defensive read as before). */
async function getTtsSettings(): Promise<{
  provider: TtsProvider
  baseURL: string
  apiKey: string
  model: string
  /** 单次合成最大字数（设置里可调，缺省 900） */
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

function audioResponse(audio: Buffer, mime: string, cache: 'hit' | 'miss'): NextResponse {
  const res = new NextResponse(new Uint8Array(audio), {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Cache-Control': 'no-cache',
      'Content-Length': String(audio.length),
      'X-Tts-Cache': cache,
    },
  })
  return res
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) {
      return NextResponse.json({ error: '未登录' }, { status: 401 })
    }

    const body = await req.json().catch(() => ({}))
    const text: string = typeof body?.text === 'string' ? body.text : ''
    if (!text.trim()) {
      return NextResponse.json({ error: '文本不能为空' }, { status: 400 })
    }
    const rawVoice: string =
      typeof body?.voice === 'string' && body.voice.trim() ? body.voice.trim() : ''
    let speed: number =
      typeof body?.speed === 'number' && Number.isFinite(body.speed) ? body.speed : 1.0
    if (speed < 0.5) speed = 0.5
    if (speed > 2.0) speed = 2.0
    const cardId: string =
      typeof body?.cardId === 'string' ? body.cardId.slice(0, 64) : ''
    const cardTitle: string =
      typeof body?.cardTitle === 'string' ? body.cardTitle.slice(0, 120) : ''

    // Provider: request override > settings ttsProvider > 'zai'.
    const settings = await getTtsSettings()
    const provider: TtsProviderRaw = asProvider(body?.provider) ?? settings.provider

    if (provider === 'browser') {
      return NextResponse.json(
        {
          error: 'browser_mode',
          message: '浏览器模式由前端 Web Speech API 合成，无需服务端',
        },
        { status: 400 },
      )
    }

    // ---- 缓存命中：provider|voice|speed|模型|端点|分片上限|text 全一致才复用 ----
    const voice = provider === 'custom' ? rawVoice || 'alloy' : rawVoice || 'tongtong'
    const hash = ttsCacheHash(provider, voice, speed, text, {
      model: settings.model,
      baseURL: settings.baseURL,
      chunkMax: settings.chunkMax,
    })
    try {
      const cached = await db.ttsCache.findUnique({ where: { textHash: hash } })
      if (cached && cached.data && cached.bytes > 0) {
        // 后台更新命中计数（不阻塞响应；失败不影响播放）
        void db.ttsCache
          .update({
            where: { id: cached.id },
            data: { hits: { increment: 1 }, lastUsedAt: new Date() },
          })
          .catch(() => {})
        const audio = Buffer.from(cached.data, 'base64')
        // 缓存里的书名信息为空时补齐归属（首次由别处/无卡片上下文生成）
        if (cardId && !cached.cardId) {
          void db.ttsCache
            .update({ where: { id: cached.id }, data: { cardId, cardTitle } })
            .catch(() => {})
        }
        return audioResponse(audio, cached.mime || 'audio/wav', 'hit')
      }
    } catch {
      // 缓存表异常（极小概率）→ 跳过缓存直接合成，绝不影响朗读本身
    }

    // ---- 合成（zai / custom 管线见 lib/tts-engine）----
    const { audio, mime } = await synthesize({
      text,
      voice,
      speed,
      settings: {
        provider,
        baseURL: settings.baseURL,
        apiKey: settings.apiKey,
        model: settings.model,
      },
      maxChunk: settings.chunkMax,
    })

    // ---- 写入缓存（失败只记录日志，不影响返回音频）----
    try {
      if (audio.length > 0 && audio.length <= MAX_CACHE_BYTES) {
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
          update: {
            // 理论上不会走到（命中在上方返回）；防御并发写
            data: audio.toString('base64'),
            bytes: audio.length,
            mime,
            ...(cardId ? { cardId, cardTitle } : {}),
          },
        })
      }
    } catch (err: unknown) {
      console.warn('[POST /api/tts] 缓存写入失败（不影响朗读）:', err)
    }

    return audioResponse(audio, mime, 'miss')
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[POST /api/tts] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
