import { safeFetch } from '@/lib/api'
// AI 模型 / 音色识别（v2.10.0+）— 设置页「识别模型列表 / 识别音色」按钮后端。
// POST /api/ai/models
//   { action: 'list', kind: 'chat'|'tts'|'asr', provider, baseURL?, apiKey?, model? }
//     -> { models: string[], voices: string[], source }
//       provider='zai'   → 内置 z-ai 引擎的固定模型/音色清单
//       provider='custom'→ 请求 {baseURL}/models（OpenAI 兼容）按 kind 过滤：
//         chat: 排除 tts/audio/embedding/rerank 类
//         tts : 名称含 tts|voice|speech|audio|cosyvoice 的
//         asr : 名称含 whisper|asr|transcri 的
//       voices（tts）：先探测 /audio/voices 与 /audio/speech/voices 两个常见
//       音色列表端点，失败则回退 OpenAI 标准音色清单（alloy/echo/fable/…）。
//   { action: 'test', kind: 'chat'|'tts', provider, baseURL?, apiKey?, model?, voice? }
//     -> { ok: true, detail } 实际最小调用测试（chat 回一句；tts 合成「你好」），
//        验证配置真实可用。
// session 鉴权。超时 15s；上游失败返回 502 + 错误详情便于定位配置问题。
import { NextRequest, NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/auth'
import { getZAI } from '@/lib/zai'
import { TTS_VOICES } from '@/lib/types'
import { synthesize } from '@/lib/tts-engine'
import EDGE_VOICES_JSON from '@/data/edge-voices.json'
import { apiFailure } from '@/lib/api-error'

export const runtime = 'nodejs'
export const maxDuration = 60

const FETCH_TIMEOUT = 15_000

const OPENAI_STANDARD_VOICES = [
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'fable',
  'nova',
  'onyx',
  'sage',
  'shimmer',
  'verse',
]

/** Edge 315 个真实音色：LiteLLM 不代理 /audio/voices 时用它兜底，保证下拉完整。 */
const EDGE_VOICES = (EDGE_VOICES_JSON as Array<{ ShortName: string }>).map((v) => v.ShortName)

const ZAI_CHAT_MODELS = ['glm-4.6（内置默认）', 'glm-4.6v（视觉）']
const ZAI_ASR_MODELS = ['内置语音识别（自动）']

const SILICONFLOW_DEFAULT_MODEL = 'FunAudioLLM/SenseVoiceSmall'

/** 生成 1 秒 440Hz 单声道 16k WAV（真实 ASR 连通性测试用，不依赖外部素材）。 */
function makeBeepWav(): Buffer {
  const sampleRate = 16000
  const samples = sampleRate
  const dataSize = samples * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < samples; i += 1) {
    const v = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 8000)
    buf.writeInt16LE(v, 44 + i * 2)
  }
  return buf
}

/** Base URL → 完整 /audio/transcriptions 端点（也允许直接填完整端点）。 */
function asrEndpoint(baseURL: string): string {
  const raw = baseURL.replace(/\/$/, '')
  return /\/audio\/transcriptions$/i.test(raw) ? raw : `${raw}/audio/transcriptions`
}

function readString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

async function fetchJson(
  url: string,
  apiKey: string,
): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT)
    const res = await safeFetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: ctrl.signal,
    })
    clearTimeout(timer)
    const text = await res.text().catch(() => '')
    if (!res.ok) {
      return { ok: false, status: res.status, data: null, error: text.slice(0, 300) }
    }
    try {
      return { ok: true, status: res.status, data: JSON.parse(text) }
    } catch {
      return { ok: false, status: res.status, data: null, error: '返回非 JSON' }
    }
  } catch (err: unknown) {
    // 网络层异常不外泄原始信息（可能含内部主机名/端口），只保留可读结论
    console.error('[ai/models] fetch failed:', err)
    return { ok: false, status: 0, data: null, error: '无法连接模型服务，请检查地址与网络' }
  }
}

/** 从 /models 的各种返回形态里提取模型 id 列表。 */
function extractModelIds(data: unknown): string[] {
  const out: string[] = []
  const push = (v: unknown) => {
    if (typeof v === 'string' && v.trim()) out.push(v.trim())
  }
  if (Array.isArray(data)) {
    for (const m of data) {
      if (typeof m === 'string') push(m)
      else if (m && typeof m === 'object') {
        const rm = m as Record<string, unknown>
        push(rm.id ?? rm.model ?? rm.name)
      }
    }
  } else if (data && typeof data === 'object') {
    const rd = data as Record<string, unknown>
    if (Array.isArray(rd.data)) {
      for (const m of rd.data) {
        if (m && typeof m === 'object') {
          const rm = m as Record<string, unknown>
          push(rm.id ?? rm.model ?? rm.name)
        } else if (typeof m === 'string') push(m)
      }
    } else if (Array.isArray(rd.models)) {
      for (const m of rd.models) push(typeof m === 'string' ? m : (m as Record<string, unknown>)?.id)
    }
  }
  return [...new Set(out)].sort((a, b) => a.localeCompare(b))
}

