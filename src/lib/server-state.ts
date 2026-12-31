'use client'

// 服务端 KV 状态（/api/state）客户端助手 —— 所有用户数据统一存服务端
// （答题草稿、作答记录、每日背诵计划进度、眼睛按钮位置、涂鸦调色板、
//  TTS 音色记忆等）。localStorage 仅作离线镜像/兜底，服务端永远是真源。
//
// 请求全部走 @/lib/api：读失败给空对象、写失败给 false，
// 调用方按「降级可用」处理，不因为一次网络抖动就打乱背诵流程。
import { apiFetch, apiSafe } from '@/lib/api'

export async function getState(
  keys: string[],
): Promise<Record<string, string | null>> {
  if (keys.length === 0) return {}
  const qs = keys.map((k) => `key=${encodeURIComponent(k)}`).join('&')
  const data = await apiSafe<{ values?: Record<string, string | null> }>(
    {},
    `/api/state?${qs}`,
  )
  return data.values ?? {}
}

export async function getStatePrefix(prefix: string): Promise<Record<string, string>> {
  const data = await apiSafe<{ values?: Record<string, string | null> }>(
    {},
    `/api/state?prefix=${encodeURIComponent(prefix)}`,
  )
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(data.values ?? {})) {
    if (typeof v === 'string') out[k] = v
  }
  return out
}

export async function putState(key: string, value: string): Promise<boolean> {
  return putStateEntries([{ key, value }])
}

export async function putStateEntries(
  entries: { key: string; value: string }[],
): Promise<boolean> {
  if (entries.length === 0) return true
  try {
    await apiFetch('/api/state', { method: 'PUT', body: JSON.stringify({ entries }) })
    return true
  } catch {
    return false
  }
}

export async function deleteState(key: string): Promise<boolean> {
  return deleteStateQuery(`key=${encodeURIComponent(key)}`)
}

export async function deleteStatePrefix(prefix: string): Promise<boolean> {
  return deleteStateQuery(`prefix=${encodeURIComponent(prefix)}`)
}

/** DELETE /api/state?<query>；成功 true，失败 false。 */
async function deleteStateQuery(query: string): Promise<boolean> {
  try {
    await apiFetch(`/api/state?${query}`, { method: 'DELETE' })
    return true
  } catch {
    return false
  }
}
