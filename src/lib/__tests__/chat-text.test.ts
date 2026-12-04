/// <reference types="bun-types" />
// <thinking> 剥离：复制 / 导出必须干净，思考过程不能落到剪贴板。
import { describe, expect, test } from 'bun:test'
import { splitThinking, stripThinkingForCopy } from '@/lib/chat-text'

describe('splitThinking', () => {
  test('闭合块被拆出，正文去掉思考', () => {
    const raw = '<thinking>先回忆原文</thinking>答案是「春眠不觉晓」。'
    expect(splitThinking(raw)).toEqual({
      thinking: '先回忆原文',
      body: '答案是「春眠不觉晓」。',
    })
  })

  test('未闭合（流式输出中断）也能拆', () => {
    const raw = '正文在此。<thinking>想到一半'
    expect(splitThinking(raw)).toEqual({ thinking: '想到一半', body: '正文在此。' })
  })

  test('没有思考块时原样返回', () => {
    const raw = '就是一段普通回答'
    expect(splitThinking(raw)).toEqual({ thinking: '', body: raw })
  })

  test('大小写不敏感，多个块取第一个', () => {
    const raw = '<THINKING>a</THINKING>正文<thinking>b</thinking>'
    const r = splitThinking(raw)
    expect(r.thinking).toBe('a')
    expect(r.body).toContain('正文')
  })
})

describe('stripThinkingForCopy', () => {
  test('复制内容不含思考块、不含标签', () => {
    const raw = '<thinking>内部推理</thinking>\n\n最终答案。'
    const copy = stripThinkingForCopy(raw)
    expect(copy).toBe('最终答案。')
    expect(copy).not.toContain('thinking')
    expect(copy).not.toContain('内部推理')
  })

  test('首尾空白被清掉', () => {
    expect(stripThinkingForCopy('  答案  ')).toBe('答案')
  })

  test('空串安全', () => {
    expect(stripThinkingForCopy('')).toBe('')
  })
})