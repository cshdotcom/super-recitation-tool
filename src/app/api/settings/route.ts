// Settings endpoints (require login).
// GET    /api/settings   -> current settings (singleton)
// PATCH  /api/settings   -> upsert partial settings
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSessionUser } from '@/lib/auth'
import { getSettings, parseSettings } from '@/lib/settings'
import { DEFAULT_TOOLS, type ToolToggles } from '@/lib/types'

const ID = 'singleton'

export async function GET() {
  try {
    const user = await getSessionUser()
    if (!user) {
      return NextResponse.json({ error: '未登录' }, { status: 401 })
    }
    return NextResponse.json(await getSettings())
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[GET /api/settings] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await getSessionUser()
    if (!user) {
      return NextResponse.json({ error: '未登录' }, { status: 401 })
    }

    const body = await req.json().catch(() => ({}))

    // If no fields supplied, just return current settings.
    if (
      body === null ||
      typeof body !== 'object' ||
      Object.keys(body).length === 0
    ) {
      return NextResponse.json(await getSettings())
    }

    const data: Record<string, string | boolean | number | null> = {}

    if (typeof body?.clozeStyle === 'string') {
      // 挖空显示样式：下划线/模糊/星号/空白/高亮/圈圈
      data.clozeStyle = ['underline', 'blur', 'star', 'blank', 'highlight', 'circle'].includes(
        body.clozeStyle,
      )
        ? body.clozeStyle
        : 'circle'
    }
    if (typeof body?.showAnswers === 'boolean') {
      data.showAnswers = body.showAnswers
    }
    if (body?.tools && typeof body.tools === 'object') {
      const merged: ToolToggles = { ...DEFAULT_TOOLS }
      for (const key of Object.keys(DEFAULT_TOOLS) as (keyof ToolToggles)[]) {
        if (typeof body.tools[key] === 'boolean') {
          merged[key] = body.tools[key]
        }
      }
      data.tools = JSON.stringify(merged)
    }
    if (typeof body?.fontSize === 'number' && Number.isFinite(body.fontSize)) {
      const size = Math.round(body.fontSize)
      data.fontSize = Math.min(32, Math.max(12, size))
    }
    if (body?.pageMode === 'scroll' || body?.pageMode === 'paged') {
      data.pageMode = body.pageMode
    }
    // App theme: light | dark | green(护眼) | sepia(羊皮纸) | system
    if (
      typeof body?.theme === 'string' &&
      ['light', 'dark', 'green', 'sepia', 'system'].includes(body.theme)
    ) {
      data.theme = body.theme
    }
    // Per-context voice defaults: shallow-merge the submitted context keys.
    if (body?.voicePrefs && typeof body.voicePrefs === 'object') {
      const current = await db.settings.findUnique({ where: { id: ID } })
      let merged: Record<string, unknown> = {}
      try {
        if (current?.voicePrefs) merged = JSON.parse(current.voicePrefs)
      } catch {}
      for (const [ctx, pref] of Object.entries(body.voicePrefs as Record<string, unknown>)) {
        if (pref && typeof pref === 'object') merged[ctx] = pref
      }
      data.voicePrefs = JSON.stringify(merged)
    }
    if (typeof body?.aiProvider === 'string') {
      data.aiProvider = body.aiProvider === 'custom' ? 'custom' : 'zai'
    }
    if (typeof body?.aiBaseURL === 'string') {
      data.aiBaseURL = body.aiBaseURL
    }
    if (typeof body?.aiApiKey === 'string') {
      data.aiApiKey = body.aiApiKey
    }
    if (typeof body?.aiModel === 'string') {
      data.aiModel = body.aiModel
    }
    // TTS provider: zai | custom(OpenAI 兼容) | browser(Web Speech API)
    if (typeof body?.ttsProvider === 'string') {
      data.ttsProvider =
        body.ttsProvider === 'custom' || body.ttsProvider === 'browser'
          ? body.ttsProvider
          : 'zai'
    }
    if (typeof body?.ttsBaseURL === 'string') {
      data.ttsBaseURL = body.ttsBaseURL
    }
    if (typeof body?.ttsApiKey === 'string') {
      data.ttsApiKey = body.ttsApiKey
    }
    if (typeof body?.ttsModel === 'string') {
      data.ttsModel = body.ttsModel
    }
    // 全局默认 TTS 音色/倍速（per-context voicePrefs 未设置时回退到此）
    if (typeof body?.ttsVoice === 'string') {
      data.ttsVoice = body.ttsVoice.slice(0, 120)
    }
    if (typeof body?.ttsVoiceLabel === 'string') {
      data.ttsVoiceLabel = body.ttsVoiceLabel.slice(0, 60)
    }
    if (typeof body?.ttsVoiceURI === 'string') {
      data.ttsVoiceURI = body.ttsVoiceURI.slice(0, 200)
    }
    if (typeof body?.ttsSpeed === 'number' && Number.isFinite(body.ttsSpeed)) {
      // 0.5-3，与 clampSpeed 一致
      data.ttsSpeed = Math.min(3, Math.max(0.5, body.ttsSpeed))
    }
    if (typeof body?.ttsChunkMax === 'number' && Number.isFinite(body.ttsChunkMax)) {
      // 单次合成最大字数：与 lib/tts-chunk 的区间保持一致
      data.ttsChunkMax = Math.min(2000, Math.max(200, Math.round(body.ttsChunkMax)))
    }
    // ASR provider: same options as TTS
    if (typeof body?.asrProvider === 'string') {
      data.asrProvider =
        body.asrProvider === 'custom' || body.asrProvider === 'browser'
          ? body.asrProvider
          : 'zai'
    }
    if (typeof body?.asrBaseURL === 'string') {
      data.asrBaseURL = body.asrBaseURL
    }
    if (typeof body?.asrApiKey === 'string') {
      data.asrApiKey = body.asrApiKey
    }
    if (typeof body?.asrModel === 'string') {
      data.asrModel = body.asrModel
    }
    // 错题本：答对后自动移除 — 答对N次后 (1/2/3/5)
    if (typeof body?.quizAutoRemove === 'number' && [1, 2, 3, 5].includes(body.quizAutoRemove)) {
      data.quizAutoRemove = body.quizAutoRemove
    }
    // 导入时 AI 自动挖空
    if (typeof body?.aiAutoCloze === 'boolean') {
      data.aiAutoCloze = body.aiAutoCloze
    }
    // 导入时 AI 重点标注
    if (typeof body?.aiAutoHighlight === 'boolean') {
      data.aiAutoHighlight = body.aiAutoHighlight
    }
    // 导入时 AI 智能图表
    if (typeof body?.aiAutoMedia === 'boolean') {
      data.aiAutoMedia = body.aiAutoMedia
    }
    // 导入时 AI 智能排版
    if (typeof body?.aiAutoFormat === 'boolean') {
      data.aiAutoFormat = body.aiAutoFormat
    }
    // AI 出题后自动存入试卷夹
    if (typeof body?.quizAutoPaper === 'boolean') {
      data.quizAutoPaper = body.quizAutoPaper
    }
    // ---- AI 对话全局配置 ----
    if (typeof body?.aiSystemPrompt === 'string') {
      data.aiSystemPrompt = body.aiSystemPrompt.slice(0, 20000)
    }
    if (typeof body?.aiRules === 'string') {
      data.aiRules = body.aiRules.slice(0, 20000)
    }
    if (typeof body?.aiSelfThinking === 'boolean') {
      data.aiSelfThinking = body.aiSelfThinking
    }
    if (typeof body?.aiTemperature === 'number' && Number.isFinite(body.aiTemperature)) {
      data.aiTemperature = Math.min(2, Math.max(0, body.aiTemperature))
    }
    if (body?.aiTemperature === null) {
      data.aiTemperature = null
    }
    if (typeof body?.aiMaxTokens === 'number' && Number.isFinite(body.aiMaxTokens)) {
      data.aiMaxTokens = Math.min(32768, Math.max(64, Math.round(body.aiMaxTokens)))
    }
    if (body?.aiMaxTokens === null) {
      data.aiMaxTokens = null
    }
    // ---- PDF 解析引擎 ----
    if (typeof body?.pdfEngine === 'string') {
      data.pdfEngine =
        body.pdfEngine === 'unpdf' || body.pdfEngine === 'pdf-parse' ? body.pdfEngine : 'auto'
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json(await getSettings())
    }

    const row = await db.settings.upsert({
      where: { id: ID },
      update: data,
      create: { id: ID, ...data },
    })
    return NextResponse.json(parseSettings(row as never))
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[PATCH /api/settings] failed:', err)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
