'use client'

// 触屏自研选区引擎（对话页 / 任意富文本容器通用）。
//
// 为什么不用系统选区：安卓/iOS 的原生长按选区手柄又小又漂，长按还会弹系统菜单，
// 和自定义浮层抢事件——这正是「两个块重复、都点不动」的根因。
// 这里改为：容器关掉系统选择 → 长按自己算起始词 → 泪滴手柄自由拉伸 →
// 用 CSS Custom Highlight API 画高亮（不改 DOM，不会破坏 markdown/代码块）。
//
// 能力：
//   • 长按取词（中英混排按「字母/数字/CJK 连串」取，最长 24 字）
//   • 两端泪滴手柄自由拉伸/收缩，拖到容器上下边缘自动滚动续选
//   • 选区随容器滚动实时跟随（Range 是活的，只重算坐标）
//   • 松手回调整段文本与首尾坐标，供浮层定位
//   • 不支持 Highlight API 的旧内核自动降级为系统选区（不阻断功能）

import * as React from 'react'

export interface SelPoint {
  x: number
  y: number
}

export interface TouchSelection {
  /** 选中文本（已 trim） */
  text: string
  /** 选区包围盒（视口坐标） */
  top: number
  bottom: number
  left: number
  right: number
  /** 首字左上角 / 末字右下角（手柄锚点） */
  start: SelPoint
  end: SelPoint
}

interface Boundary {
  node: Node
  offset: number
}

const HIGHLIGHT_NAME = 'sb-touch-selection'
/** 手柄拖到容器上下边缘多少 px 内开始自动滚动 */
const AUTOSCROLL_EDGE = 72
const AUTOSCROLL_STEP = 14
/** 一次长按最多取多少字，避免中文一长串全被选中 */
const MAX_WORD_LEN = 24

type HighlightCtor = new (...ranges: Range[]) => unknown
interface HighlightRegistry {
  set: (name: string, value: unknown) => void
  delete: (name: string) => boolean
}

/** 高亮样式用运行时注入：Lightning CSS 不认 ::highlight 伪元素，写在 globals.css 会被丢掉。 */
function ensureHighlightStyle() {
  if (typeof document === 'undefined') return
  if (document.getElementById('sb-touch-selection-style')) return
  const style = document.createElement('style')
  style.id = 'sb-touch-selection-style'
  style.textContent =
    '::highlight(sb-touch-selection){background-color:rgba(14,165,233,.28);color:inherit;}'
  document.head.appendChild(style)
}

function getHighlightRegistry(): HighlightRegistry | null {
  if (typeof CSS === 'undefined') return null
  const reg = (CSS as unknown as { highlights?: HighlightRegistry }).highlights
  return reg ?? null
}

function getHighlightCtor(): HighlightCtor | null {
  const G = globalThis as unknown as { Highlight?: HighlightCtor }
  return G.Highlight ?? null
}

/** 当前内核是否支持 CSS Custom Highlight（Chrome 105+ / Safari 17.2+）。 */
export function supportsCustomHighlight(): boolean {
  return !!getHighlightRegistry() && !!getHighlightCtor()
}

/** 视口坐标 → 文档插入点（跨内核兼容，并保证落在容器内）。 */
function caretFromPoint(x: number, y: number, root: HTMLElement): Boundary | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  let node: Node | null = null
  let offset = 0
  if (typeof doc.caretPositionFromPoint === 'function') {
    const p = doc.caretPositionFromPoint(x, y)
    if (p) {
      node = p.offsetNode
      offset = p.offset
    }
  }
  if (!node && typeof doc.caretRangeFromPoint === 'function') {
    const r = doc.caretRangeFromPoint(x, y)
    if (r) {
      node = r.startContainer
      offset = r.startOffset
    }
  }
  if (!node || !root.contains(node)) return null
  // 落在元素节点（空白/内边距/图片）上：视为没有点中文字，交给消息菜单
  if (node.nodeType !== Node.TEXT_NODE) return null
  return { node, offset }
}

