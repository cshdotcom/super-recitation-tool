// Speech-to-text — provider-aware.
// POST /api/asr   (multipart/form-data, field "file", optional field "provider")
//   -> { text }
//
// Providers (formData `provider` overrides the settings asrProvider):
//   zai     -> z-ai SDK audio.asr (base64 payload) [default]
//   custom  -> any OpenAI-compatible POST {baseURL}/audio/transcriptions;
//              the upload is forwarded as multipart (Blob + model field) and
//              the response is parsed from { text } / { data: { text } } /
//              plain text.
//   browser -> SpeechRecognition on the client; the server only answers 400
//              browser_mode (graceful fallback — the client normally won't
//              call this endpoint in that mode).
import { spawn } from 'node:child_process'
import { NextRequest, NextResponse } from 'next/server'
import { getZAI } from '@/lib/zai'
import { getSessionUser } from '@/lib/auth'
import { db } from '@/lib/db'

const SETTINGS_ID = 'singleton'
/** 单次识别音频上限（字节）。识别不做切片，超限直接报错。 */
const MAX_ASR_BYTES = 25 * 1024 * 1024
/** 硅基流动官方转写端点只认自家模型名（whisper-1 会报 Model does not exist）。 */
const SILICONFLOW_DEFAULT_MODEL = 'FunAudioLLM/SenseVoiceSmall'

/** 从上游错误响应里提取可读信息（OpenAI / 硅基流动都用 {message, code}）。 */
function friendlyError(status: number, raw: string): string {
  const text = raw.trim()
  if (!text) return `HTTP ${status}`
  try {
    const j = JSON.parse(text) as {
      message?: string
      error?: { message?: string } | string
      code?: unknown
    }
    const msg =
      typeof j.error === 'string' ? j.error : j.error?.message || j.message || ''
    if (msg) return `${msg}${j.code ? `（code ${String(j.code)}）` : ''}`
  } catch {
    /* 非 JSON：原文截断 */
  }
  return text.slice(0, 300)
}

type AsrProvider = 'zai' | 'custom' | 'browser'

function asProvider(v: unknown): AsrProvider | null {
  return v === 'zai' || v === 'custom' || v === 'browser' ? v : null
}

function readString(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/**
 * Defensive settings read: parseSettings() in src/lib/settings.ts may not
 * surface the asr* fields yet (another agent owns that file), so read the
 * raw DB row directly and fall back gracefully (missing row/columns/DB -> zai).
 */
async function getAsrSettings(): Promise<{
  provider: AsrProvider
  baseURL: string
  apiKey: string
  model: string
  language: string
}> {
  try {
    const row = (await db.settings.findUnique({
      where: { id: SETTINGS_ID },
    })) as unknown as Record<string, unknown> | null
    return {
      provider: asProvider(row?.asrProvider) ?? 'zai',
      baseURL: readString(row?.asrBaseURL),
      apiKey: readString(row?.asrApiKey),
      model: readString(row?.asrModel),
      language: readString(row?.asrLanguage),
    }
  } catch {
    // Schema/migration not applied yet — fall back to the built-in z-ai SDK.
    return { provider: 'zai', baseURL: '', apiKey: '', model: '', language: '' }
  }
}

/** ffmpeg 转 mp3：上游不认 webm/opus/m4a 时兜底。失败返回 null（不改原逻辑）。 */
function transcodeToMp3(input: Buffer): Promise<Buffer | null> {
  return new Promise((resolve) => {
    try {
      const proc = spawn('ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        'pipe:0',
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-b:a',
        '64k',
        '-f',
        'mp3',
        'pipe:1',
      ])
      const out: Buffer[] = []
      let done = false
      const finish = (v: Buffer | null) => {
        if (done) return
        done = true
        resolve(v)
      }
      proc.stdout.on('data', (d: Buffer) => out.push(d))
      proc.stderr.on('data', () => {})
      proc.on('error', () => finish(null))
      proc.on('close', (code) => {
        if (code === 0 && out.length > 0) finish(Buffer.concat(out))
        else finish(null)
      })
      proc.stdin.on('error', () => {})
      proc.stdin.end(input)
    } catch {
      resolve(null)
    }
  })
}

