'use client'
import { safeFetch } from '@/lib/api'

// client-tts — 前端统一朗读入口：一律按「设置里选定的默认朗读服务商」合成，
// 只有用户明确选择 browser 时才用 Web Speech；服务端失败不再偷偷换浏览器
// 声音（那会让人听到与设置完全不符的音色，还以为设置没生效）。
//
// 以前 ai-assist-popover / media-detail-dialog 里各写一套：voice 硬编码
// 'tongtong'、请求失败静默回退 speechSynthesis——自定义 TTS 用户点了朗读，
// 听到的却是系统机械音。这里统一收口。

export type TtsProviderId = 'zai' | 'custom' | 'browser'

export interface TtsDefaults {
  provider: TtsProviderId
  voice: string
  speed: number
  /** 展示给用户看的引擎名（toast 用） */
  label: string
}

let cache: { at: number; value: TtsDefaults } | null = null
const CACHE_MS = 10_000

function providerLabel(p: TtsProviderId): string {
  return p === 'custom' ? '第三方 TTS' : p === 'browser' ? '浏览器语音' : 'z-ai 语音'
}

/** 读取当前默认朗读配置（10s 内存缓存，避免每次点朗读都打接口）。 */
export async function getTtsDefaults(force = false): Promise<TtsDefaults> {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.value
  const fallback: TtsDefaults = {
    provider: 'zai',
    voice: 'tongtong',
    speed: 1,
    label: providerLabel('zai'),
  }
  try {
    const res = await safeFetch('/api/settings', { cache: 'no-store' })
    if (!res.ok) return fallback
    const s = (await res.json()) as {
      ttsProvider?: string
      ttsVoice?: string
      ttsSpeed?: number
    }
    const provider: TtsProviderId =
      s.ttsProvider === 'custom' || s.ttsProvider === 'browser' ? s.ttsProvider : 'zai'
    const voice =
      (s.ttsVoice || '').trim() || (provider === 'custom' ? 'alloy' : 'tongtong')
    const speed =
      typeof s.ttsSpeed === 'number' && Number.isFinite(s.ttsSpeed)
        ? Math.min(3, Math.max(0.5, s.ttsSpeed))
        : 1
    const value: TtsDefaults = { provider, voice, speed, label: providerLabel(provider) }
    cache = { at: Date.now(), value }
    return value
  } catch {
    return fallback
  }
}

/** 浏览器语音（仅在默认服务商就是 browser 时使用）。 */
export function speakWithBrowser(
  text: string,
  opts?: { lang?: string; onEnd?: () => void; onError?: () => void },
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false
  const synth = window.speechSynthesis
  const u = new SpeechSynthesisUtterance(text)
  u.lang = opts?.lang || 'zh-CN'
  u.onend = () => opts?.onEnd?.()
  u.onerror = () => opts?.onError?.()
  synth.speak(u)
  return true
}

/**
 * 按默认配置请求一段语音。
 * @returns blob=null 表示默认引擎是浏览器（调用方自行 speechSynthesis）；
 *          其余情况返回音频 Blob，失败直接抛错（附可读中文原因）。
 */
export async function synthesizeWithDefaults(
  text: string,
): Promise<{ blob: Blob | null; defaults: TtsDefaults }> {
  const defaults = await getTtsDefaults()
  if (defaults.provider === 'browser') return { blob: null, defaults }
  const res = await safeFetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      voice: defaults.voice,
      speed: defaults.speed,
      provider: defaults.provider,
    }),
  })
  if (!res.ok) {
    const e = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(e.error || `语音合成失败（${res.status}）`)
  }
  return { blob: await res.blob(), defaults }
}
