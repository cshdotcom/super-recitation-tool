import { safeFetch } from '@/lib/api'
// tts-engine — 服务端 TTS 合成引擎（v2.10.0+）。
// 从 /api/tts 抽出的共享合成管线，供三处复用：
//   • POST /api/tts          朗读（带 TtsCache 缓存命中）
//   • POST /api/tts/export   导出一块/多块/多本书（ZIP，按区块分区）
//   • POST /api/shares       朗读分享（音频转存 Upload 公开可播）
// 引擎本身不做鉴权与缓存 —— 只负责「文本 → 音频 Buffer」。
import { getZAI } from '@/lib/zai'

export { TTS_CHUNK_DEFAULT as MAX_CHUNK, clampChunkMax } from '@/lib/tts-chunk'
import { splitSpeechText } from '@/lib/tts-chunk'

export type TtsProvider = 'zai' | 'custom' | 'browser'

export interface TtsEngineSettings {
  provider: TtsProvider
  baseURL: string
  apiKey: string
  model: string
}

interface FmtInfo {
  channels: number
  sampleRate: number
  bitsPerSample: number
}

/** Split text into chunks no longer than maxLen, breaking on sentence boundaries. */
/** 兼容旧接口：交给统一分块器（按段落 → 句子 → 逗号逐级切）。 */
export function splitTextIntoChunks(text: string, maxLen = 900): string[] {
  return splitSpeechText(text, maxLen)
}

/** Walk the RIFF chunks of a WAV buffer, returning the fmt info and the PCM data. */
function parseWav(buf: Buffer): { fmt: FmtInfo; pcm: Buffer } {
  let fmt: FmtInfo | null = null
  let pcm = Buffer.alloc(0)
  let i = 12 // skip "RIFF" + size + "WAVE"
  while (i + 8 <= buf.length) {
    const id = buf.slice(i, i + 4).toString('latin1')
    const size = buf.readUInt32LE(i + 4)
    const bodyStart = i + 8
    const bodyEnd = Math.min(bodyStart + size, buf.length)
    if (id === 'fmt ') {
      fmt = {
        channels: buf.readUInt16LE(bodyStart + 2),
        sampleRate: buf.readUInt32LE(bodyStart + 4),
        bitsPerSample: buf.readUInt16LE(bodyStart + 14),
      }
    } else if (id === 'data') {
      pcm = buf.slice(bodyStart, bodyEnd)
    }
    i += 8 + size + (size % 2)
  }
  if (!fmt) fmt = { channels: 1, sampleRate: 24000, bitsPerSample: 16 }
  return { fmt, pcm }
}

/** Build a canonical 44-byte-header WAV from raw PCM. */
function buildWav(pcm: Buffer, fmt: FmtInfo): Buffer {
  const byteRate = (fmt.sampleRate * fmt.channels * fmt.bitsPerSample) / 8
  const blockAlign = (fmt.channels * fmt.bitsPerSample) / 8
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'latin1')
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8, 'latin1')
  header.write('fmt ', 12, 'latin1')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(fmt.channels, 22)
  header.writeUInt32LE(fmt.sampleRate, 24)
  header.writeUInt32LE(byteRate, 28)
  header.writeUInt16LE(blockAlign, 32)
  header.writeUInt16LE(fmt.bitsPerSample, 34)
  header.write('data', 36, 'latin1')
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

/**
 * One OpenAI-compatible /audio/speech call for a single chunk.
 * Accepts either raw audio/* bytes or a JSON envelope with base64 audio
 * (b64 / audio_b64 / data fields).
 */
