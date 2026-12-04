/// <reference types="bun-types" />
// 富表格双向转换：编辑器保存时 serialize，重新打开时 parse。
// round-trip 一坏，用户的表格就会被悄悄改写成另一种格式（甚至丢合并单元格）。
import { describe, expect, test } from 'bun:test'
import {
  cellKey,
  defaultAligns,
  expandSel,
  hasComplexSpans,
  isNumericCol,
  parseCellKey,
  parseMarkdownTable,
  parseRichTable,
  selRect,
  serializeRichAsMarkdown,
  serializeRichTable,
  uniformSpans,
} from '@/components/recitation/media-table'

const SRC = ['| 名 | 值 |', '| --- | ---: |', '| 甲 | 1 |', '| 乙 | 2 |'].join('\n')

describe('parseMarkdownTable', () => {
  test('解析表头、数据行与对齐', () => {
    const g = parseMarkdownTable(SRC)!
    expect(g).not.toBeNull()
    expect(g.head).toEqual(['名', '值'])
    expect(g.rows).toEqual([
      ['甲', '1'],
      ['乙', '2'],
    ])
    expect(g.aligns).toEqual(['left', 'right'])
    expect(g.headerRow).toBe(true)
    expect(hasComplexSpans(g)).toBe(false)
  })

  test('不是表格返回 null', () => {
    expect(parseMarkdownTable('普通文字')).toBeNull()
    expect(parseMarkdownTable('')).toBeNull()
  })
})

describe('serializeRichAsMarkdown', () => {
  test('parse → serialize 保持原样（round-trip）', () => {
    const g = parseMarkdownTable(SRC)!
    expect(serializeRichAsMarkdown(g)).toBe(SRC)
  })

  test('再 parse 一次结构不变（幂等）', () => {
    const once = serializeRichAsMarkdown(parseMarkdownTable(SRC)!)
    const twice = serializeRichAsMarkdown(parseMarkdownTable(once)!)
    expect(twice).toBe(once)
  })

  test('居中对齐序列化为 :---:', () => {
    const g = parseMarkdownTable('| a |\n| :---: |\n| 1 |')!
    expect(serializeRichAsMarkdown(g)).toContain(':---:')
  })
})

describe('HTML 表格', () => {
  test('含合并单元格的网格走 HTML 输出（<thead>/colspan 保留）', () => {
    const g = parseRichTable(SRC)!
    g.spans[0][0] = { colspan: 2, rowspan: 1 }
    g.spans[0][1] = null
    expect(hasComplexSpans(g)).toBe(true)
    const out = serializeRichTable(g)
    expect(out.startsWith('<table>')).toBe(true)
    expect(out).toContain('<thead>')
    expect(out).toContain('colspan="2"')
  })

  test('无表头时输出 HTML，且首行变成 <td>', () => {
    const g = { ...parseRichTable(SRC)!, headerRow: false }
    const out = serializeRichTable(g)
    expect(out).toContain('<td>')
    expect(out).not.toContain('<thead>')
  })

  test('无合并的表头表格序列化为 Markdown', () => {
    const g = parseRichTable(SRC)!
    expect(serializeRichTable(g).startsWith('|')).toBe(true)
  })
})

describe('单元格选中工具', () => {
  test('key 编解码', () => {
    expect(cellKey(2, 3)).toBe('2,3')
    expect(parseCellKey('2,3')).toEqual([2, 3])
    expect(parseCellKey('x,y')).toBeNull()
  })

  test('选中集合 → 矩形包络', () => {
    const sel = new Set(['0,0', '2,1', '1,3'])
    expect(expandSel(sel).length).toBe(3)
    expect(selRect(sel)).toEqual({ r0: 0, r1: 2, c0: 0, c1: 3 })
    expect(selRect(new Set())).toBeNull()
  })
})

describe('网格基础工具', () => {
  test('uniformSpans 生成 1×1 矩阵且互不共享引用', () => {
    const s = uniformSpans(2, 3)
    expect(s.length).toBe(2)
    expect(s[0].length).toBe(3)
    expect(s[0][0]).toEqual({ colspan: 1, rowspan: 1 })
    s[0][0]!.colspan = 2
    expect(s[0][1]!.colspan).toBe(1)
  })

  test('defaultAligns 全为 left', () => {
    expect(defaultAligns(3)).toEqual(['left', 'left', 'left'])
  })

  test('isNumericCol 判定：纯数字/带千分位/百分号为数字列', () => {
    expect(isNumericCol(['1', '2,000', '50%'])).toBe(true)
    expect(isNumericCol(['甲', '乙'])).toBe(false)
    expect(isNumericCol(['', ' '])).toBe(false)
  })
})