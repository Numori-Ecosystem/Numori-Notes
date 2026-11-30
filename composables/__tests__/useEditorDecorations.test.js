/**
 * Tests for result decorations: numbers taken from text are marked, and the
 * lines a sum used are highlighted while the cursor is on the sum.
 */
import { describe, it, expect } from 'vitest'
import { EditorState } from '@codemirror/state'
import { buildInlineDecorations, buildSumSourceDecorations } from '../useEditorDecorations'
import { evaluateLines } from '../calculator/engine'

const viewFor = (lines) => ({ state: EditorState.create({ doc: lines.join('\n') }) })

const collect = (decos) => {
  const found = []
  decos.between(0, Number.MAX_SAFE_INTEGER, (from, _to, value) => {
    found.push({ from, spec: value.spec })
  })
  return found
}

describe('inline results', () => {
  const lines = ['Room 101', 'Rent: 900', '900 + 20', 'sum']
  const view = viewFor(lines)
  const widgets = collect(
    buildInlineDecorations(view, { showInline: true, displayLines: evaluateLines(lines) }),
  ).map((d) => d.spec.widget)

  it('marks numbers taken from text, with an explanation', () => {
    const room = widgets.find((w) => w.text === '= 101')
    expect(room.className).toBe('numori-inline-result numori-inline-result-text')
    expect(room.title).toMatch(/quotes/)
  })

  it('leaves calculated results as they are', () => {
    const calc = widgets.find((w) => w.text === '= 920')
    expect(calc.className).toBe('numori-inline-result')
    expect(calc.title).toBe('')
  })
})

describe('sum sources', () => {
  const lines = ['Rent 900', '', 'Food 200', 'Fun 50', 'sum', '10']
  const view = viewFor(lines)
  const displayLines = evaluateLines(lines)
  const lineStarts = (decos) => collect(decos).map((d) => view.state.doc.lineAt(d.from).number)

  it('highlights the lines the sum on the cursor line used', () => {
    const decos = buildSumSourceDecorations(view, { displayLines, cursorLine: 4 })
    expect(lineStarts(decos)).toEqual([3, 4])
    expect(collect(decos)[0].spec.class).toBe('numori-sum-source')
  })

  it('highlights nothing elsewhere', () => {
    expect(collect(buildSumSourceDecorations(view, { displayLines, cursorLine: 5 }))).toEqual([])
    expect(collect(buildSumSourceDecorations(view, { displayLines, cursorLine: 0 }))).toEqual([])
  })
})