async function synthesizeCustomChunk(opts: {
  baseURL: string
  apiKey: string
  model: string
  chunk: string
  voice: string
  speed: number
}): Promise<{ buffer: Buffer; contentType: string }> {
  // 允许用户直接填完整端点（如 https://x/v1/audio/speech），不再重复拼接
  const base = opts.baseURL.replace(/\/$/, '')
  const url = /\/audio\/speech$/i.test(base) ? base : `${base}/audio/speech`
  const res = await safeFetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${opts.apiKey}`,
    },
    body: JSON.stringify({
      model: opts.model || 'tts-1',
      input: opts.chunk,
      voice: opts.voice || 'alloy',
      speed: opts.speed,
      response_format: 'mp3',
      stream: false,
    }),
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`第三方 TTS 请求失败 (${res.status}): ${detail.slice(0, 200)}`)
  }
  const contentType = (res.headers.get('content-type') || '').toLowerCase()
  if (contentType.startsWith('audio/')) {
    return {
      buffer: Buffer.from(new Uint8Array(await res.arrayBuffer())),
      contentType,
    }
  }
  // JSON envelope carrying base64 audio.
  let payload: Record<string, unknown> = {}
  try {
    payload = (await res.json()) as Record<string, unknown>
  } catch {
    throw new Error('第三方 TTS 返回格式异常（既非 audio 也非 JSON）')
  }
  const inner =
    payload.data && typeof payload.data === 'object'
      ? (payload.data as Record<string, unknown>)
      : {}
  // 兼容各家 JSON 信封：b64 / audio_b64 / audio / data / data.audio / data.b64
  const b64 = [
    payload.b64,
    payload.audio_b64,
    payload.audio,
    payload.data,
    inner.audio,
    inner.b64,
    inner.audio_b64,
  ].find((v) => typeof v === 'string' && v.length > 0)
  if (typeof b64 === 'string') {
    // dataURI 也支持：data:audio/mp3;base64,xxxx
    const m = /^data:([^;,]+);base64,(.+)$/i.exec(b64)
    const fmt = typeof payload.format === 'string' ? payload.format.toLowerCase() : ''
    const mime = m
      ? m[1].toLowerCase()
      : fmt.includes('wav')
        ? 'audio/wav'
        : fmt.includes('ogg')
          ? 'audio/ogg'
          : 'audio/mpeg'
    const data = m ? m[2] : b64
    return { buffer: Buffer.from(data, 'base64'), contentType: mime }
  }
  throw new Error('第三方 TTS 返回 JSON 中缺少音频数据（b64/audio_b64/audio/data）')
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * 合成一段文本为音频（统一入口）。
 * zai → 44 字节头标准 WAV；custom → 上游 content-type（通常 mp3）。
 * browser 模式抛错（客户端 Web Speech，不经服务端）。
 */
export async function synthesize(opts: {
  text: string
  voice: string
  speed: number
  settings: TtsEngineSettings
  /** 单次请求最大字数（设置项 ttsChunkMax），缺省 900 */
  maxChunk?: number
}): Promise<{ audio: Buffer; mime: string }> {
  const { text, voice, speed, settings, maxChunk } = opts
  const chunks = splitTextIntoChunks(text, maxChunk ?? 900)

  if (settings.provider === 'custom') {
    if (!settings.baseURL || !settings.apiKey) {
      throw new Error('请先在设置中配置第三方 TTS API')
    }
    const v = voice || 'alloy'
    const parts: Buffer[] = []
    const wavPcms: Buffer[] = []
    let wavFmt: FmtInfo | null = null
    let upstreamType = ''
    for (const chunk of chunks) {
      // 单块重试：长文一次要发十几个请求，任何一块瞬时失败都不该让整篇朗读报废，
      // 更不能从头重来（又慢又费额度）。
      let r: Awaited<ReturnType<typeof synthesizeCustomChunk>> | null = null
      let lastErr: unknown = null
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          r = await synthesizeCustomChunk({
            baseURL: settings.baseURL,
            apiKey: settings.apiKey,
            model: settings.model,
            chunk,
            voice: v,
            speed,
          })
          break
        } catch (e) {
          lastErr = e
          const m = e instanceof Error ? e.message : String(e)
          if (!/429|Too many|timeout|ECONN|502|503/i.test(m)) throw e
          await sleep(600 * (attempt + 1))
        }
      }
      if (!r) {
        throw lastErr instanceof Error
          ? new Error(`第 ${parts.length + 1}/${chunks.length} 段合成失败：${lastErr.message.slice(0, 80)}`)
          : new Error(`第 ${parts.length + 1}/${chunks.length} 段合成失败`)
      }
      if (!upstreamType) upstreamType = r.contentType
      // WAV 不能按字节拼接（每块都有自己的 44 字节头），要拆出 PCM 再合成一条
      if (r.contentType.includes('wav')) {
        const parsed = parseWav(r.buffer)
        if (!wavFmt) wavFmt = parsed.fmt
        wavPcms.push(parsed.pcm)
      } else {
        parts.push(r.buffer)
      }
    }
    if (wavPcms.length > 0 && parts.length === 0) {
      const audio = buildWav(
        Buffer.concat(wavPcms),
        wavFmt ?? { channels: 1, sampleRate: 24000, bitsPerSample: 16 },
      )
      return { audio, mime: 'audio/wav' }
    }
    const audio = Buffer.concat(parts)
    return { audio, mime: upstreamType || 'audio/mpeg' }
  }

  if (settings.provider === 'browser') {
    throw new Error('browser_mode')
  }

  // provider === 'zai' — built-in pipeline (audio/wav).
  const zai = await getZAI()
  const pcms: Buffer[] = []
  let fmt: FmtInfo | null = null

  for (const chunk of chunks) {
    let buf: Buffer | null = null
    let lastErr: unknown = null
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await zai.audio.tts.create({
          input: chunk,
          voice: voice || 'tongtong',
          speed,
          response_format: 'wav',
          stream: false,
        })
        buf = Buffer.from(new Uint8Array(await r.arrayBuffer()))
        break
      } catch (e) {
        lastErr = e
        const m = e instanceof Error ? e.message : String(e)
        // Only retry on rate-limit / transient failures.
        if (!/429|Too many|timeout|ECONN|502|503/i.test(m)) throw e
        await sleep(800 * (attempt + 1))
      }
    }
    if (!buf) {
      throw lastErr instanceof Error
        ? new Error(`语音合成繁忙，请稍后再试（${lastErr.message.slice(0, 80)}）`)
        : new Error('语音合成繁忙，请稍后再试')
    }
    const parsed = parseWav(buf)
    if (!fmt) fmt = parsed.fmt
    pcms.push(parsed.pcm)
  }

  const mergedPcm = Buffer.concat(pcms)
  const wav = buildWav(
    mergedPcm,
    fmt ?? { channels: 1, sampleRate: 24000, bitsPerSample: 16 },
  )
  return { audio: wav, mime: 'audio/wav' }
}

/** 缓存键：sha256(provider|voice|speed|text) — 内容相同即命中。 */
export function ttsCacheHash(
  provider: string,
  voice: string,
  speed: number,
  text: string,
  extra?: { model?: string; baseURL?: string; chunkMax?: number },
): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- 仅服务端用到，避免把 node:crypto 打进客户端包
  const { createHash } = require('node:crypto') as typeof import('node:crypto')
  // v2：缓存键必须把「音色 + 模型 + 端点 + 分片上限」全部算进去。
  // 只按 provider|voice|speed|text 会在换模型 / 换端点 / 调分片长度后命中旧音频，
  // 出现「点了别的音色却放上一条声音」这类串音（v2.16.0 修复）。
  const model = (extra?.model || '').trim()
  const endpoint = (extra?.baseURL || '').trim().replace(/\/+$/, '').toLowerCase()
  const chunkMax = extra?.chunkMax ?? 0
  return createHash('sha256')
    .update(`v2|${provider}|${voice}|${speed.toFixed(2)}|${model}|${endpoint}|${chunkMax}|${text}`)
    .digest('hex')
}

/**
 * 合并多段音频为一条：
 *   • 全 WAV → 各自拆 PCM（丢弃 44 字节头）后合成一条标准 WAV；
 *   • 其他（mp3/ogg）→ 顺序拼接帧，主流播放器可直接连续播放。
 * 任一段为空则跳过；全部为空返回 null。
 */
export function mergeAudios(
  parts: { audio: Buffer; mime: string }[],
): { audio: Buffer; mime: string } | null {
  const list = parts.filter((x) => x.audio.length > 0)
  if (list.length === 0) return null
  const allWav = list.every((x) => x.mime.includes('wav'))
  if (allWav) {
    const pcms: Buffer[] = []
    let fmt: FmtInfo | null = null
    for (const p of list) {
      const parsed = parseWav(p.audio)
      if (!fmt) fmt = parsed.fmt
      pcms.push(parsed.pcm)
    }
    return {
      audio: buildWav(pcms.length === 1 ? pcms[0] : Buffer.concat(pcms), fmt ?? {
        channels: 1,
        sampleRate: 24000,
        bitsPerSample: 16,
      }),
      mime: 'audio/wav',
    }
  }
  return { audio: Buffer.concat(list.map((x) => x.audio)), mime: list[0].mime }
}