function filterByKind(models: string[], kind: string): string[] {
  if (kind === 'tts') {
    const hits = models.filter((m) => /tts|voice|speech|audio|cosyvoice|audiogen/i.test(m))
    return hits.length > 0 ? hits : models
  }
  if (kind === 'asr') {
    const hits = models.filter((m) =>
      /whisper|asr|transcri|voice.?recognition|audio.?to.?text|sensevoice|paraformer|funasr|speech.?to.?text/i.test(
        m,
      ),
    )
    return hits.length > 0 ? hits : models
  }
  // chat: 排除明显非对话类
  return models.filter(
    (m) => !/embedding|rerank|whisper|tts|moderation|dall-?e|realtime|bge-|clip/i.test(m),
  )
}

/** 探测自定义端点的音色列表（多端点尝试，失败回退 Edge / 标准清单）。 */
async function probeVoices(
  baseURL: string,
  apiKey: string,
  edgeAvailable = false,
): Promise<{ voices: string[]; source: string }> {
  const endpoints = ['/audio/voices', '/audio/speech/voices', '/voices']
  for (const ep of endpoints) {
    const r = await fetchJson(`${baseURL.replace(/\/$/, '')}${ep}`, apiKey)
    if (!r.ok) continue
    let ids = extractModelIds(r.data)
    if (ids.length === 0) {
      // 形态: { voices: ["alloy",...] } 或 ["alloy",...]
      const rd = (r.data && typeof r.data === 'object' ? r.data : {}) as Record<string, unknown>
      if (Array.isArray(rd.voices)) ids = extractModelIds(rd.voices)
    }
    if (ids.length > 0) {
      // Edge 315 个真实音色 + Magpie 139 个，不能截断到 200，否则后 100+ 音色选不到
      return { voices: ids.slice(0, 500), source: `${ep} 端点` }
    }
  }
  return edgeAvailable
    ? { voices: EDGE_VOICES, source: '内置 Edge 315 音色（端点未提供 /audio/voices）' }
    : { voices: OPENAI_STANDARD_VOICES, source: 'OpenAI 标准音色（端点未提供音色列表）' }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) return NextResponse.json({ error: '未登录' }, { status: 401 })

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const action = body?.action === 'test' ? 'test' : 'list'
    const kind =
      body?.kind === 'tts' || body?.kind === 'asr' || body?.kind === 'chat' ? body.kind : 'chat'
    const provider = body?.provider === 'custom' ? 'custom' : 'zai'
    const baseURL = readString(body?.baseURL)
    const apiKey = readString(body?.apiKey)
    const model = readString(body?.model)
    const voice = readString(body?.voice)

    // ---------- 内置 z-ai：固定清单 ----------
    if (provider === 'zai') {
      if (action === 'test') {
        if (kind === 'tts') {
          const { audio } = await synthesize({
            text: '你好',
            voice: voice || 'tongtong',
            speed: 1,
            settings: { provider: 'zai', baseURL: '', apiKey: '', model: '' },
          })
          return NextResponse.json({
            ok: true,
            detail: `合成成功（${audio.length} 字节 WAV，音色 ${voice || 'tongtong'}）`,
          })
        }
        // chat / asr → z-ai 端到端连通性测试（真实调用一次）
        const zai = await getZAI()
        const r = await zai.chat.completions.create({
          messages: [{ role: 'user', content: '请只回复两个字：成功' }],
        })
        const c = r?.choices?.[0]?.message?.content || ''
        return NextResponse.json({
          ok: true,
          detail: `对话连通正常${c ? `（模型回复「${c.slice(0, 20)}」）` : ''}`,
        })
      }
      return NextResponse.json({
        models:
          kind === 'tts'
            ? TTS_VOICES.map((v) => v.value)
            : kind === 'asr'
              ? ZAI_ASR_MODELS
              : ZAI_CHAT_MODELS,
        voices: TTS_VOICES.map((v) => v.value),
        source: 'z-ai 内置引擎（固定清单）',
      })
    }

    // ---------- 第三方 OpenAI 兼容 ----------
    if (!baseURL || !apiKey) {
      return NextResponse.json(
        { error: '请先填写第三方 API 的 Base URL 与 API Key' },
        { status: 400 },
      )
    }

    if (action === 'test') {
      if (kind === 'tts') {
        const { audio, mime } = await synthesize({
          text: '你好',
          voice: voice || 'alloy',
          speed: 1,
          settings: { provider: 'custom', baseURL, apiKey, model },
        })
        return NextResponse.json({
          ok: true,
          detail: `合成成功（${audio.length} 字节 ${mime}，音色 ${voice || 'alloy'}）`,
        })
      }
      if (kind === 'asr') {
        // 真实转写测试：上传内置 1 秒音频，验证端点 / Key / 模型三者都可用。
        const endpoint = asrEndpoint(baseURL)
        const host = (() => {
          try {
            return new URL(endpoint).hostname
          } catch {
            return ''
          }
        })()
        const isSiliconFlow = /(^|\.)siliconflow\.(cn|com)$/i.test(host)
        const asrModel =
          isSiliconFlow && (!model || /^whisper-1$/i.test(model))
            ? SILICONFLOW_DEFAULT_MODEL
            : model || 'whisper-1'
        const form = new FormData()
        const wav = makeBeepWav()
        form.append(
          'file',
          new Blob([wav as unknown as BlobPart], { type: 'audio/wav' }),
          'asr-test.wav',
        )
        form.append('model', asrModel)
        form.append('response_format', 'json')
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT)
        try {
          const res = await safeFetch(endpoint, {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}` },
            body: form,
            signal: ctrl.signal,
          })
          clearTimeout(timer)
          const raw = await res.text().catch(() => '')
          if (!res.ok) {
            let msg = raw.slice(0, 200)
            try {
              const j = JSON.parse(raw) as { message?: string; code?: unknown }
              if (j.message) {
                msg = `${j.message}${j.code ? `（code ${String(j.code)}）` : ''}`
              }
            } catch {
              /* 原文 */
            }
            return NextResponse.json(
              { error: `识别调用失败 (${res.status}): ${msg}` },
              { status: 502 },
            )
          }
          let text = ''
          try {
            const j = JSON.parse(raw) as { text?: string }
            text = typeof j.text === 'string' ? j.text : ''
          } catch {
            text = raw.trim()
          }
          return NextResponse.json({
            ok: true,
            detail: `识别连通正常，模型 ${asrModel}${text ? `（返回「${text.slice(0, 20)}」）` : '（返回空文本，属正常）'}`,
          })
        } catch (err: unknown) {
          clearTimeout(timer)
          const msg = err instanceof Error ? err.message : String(err)
          return NextResponse.json({ error: `识别调用失败: ${msg}` }, { status: 502 })
        }
      }
      // chat：真实最小对话调用
      const url = `${baseURL.replace(/\/$/, '')}/chat/completions`
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT)
      try {
        const res = await safeFetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: model || 'gpt-4o-mini',
            messages: [{ role: 'user', content: '请只回复两个字：成功' }],
            max_tokens: 16,
          }),
          signal: ctrl.signal,
        })
        clearTimeout(timer)
        if (!res.ok) {
          const detail = await res.text().catch(() => '')
          return NextResponse.json(
            { error: `对话调用失败 (${res.status}): ${detail.slice(0, 200)}` },
            { status: 502 },
          )
        }
        const data = (await res.json()) as { choices?: { message?: { content?: string } }[] }
        const c = data?.choices?.[0]?.message?.content || ''
        return NextResponse.json({
          ok: true,
          detail: `对话连通正常${c ? `（模型回复「${c.slice(0, 20)}」）` : ''}，模型 ${model || 'gpt-4o-mini'}`,
        })
      } catch (err: unknown) {
        clearTimeout(timer)
        const msg = err instanceof Error ? err.message : String(err)
        return NextResponse.json({ error: `对话调用失败：${msg}` }, { status: 502 })
      }
    }

    // action === 'list'
    const r = await fetchJson(`${baseURL.replace(/\/$/, '')}/models`, apiKey)
    if (!r.ok) {
      return NextResponse.json(
        { error: `模型列表请求失败 (${r.status || '网络错误'}): ${r.error || ''}`.slice(0, 300) },
        { status: 502 },
      )
    }
    const all = extractModelIds(r.data)
    if (all.length === 0) {
      return NextResponse.json(
        { error: '端点未返回可识别的模型列表（/models 响应格式不标准）' },
        { status: 502 },
      )
    }
    const models = filterByKind(all, kind)
    const edgeAvailable = /edge/i.test(model) || models.some((m) => /edge/i.test(m))
    const voices =
      kind === 'tts' ? (await probeVoices(baseURL, apiKey, edgeAvailable)).voices : []

    return NextResponse.json({
      models,
      voices,
      source: `${baseURL}/models（共识别 ${all.length} 个，按用途过滤后 ${models.length} 个）`,
    })
  } catch (err: unknown) {
    return apiFailure('POST /api/ai/models', err)
  }
}