/** Extract the transcript from an OpenAI-compatible /audio/transcriptions response. */
function extractTranscript(payload: unknown): string {
  if (typeof payload === 'string') return payload.trim()
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>
    if (typeof obj.text === 'string') return obj.text
    const inner = obj.data
    if (inner && typeof inner === 'object') {
      const innerText = (inner as Record<string, unknown>).text
      if (typeof innerText === 'string') return innerText
    }
  }
  return ''
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) {
      return NextResponse.json({ error: '未登录' }, { status: 401 })
    }

    const formData = await req.formData()
    const file = formData.get('file') as File | null
    if (!file) {
      return NextResponse.json({ error: '未提供音频' }, { status: 400 })
    }
    // 25MB ≈ 十几分钟 webm/opus。超过就明确拒绝，绝不偷偷切片。
    if (file.size > MAX_ASR_BYTES) {
      return NextResponse.json(
        {
          error: `录音过大（${(file.size / 1024 / 1024).toFixed(1)}MB），单次识别上限 25MB。请分段录音后分别识别。`,
        },
        { status: 413 }
      )
    }

    const providerField = formData.get('provider')
    const settings = await getAsrSettings()
    const provider: AsrProvider =
      asProvider(typeof providerField === 'string' ? providerField : null) ??
      settings.provider

    if (provider === 'browser') {
      return NextResponse.json(
        {
          error: 'browser_mode',
          message: '浏览器模式由前端 SpeechRecognition 识别，无需服务端',
        },
        { status: 400 }
      )
    }

    if (provider === 'custom') {
      if (!settings.baseURL || !settings.apiKey) {
        return NextResponse.json(
          { error: '请先在设置中配置第三方 ASR API' },
          { status: 400 }
        )
      }
      // 转发多段表单。response_format 只发最通用的 json：
      // 多数 OpenAI 兼容转写上游（含 LiteLLM 的 asr 组）只接受 json/text，
      // 默认带 verbose_json 会被 400 拒绝（bad response_format）。
      const bytes = Buffer.from(await file.arrayBuffer())
      const fileName = file.name || 'audio.webm'
      const mime = file.type || 'audio/webm'
      // 允许直接填完整端点（.../audio/transcriptions），否则自动补全
      const rawBase = settings.baseURL.replace(/\/$/, '')
      const endpoint = /\/audio\/transcriptions$/i.test(rawBase)
        ? rawBase
        : `${rawBase}/audio/transcriptions`
      const host = (() => {
        try {
          return new URL(endpoint).hostname
        } catch {
          return ''
        }
      })()
      const isSiliconFlow = /(^|\.)siliconflow\.(cn|com)$/i.test(host)
      // 模型解析：硅基流动必须用官方模型名；误填 whisper-1 直接纠正，
      // 而不是把错误模型发给上游再收到 400。
      const configuredModel = settings.model.trim()
      const defaultModel = isSiliconFlow ? SILICONFLOW_DEFAULT_MODEL : 'whisper-1'
      let model = configuredModel || defaultModel
      if (isSiliconFlow && /^whisper-1$/i.test(model)) {
        model = SILICONFLOW_DEFAULT_MODEL
      }

      const buildForm = (
        audio: Uint8Array,
        name: string,
        type: string,
        withFormat: boolean,
        modelName: string,
      ) => {
        const f = new FormData()
        f.append('file', new Blob([audio as unknown as BlobPart], { type }), name)
        if (modelName) f.append('model', modelName)
        if (settings.language) f.append('language', settings.language)
        if (withFormat) f.append('response_format', 'json')
        return f
      }
      const send = (
        withFormat: boolean,
        audio: Uint8Array = bytes,
        name: string = fileName,
        type: string = mime,
        modelName: string = model,
      ) =>
        fetch(endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${settings.apiKey}` },
          body: buildForm(audio, name, type, withFormat, modelName),
        })
      let res = await send(true)
      if (!res.ok && res.status === 400) {
        const detail = await res.clone().text().catch(() => '')
        // 模型名不被上游接受（硅基流动返回 Model does not exist）：
        // 自动回退到官方模型再试一次，救回「留空 / 填 whisper-1」的配置。
        if (
          isSiliconFlow &&
          model !== SILICONFLOW_DEFAULT_MODEL &&
          /model/i.test(detail)
        ) {
          model = SILICONFLOW_DEFAULT_MODEL
          res = await send(true, bytes, fileName, mime, model)
        } else if (/response_format/i.test(detail)) {
          // 上游连 response_format=json 都不认（或只接受 text）：去掉该字段重试一次
          res = await send(false)
        } else if (/format|codec|unsupported|invalid file|decode/i.test(detail)) {
          // 上游不认 webm/opus 等格式：转成 mp3 再试一次（ffmpeg 不可用则跳过）
          const mp3 = await transcodeToMp3(bytes as unknown as Buffer)
          if (mp3) res = await send(true, mp3, 'audio.mp3', 'audio/mpeg')
        }
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => '')
        throw new Error(
          `第三方 ASR 请求失败 (${res.status}): ${friendlyError(res.status, detail)}`,
        )
      }
      const contentType = (res.headers.get('content-type') || '').toLowerCase()
      let text = ''
      if (contentType.includes('application/json')) {
        const data: unknown = await res.json().catch(() => null)
        text = extractTranscript(data)
      } else {
        text = (await res.text()).trim()
      }
      return NextResponse.json({ text })
    }

    // provider === 'zai' — built-in pipeline.
    const buf = Buffer.from(await file.arrayBuffer())
    const base64 = buf.toString('base64')

    const zai = await getZAI()
    const response = await zai.audio.asr.create({ file_base64: base64 })
    const text: string =
      typeof response?.text === 'string' ? response.text : ''
    return NextResponse.json({ text })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[POST /api/asr] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
