'use client'

// 触屏自研选区引擎（对话页 / 任意富文本容器通用）。
//
// 为什么不用系统选区：安卓/iOS 的原生长按选区手柄又小又漂，长按还会弹系统菜单，
// 和自定义浮层抢事件——这正是「两个块重复、都点不动」的根因。
// 这里改为：容器关掉系统选择 → 长按自己算起始词 → 泪滴手柄自由拉伸 →
// 用「选区矩形 + 绝对定位色块」画高亮（不改 DOM，也不依赖 CSS Custom Highlight）。
//
// 能力：
//   • 长按取词（中英混排按「字母/数字/CJK 连串」取，最长 24 字）
//   • 两端泪滴手柄自由拉伸/收缩，拖到容器上下边缘自动滚动续选
//   • 选区随容器滚动实时跟随（Range 是活的，只重算坐标）
//   • 松手回调整段文本、首尾坐标与高亮矩形，供浮层/高亮层定位
//   • 不依赖 CSS Custom Highlight：旧内核（iOS < 17.2、部分安卓 WebView）同样可用

import * as React from 'react'

export interface SelPoint {
  x: number
  y: number
}

/** 选区在视口上覆盖的矩形（自绘高亮层用；不依赖 CSS Custom Highlight）。 */
export interface SelRect {
  left: number
  top: number
  width: number
  height: number
}

export interface TouchSelection {
  /** 选中文本（已 trim） */
  text: string
  /** 选区所在消息的 data-mid（用于把高亮写回该条消息）。 */
  mid?: string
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

/** 手柄拖到容器上下边缘多少 px 内开始自动滚动 */
const AUTOSCROLL_EDGE = 72
const AUTOSCROLL_STEP = 14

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
  // 落在元素节点（空白/内边距/图片）上：先试着在它内部找最近的可选文字，
  // 找不到再视为没点中文字（交给消息菜单）。
  if (node.nodeType !== Node.TEXT_NODE) {
    const el = node as Element
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let t = walker.nextNode() as Text | null
    while (t && !t.data.trim()) t = walker.nextNode() as Text | null
    if (!t) return null
    return { node: t, offset: 0 }
  }
  // 插入点越界（点到文本行右侧空白）时钳到文本末尾，避免选区跳到下一行
  const textLen = (node as Text).data.length
  return { node, offset: Math.min(Math.max(offset, 0), textLen) }
}

/** 取词：字母/数字/CJK 连串，遇空白与标点断开，长度不设上限。 */
function expandToken(node: Text, offset: number): { start: number; end: number } {
  const data = node.data
  const len = data.length
  if (!len) return { start: offset, end: offset }
  const isWord = (ch: string) => /[\p{L}\p{N}_'’-]/u.test(ch)
  let idx = Math.min(Math.max(offset, 0), len - 1)
  if (!isWord(data[idx]) && idx > 0 && isWord(data[idx - 1])) idx -= 1
  let start = idx
  let end = idx + 1
  while (start > 0 && isWord(data[start - 1])) start -= 1
  while (end < len && isWord(data[end])) end += 1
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
  /** 高亮矩形（视口坐标，随滚动/拖柄实时更新） */
  rects: SelRect[]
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
  const [rects, setRects] = React.useState<SelRect[]>([])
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

  const apply = React.useCallback(
    (range: Range | null) => {
      const text = range ? range.toString().replace(/\u00a0/g, ' ').trim() : ''
      if (!range || !text) {
        rangeRef.current = null
        setSel(null)
        setRects([])
        return
      }
      rangeRef.current = range
      const rect = range.getBoundingClientRect()
      const clientRects = Array.from(range.getClientRects()).filter(
        (r) => r.width > 0 && r.height > 0,
      )
      setRects(
        clientRects.map((r) => ({
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
        })),
      )
      const rects = clientRects.length ? clientRects : [rect]
      const first = rects[0] ?? rect
      const last = rects[rects.length - 1] ?? rect
      // 手柄锚点限制在视口内（长文本贴边时不会跑出屏幕/超出文字行）
      const clampX = (v: number) =>
        Math.min(Math.max(v, 10), Math.max(10, window.innerWidth - 10))
      const selEl =
        range.startContainer instanceof Element
          ? range.startContainer
          : range.startContainer.parentElement
      const mid = selEl?.closest('[data-mid]')?.getAttribute('data-mid') || undefined
      setSel({
        text,
        mid,
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        start: { x: clampX(first.left), y: first.top },
        end: { x: clampX(last.right), y: last.bottom },
      })
    },
    [],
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

  /** 拖柄时的重排帧：每帧最多解析一次插入点，避免每次 pointermove 都 setState 卡顿。 */
  const dragRafRef = React.useRef<number | null>(null)
  const moveDrag = React.useCallback(
    (e: React.PointerEvent) => {
      if (!dragRef.current) return
      e.preventDefault()
      pointerRef.current = { x: e.clientX, y: e.clientY }
      if (dragRafRef.current !== null) return
      dragRafRef.current = window.requestAnimationFrame(() => {
        dragRafRef.current = null
        resolveDrag()
      })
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
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current)
        dragRafRef.current = null
      }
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

  // 稳定引用：调用方把返回对象放进 effect 依赖时不会每次渲染都重订阅
  return React.useMemo(
    () => ({ sel, rects, dragging, selectAtPoint, clear, refresh, beginDrag, moveDrag, endDrag }),
    [sel, rects, dragging, selectAtPoint, clear, refresh, beginDrag, moveDrag, endDrag],
  )
}