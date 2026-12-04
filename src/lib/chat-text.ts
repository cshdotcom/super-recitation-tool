// AI 回复的 <thinking> 自我思考块处理（纯函数，可单测）
// /api/chat 的提示词要求模型先输出 <thinking>…</thinking> 再给正式回答，
// 界面拆出来折叠展示；复制 / 导出时必须剥掉，不能把思考过程一起复制出去。

/**
 * 复制/导出用的正文：去掉 <thinking> 思考块。
 * 只影响落到剪贴板/文件的内容，界面上「💭 思考过程」折叠块照常显示。
 */
export function stripThinkingForCopy(raw: string): string {
  return splitThinking(raw).body.trim()
}

/** 拆出 AI 回复开头的 <thinking>…</thinking> 自我思考块（容错未闭合）。 */
export function splitThinking(raw: string): { thinking: string; body: string } {
  const closed = raw.match(/<thinking>([\s\S]*?)<\/thinking>/i)
  if (closed && closed.index !== undefined) {
    const body = (raw.slice(0, closed.index) + raw.slice(closed.index + closed[0].length)).trim()
    return { thinking: closed[1].trim(), body }
  }
  const open = raw.match(/<thinking>([\s\S]*)$/i)
  if (open && open.index !== undefined) {
    return { thinking: open[1].trim(), body: raw.slice(0, open.index).trim() }
  }
  return { thinking: '', body: raw }
}
