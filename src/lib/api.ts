'use client'

// 客户端统一请求层。
//
// 之前 200+ 处 `await fetch(...)` 各写一遍「res.ok 判断 + res.json() + catch」，
// 服务端改成统一错误体 { error, code } 后，各处还得各自猜文案。
// 这里把三件事收口：
//   1) 非 2xx 一律转成 ApiFetchError（带 code 与服务端给的中文 message）；
//   2) 网络异常统一成 network 错误，调用方只需 catch 一次；
//   3) 需要「失败就返回兜底值」的场景用 apiSafe，不用再写 try/catch。

export interface ApiErrorBody {
  error?: string
  code?: string
}

export class ApiFetchError extends Error {
  readonly code: string
  readonly status: number

  constructor(message: string, code: string, status: number) {
    super(message)
    this.name = 'ApiFetchError'
    this.code = code
    this.status = status
  }
}

const NETWORK_MESSAGE = '网络连接失败，请检查网络后重试'

/** 发请求并解析 JSON；非 2xx 抛 ApiFetchError。 */
export async function apiFetch<T = unknown>(
  input: string,
  init?: RequestInit,
): Promise<T> {
  let res: Response
  try {
    res = await fetch(input, {
      credentials: 'same-origin',
      ...init,
      headers: init?.body && !(init.body instanceof FormData)
        ? { 'Content-Type': 'application/json', ...(init?.headers ?? {}) }
        : init?.headers,
    })
  } catch {
    throw new ApiFetchError(NETWORK_MESSAGE, 'NETWORK', 0)
  }

  const text = await res.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      // 非 JSON（网关错误页 / 空响应）不把 HTML 抛给调用方
      data = null
    }
  }

  if (!res.ok) {
    const body = (data ?? {}) as ApiErrorBody
    throw new ApiFetchError(
      typeof body.error === 'string' && body.error ? body.error : `请求失败（${res.status}）`,
      typeof body.code === 'string' && body.code ? body.code : `HTTP_${res.status}`,
      res.status,
    )
  }

  return data as T
}

/** 失败即返回兜底值，绝不抛错——适合「读不到就按默认值渲染」的场景。 */
export async function apiSafe<T>(fallback: T, input: string, init?: RequestInit): Promise<T> {
  try {
    return await apiFetch<T>(input, init)
  } catch {
    return fallback
  }
}

/**
 * fetch 的薄封装：语义与原生 fetch 一致（返回 Response，不看状态码），
 * 只额外把「网络层直接失败」收敛成中文的 ApiFetchError。
 *
 * 用于那些必须自己解析非 JSON 响应（音频 blob、SSE 流、上传进度）的调用点——
 * 它们不能走 apiFetch，但不该在断网时把 TypeError: Failed to fetch 抛给用户。
 */
export async function safeFetch(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init)
  } catch {
    throw new ApiFetchError(NETWORK_MESSAGE, 'NETWORK', 0)
  }
}

/** POST/PATCH/PUT/DELETE 的 JSON 便捷写法。 */
export function apiJson<T = unknown>(
  input: string,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  body?: unknown,
): Promise<T> {
  return apiFetch<T>(input, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}
