// AI 调用失败的统一出口
//
// 之前 /api/chat 直接 `500 {error: err.message}`，把内部细节
// （"Configuration file not found ... .z-ai-config"）原样吐到界面，
// 用户看到的是英文配置路径，而不是「去设置里填 Key」。
// 这里把可修复的配置错误映射成 400 + 可执行文案，其余归类为 502 服务不可用。

export interface AiFailure {
  status: number
  message: string
  /** 是否为「用户配置缺失」类错误（前端可据此直接跳到设置页） */
  needsConfig: boolean
}

const CONFIG_HINTS = [
  /z-ai-config/i,
  /configuration file not found/i,
  /api[_\s-]?key/i,
  /unauthorized/i,
  /invalid.*token/i,
  /缺少.*(key|配置)/i,
  /未配置/i,
]

export function describeAiError(err: unknown): AiFailure {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  const text = raw.toLowerCase()

  if (CONFIG_HINTS.some((re) => re.test(raw) || re.test(text))) {
    return {
      status: 400,
      needsConfig: true,
      message: '尚未配置 AI 服务：请到 设置 → AI 服务 填写 Base URL 与 API Key（或放置 .z-ai-config）',
    }
  }

  if (/timeout|timed out|ETIMEDOUT|aborted/i.test(raw)) {
    return { status: 504, needsConfig: false, message: 'AI 服务响应超时，请稍后重试' }
  }
  if (/rate limit|429|quota/i.test(raw)) {
    return { status: 429, needsConfig: false, message: 'AI 服务限流或额度用尽，请稍后再试' }
  }
  return { status: 502, needsConfig: false, message: 'AI 服务暂时不可用，请稍后重试' }
}