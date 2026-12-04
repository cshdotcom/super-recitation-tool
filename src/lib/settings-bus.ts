// 设置变更广播（纯前端）
//
// 为什么需要：useSettingsLite 只在挂载时 fetch 一次。改完音色/语速/切片长度后，
// 已挂载的朗读、耳返、默写面板仍拿着旧值 —— 表现就是「设置不生效，要退出重进」。
// 这里用 useSyncExternalStore 做一个极小的版本号总线：保存成功 → 版本 +1 →
// 所有订阅者重取设置。不引入状态库，不阻塞保存。

type Listener = () => void

let revision = 0
const listeners = new Set<Listener>()

export function bumpSettingsRevision(): void {
  revision += 1
  for (const l of listeners) l()
}

export function subscribeSettings(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function getSettingsRevision(): number {
  return revision
}