/** 取词：字母/数字/CJK 连串，遇空白与标点断开，超长截断。 */
function expandToken(node: Text, offset: number): { start: number; end: number } {
  const data = node.data
  const len = data.length
  if (!len) return { start: offset, end: offset }
  const isWord = (ch: string) => /[\p{L}\p{N}_'’-]/u.test(ch)
  let idx = Math.min(Math.max(offset, 0), len - 1)
  if (!isWord(data[idx]) && idx > 0 && isWord(data[idx - 1])) idx -= 1
  let start = idx
  let end = idx + 1
  while (start > 0 && isWord(data[start - 1]) && end - start < MAX_WORD_LEN) start -= 1
  while (end < len && isWord(data[end]) && end - start < MAX_WORD_LEN) end += 1
  return { start, end }
}

function buildRange(a: Boundary, b: Boundary): Range {
  const probeA = document.createRange()
  probeA.setStart(a.node, a.offset)
  probeA.collapse(true)
  const probeB = document.createRange()
  probeB.setStart(b.node, b.offset)
  probeB.collapse(true)
  const reversed = probeA.compareBoundaryPoints(Range.START_TO_START, probeB) > 0
  const from = reversed ? b : a
  const to = reversed ? a : b
  const range = document.createRange()
  range.setStart(from.node, Math.max(0, from.offset))
  range.setEnd(to.node, Math.max(0, to.offset))
  return range
}

export interface UseTouchSelectionResult {
  sel: TouchSelection | null
  dragging: boolean
  /** 长按取词；点到的位置没有文字时返回 false（交给消息菜单） */
  selectAtPoint: (x: number, y: number) => boolean
  clear: () => void
  /** 滚动/布局变化后重算坐标（Range 跟随内容，坐标要重取） */
  refresh: () => void
  beginDrag: (which: 'start' | 'end') => (e: React.PointerEvent) => void
  moveDrag: (e: React.PointerEvent) => void
  endDrag: (e: React.PointerEvent) => void
}

export function useTouchTextSelection(
  containerRef: React.RefObject<HTMLDivElement | null>,
  enabled: boolean,
): UseTouchSelectionResult {
  const [sel, setSel] = React.useState<TouchSelection | null>(null)
  const [dragging, setDragging] = React.useState(false)
  const rangeRef = React.useRef<Range | null>(null)
  const anchorRef = React.useRef<Boundary | null>(null)
  const dragRef = React.useRef<'start' | 'end' | null>(null)
  const pointerRef = React.useRef<SelPoint | null>(null)
  const rafRef = React.useRef<number | null>(null)
  const enabledRef = React.useRef(enabled)
  React.useEffect(() => {
    enabledRef.current = enabled
  }, [enabled])

  const paint = React.useCallback((range: Range | null) => {
    const reg = getHighlightRegistry()
    if (!reg) return
    if (!range) {
      reg.delete(HIGHLIGHT_NAME)
      return
    }
    const Ctor = getHighlightCtor()
    if (!Ctor) return
    ensureHighlightStyle()
    try {
      reg.set(HIGHLIGHT_NAME, new Ctor(range.cloneRange()))
    } catch {
      /* 内核拒绝时忽略（不影响文本选择本身） */
    }
  }, [])

  const apply = React.useCallback(
    (range: Range | null) => {
      const text = range ? range.toString().replace(/\u00a0/g, ' ').trim() : ''
      if (!range || !text) {
        rangeRef.current = null
        paint(null)
        setSel(null)
        return
      }
      rangeRef.current = range
      paint(range)
      const rect = range.getBoundingClientRect()
      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 || r.height > 0)
      const first = rects[0] ?? rect
      const last = rects[rects.length - 1] ?? rect
      setSel({
        text,
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        start: { x: first.left, y: first.top },
        end: { x: last.right, y: last.bottom },
      })
    },
    [paint],
  )

  const clear = React.useCallback(() => {
    dragRef.current = null
    anchorRef.current = null
    pointerRef.current = null
    setDragging(false)
    apply(null)
  }, [apply])

  const selectAtPoint = React.useCallback(
    (x: number, y: number) => {
      const root = containerRef.current
      if (!root || !enabledRef.current) return false
      const caret = caretFromPoint(x, y, root)
      if (!caret || caret.node.nodeType !== Node.TEXT_NODE) return false
      const node = caret.node as Text
      if (!node.data.trim()) return false
      const { start, end } = expandToken(node, caret.offset)
      if (end <= start) return false
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, end)
      apply(range)
      return true
    },
    [apply, containerRef],
  )

  const refresh = React.useCallback(() => {
    const r = rangeRef.current
    if (!r) return
    apply(r.cloneRange())
  }, [apply])

  /** 拖柄期间把插入点解析成新选区。 */
  const resolveDrag = React.useCallback(() => {
    const anchor = anchorRef.current
    const p = pointerRef.current
    const root = containerRef.current
    if (!anchor || !p || !root) return
    const caret = caretFromPoint(p.x, p.y, root)
    if (!caret) return
    apply(buildRange(anchor, caret))
  }, [apply, containerRef])

  const stopAutoScroll = React.useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [])

  /** 手柄贴到容器上下边缘时连续滚动，滚完再解析一次插入点。 */
  const startAutoScroll = React.useCallback(() => {
    if (rafRef.current !== null) return
    const step = () => {
      rafRef.current = window.requestAnimationFrame(step)
      const p = pointerRef.current
      const root = containerRef.current
      if (!p || !root) return
      const box = root.getBoundingClientRect()
      let dy = 0
      if (p.y < box.top + AUTOSCROLL_EDGE) {
        dy = -Math.min(AUTOSCROLL_STEP, Math.ceil((box.top + AUTOSCROLL_EDGE - p.y) / 4 + 2))
      } else if (p.y > box.bottom - AUTOSCROLL_EDGE) {
        dy = Math.min(AUTOSCROLL_STEP, Math.ceil((p.y - (box.bottom - AUTOSCROLL_EDGE)) / 4 + 2))
      }
      if (dy === 0) return
      root.scrollTop += dy
      resolveDrag()
    }
    rafRef.current = window.requestAnimationFrame(step)
  }, [containerRef, resolveDrag])

  React.useEffect(() => stopAutoScroll, [stopAutoScroll])

  const beginDrag = React.useCallback(
    (which: 'start' | 'end') => (e: React.PointerEvent) => {
      const r = rangeRef.current
      if (!r) return
      e.preventDefault()
      e.stopPropagation()
      try {
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
      } catch {
        /* 部分内核不支持 capture，忽略 */
      }
      dragRef.current = which
      setDragging(true)
      anchorRef.current =
        which === 'start'
          ? { node: r.endContainer, offset: r.endOffset }
          : { node: r.startContainer, offset: r.startOffset }
      pointerRef.current = { x: e.clientX, y: e.clientY }
      startAutoScroll()
    },
    [startAutoScroll],
  )

  const moveDrag = React.useCallback(
    (e: React.PointerEvent) => {
      if (!dragRef.current) return
      e.preventDefault()
      pointerRef.current = { x: e.clientX, y: e.clientY }
      resolveDrag()
    },
    [resolveDrag],
  )

  const endDrag = React.useCallback(
    (e: React.PointerEvent) => {
      if (!dragRef.current) return
      e.preventDefault()
      dragRef.current = null
      setDragging(false)
      stopAutoScroll()
      pointerRef.current = null
      anchorRef.current = null
      try {
        ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
      } catch {
        /* 同上 */
      }
      try {
        navigator.vibrate?.(12)
      } catch {
        /* 无震动能力忽略 */
      }
    },
    [stopAutoScroll],
  )

  // 组件卸载 / 关闭选择时清掉高亮，避免残影
  React.useEffect(() => () => paint(null), [paint])

  // 稳定引用：调用方把返回对象放进 effect 依赖时不会每次渲染都重订阅
  return React.useMemo(
    () => ({ sel, dragging, selectAtPoint, clear, refresh, beginDrag, moveDrag, endDrag }),
    [sel, dragging, selectAtPoint, clear, refresh, beginDrag, moveDrag, endDrag],
  )
}