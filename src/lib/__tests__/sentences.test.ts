/// <reference types="bun-types" />
// 断句与标记剥离：朗读 / 耳返 / 摹写 / 轮盘抽背都依赖这两个函数，
// 出错不会报错，只会「读错句子」，所以必须有回归测试。
import { describe, expect, test } from 'bun:test'
import { splitSentences, stripMarkup } from '@/lib/sentences'

describe('stripMarkup', () => {
  test('代码块整块移除（不能被朗读源码）', () => {
    expect(stripMarkup('前文\n```js\nconst a = 1\n```\n后文')).toBe('前文\n \n后文')
  })

  test('图片移除、链接保留文字', () => {
    expect(stripMarkup('看图 ![x](http://a/b.png) 点[这里](http://c)')).toBe('看图  点这里')
  })

  test('表格分隔行删除、数据行转逗号连接', () => {
    const md = '| 名 | 值 |\n| --- | --- |\n| 甲 | 1 |'
    expect(stripMarkup(md)).toBe('名，值\n\n甲，1')
  })

  test('挖空 {{}} 与高亮 == == 还原成文字', () => {
    expect(stripMarkup('春眠{{不觉晓}}，==处处==闻啼鸟')).toBe('春眠不觉晓，处处闻啼鸟')
  })

  test('标题 / 引用 / 列表标记去掉', () => {
    expect(stripMarkup('# 标题\n> 引用\n- 项一\n1. 项二')).toBe('标题\n引用\n项一\n项二')
  })

  test('公式保留内容、去掉美元符', () => {
    expect(stripMarkup('质能方程 $E=mc^2$ 与 $$a+b$$')).toBe('质能方程 E=mc^2 与 a+b')
  })

  test('加粗 / 斜体 / 删除线 / 行内代码', () => {
    expect(stripMarkup('**粗** *斜* ~~删~~ `code`')).toBe('粗 斜 删 code')
  })

  test('null / undefined 容错', () => {
    expect(stripMarkup(null as unknown as string)).toBe('')
    expect(stripMarkup(undefined as unknown as string)).toBe('')
  })
})

describe('splitSentences', () => {
  test('按中文标点切句，标点跟着前一句', () => {
    expect(splitSentences('春眠不觉晓。处处闻啼鸟！夜来风雨声？')).toEqual([
      '春眠不觉晓。',
      '处处闻啼鸟！',
      '夜来风雨声？',
    ])
  })

  test('换行也算断句', () => {
    expect(splitSentences('第一行\n第二行')).toEqual(['第一行', '第二行'])
  })

  test('英文感叹/问号断句（句点不断，避免切开小数与缩写）', () => {
    expect(splitSentences('Hi! How are you?')).toEqual(['Hi!', 'How are you?'])
    expect(splitSentences('版本 2.12.0 已发布')).toEqual(['版本 2.12.0 已发布'])
  })

  test('超长无标点段落按 60 字兜底切分（避免整段一口气读）', () => {
    const long = '啊'.repeat(150)
    const out = splitSentences(long)
    expect(out.length).toBeGreaterThan(1)
    expect(out.join('')).toBe(long)
  })

  test('空内容返回空数组', () => {
    expect(splitSentences('   ')).toEqual([])
  })

  test('富文本先剥标记再断句', () => {
    expect(splitSentences('**第一句。**第二句。')).toEqual(['第一句。', '第二句。'])
  })
})