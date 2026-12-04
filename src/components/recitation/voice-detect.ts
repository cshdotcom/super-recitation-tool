'use client'

// 系统音色自动识别（Web Speech API）。
//
// 浏览器/WebView 的坑：`speechSynthesis.getVoices()` 首次调用经常返回空数组，
// `voiceschanged` 在部分安卓 WebView 上干脆不触发（尤其刚进页面、音频未解锁时）。
// 这里做四件事保证「自动识别」真的能认出音色：
//   1. 立即读一次 → 空则按 0/120/400/1000/2000ms 退避重试；
//   2. 同时监听 voiceschanged / languagechange / visibilitychange；
//   3. 监听首次用户手势（pointerdown），很多内核要在手势后才肯给出音色；
//   4. 暴露 status，让界面区分「还在加载」和「这台机器确实没有」，
//      后者才提示手动输入。

import * as React from 'react'

export type VoiceDetectStatus = 'unsupported' | 'loading' | 'ready' | 'empty'

export interface BrowserVoiceResult {
  voices: SpeechSynthesisVoice[]
  status: VoiceDetectStatus
  /** 手动重试（给「重新识别」按钮用） */
  reload: () => void
}

const RETRY_DELAYS = [0, 120, 400, 1000, 2000, 3500]

/** zh 优先，其次按名称排序，保证列表稳定可读。 */
export function sortVoices(a: SpeechSynthesisVoice, b: SpeechSynthesisVoice): number {
  const az = a.lang.toLowerCase().startsWith('zh') ? 0 : 1
  const bz = b.lang.toLowerCase().startsWith('zh') ? 0 : 1
  if (az !== bz) return az - bz
  return a.name.localeCompare(b.name)
}

export function useBrowserVoices(active = true): BrowserVoiceResult {
  const [voices, setVoices] = React.useState<SpeechSynthesisVoice[]>([])
  const [status, setStatus] = React.useState<VoiceDetectStatus>('loading')
  const [nonce, setNonce] = React.useState(0)
  const timersRef = React.useRef<number[]>([])

  const reload = React.useCallback(() => setNonce((n) => n + 1), [])

  React.useEffect(() => {
    if (!active) return
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
    if (!synth) {
      setStatus('unsupported')
      return
    }
    let alive = true
    let done = false

    const clearTimers = () => {
      for (const t of timersRef.current) window.clearTimeout(t)
      timersRef.current = []
    }

    const load = () => {
      if (!alive || done) return
      const list = synth.getVoices()
      if (list.length === 0) return
      done = true
      clearTimers()
      setVoices([...list].sort(sortVoices))
      setStatus('ready')
    }

    // 每次重试都顺带调一次 getVoices，部分内核要靠这次调用才触发加载
    const schedule = () => {
      clearTimers()
      timersRef.current = RETRY_DELAYS.map((d) =>
        window.setTimeout(() => {
          load()
          if (d === RETRY_DELAYS[RETRY_DELAYS.length - 1] && !done) {
            // 全部重试完仍为空：只有在页面已可见且用户交互过时才判定「确实没有」
            const box = synth.getVoices()
            if (box.length > 0) load()
            else setStatus('empty')
          }
        }, d),
      )
    }

    const onGesture = () => {
      load()
      if (!done) schedule()
    }

    setStatus((s) => (s === 'ready' ? s : 'loading'))
    synth.getVoices() // 触发内核预加载
    schedule()
    synth.addEventListener('voiceschanged', load)
    window.addEventListener('languagechange', load)
    document.addEventListener('visibilitychange', load)
    window.addEventListener('pointerdown', onGesture, { once: true })
    window.addEventListener('touchstart', onGesture, { once: true })

    return () => {
      alive = false
      clearTimers()
      synth.removeEventListener('voiceschanged', load)
      window.removeEventListener('languagechange', load)
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener('pointerdown', onGesture)
      window.removeEventListener('touchstart', onGesture)
    }
  }, [active, nonce])

  return { voices, status, reload }
}

/** 手动输入时的匹配：按 voiceURI 精确命中，否则按名称包含（忽略大小写）。 */
export function pickVoice(
  voices: SpeechSynthesisVoice[],
  key: string | undefined,
): SpeechSynthesisVoice | null {
  const k = (key ?? '').trim()
  if (!k) return null
  return (
    voices.find((v) => v.voiceURI === k) ??
    voices.find((v) => v.name === k) ??
    voices.find((v) => v.name.toLowerCase().includes(k.toLowerCase())) ??
    null
  )
}