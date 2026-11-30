// Parser: tokens → syntax tree. Precedence, loosest first:
//
//   conversion   x in km, x to EUR, x as hex, x as a % of y
//   |            bitwise or
//   xor
//   &
//   << >> >>>
//   + -          plus, and, with, minus, subtract, without
//   * / mod      times, mul, multiplied by, divide (by); "5% of/on/off x",
//                "5% of what is x"; implicit multiplication "2 pi", "6 (3)", "3 x"
//   unary        - + ~
//   ^ **         right-associative; -2^2 is -4
//   postfix      5%, 5 km, 30 EUR, 30€, compound "1 meter 20 cm"
//   primary      numbers, $30, (…), functions, variables, keywords
//
// Word operators only act as operators where an operator is expected, so
// "and" or "e" inside a name or label text is never rewritten.
import { getVariable } from './context'
import { resolveCurrency } from './currency'
import { lookupUnit } from './units'

export class ParseError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ParseError'
  }
}

export const FUNCTIONS = new Set([
  'sqrt',
  'cbrt',
  'abs',
  'log',
  'ln',
  'fact',
  'round',
  'ceil',
  'floor',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'sin',
  'cos',
  'tan',
  'fromunix',
])

export const CONSTANTS = new Set(['pi', 'π', 'e', 'tau', 'phi'])

export const DATE_WORDS = new Set(['now', 'time', 'today', 'yesterday', 'tomorrow'])
export const RELATIVE_PERIODS = new Set(['week', 'month', 'year'])
export const AGGREGATES = { sum: 'sum', total: 'sum', sub: 'sub', average: 'avg', avg: 'avg' }
export const FORMATS = {
  hex: 'hex',
  hexadecimal: 'hex',
  bin: 'bin',
  binary: 'bin',
  oct: 'oct',
  octal: 'oct',
  sci: 'sci',
  scientific: 'sci',
}

// Words with a grammatical role. They never stand for a variable or currency.
export const KEYWORDS = new Set([
  'in',
  'to',
  'as',
  'of',
  'on',
  'off',
  'what',
  'is',
  'plus',
  'and',
  'with',
  'minus',
  'subtract',
  'without',
  'times',
  'mul',
  'multiplied',
  'by',
  'divide',
  'mod',
  'xor',
  'checked',
  'unchecked',
])

const MAX_DEPTH = 200

const INCH = lookupUnit('inch')

/**
 * Parse tokens into a syntax tree.
 *
 * @param {object[]} tokens from tokenize()
 * @param {object} ctx evaluation context; variable names decide how some words parse
 */
export const parse = (tokens, ctx) => new Parser(tokens, ctx).parse()

class Parser {
  pos = 0
  depth = 0

  constructor(tokens, ctx) {
    this.tokens = tokens
    this.ctx = ctx
  }

  parse() {
    if (this.tokens.length === 0) throw new ParseError('Empty expression')
    const node = this.conversion()
    if (this.pos < this.tokens.length) throw new ParseError('Unexpected token')
    return node
  }

  // ---- Token helpers ----

  peek(offset = 0) {
    return this.tokens[this.pos + offset]
  }

  isOp(text, offset = 0) {
    const t = this.peek(offset)
    return t?.type === 'op' && t.text === text
  }

  isWord(text, offset = 0) {
    const t = this.peek(offset)
    return t?.type === 'word' && t.text.toLowerCase() === text
  }

  wordAt(offset = 0) {
    const t = this.peek(offset)
    return t?.type === 'word' ? t.text.toLowerCase() : null
  }

  expectOp(text) {
    if (!this.isOp(text)) throw new ParseError(`Expected "${text}"`)
    this.pos++
  }

  nested(fn) {
    if (++this.depth > MAX_DEPTH) throw new ParseError('Expression too deeply nested')
    try {
      return fn()
    } finally {
      this.depth--
    }
  }

  isVariable(name) {
    return getVariable(this.ctx, name) !== undefined
  }

  // ---- Grammar ----

  conversion() {
    let node = this.bitOr()
    for (;;) {
      const w = this.wordAt()
      if (w !== 'in' && w !== 'to' && w !== 'as') return node
      // "x as a % of y", "x as a % on y", "x as a % off y"
      if (w === 'as' && this.isWord('a', 1) && this.isOp('%', 2)) {
        const rel = this.wordAt(3)
        if (rel !== 'of' && rel !== 'on' && rel !== 'off')
          throw new ParseError('Expected of/on/off')
        this.pos += 4
        node = { t: 'asPercent', rel, left: node, right: this.bitOr() }
        continue
      }
      this.pos++
      const target = this.target()
      // "12 in cm": a bare number converted to a length can only mean inches
      if (
        w === 'in' &&
        node.t === 'num' &&
        target.kind === 'unit' &&
        target.unit.cat === 'length'
      ) {
        node = { t: 'withUnit', node, unit: INCH, name: 'in' }
      }
      node = { t: 'convert', node, target }
    }
  }

  target() {
    const t = this.peek()
    if (!t) throw new ParseError('Missing conversion target')
    this.pos++
    if (t.type === 'unit') return { kind: 'unit', unit: t.unit, name: t.name }
    if (t.type === 'sym') return { kind: 'currency', code: t.code }
    if (t.type === 'word') {
      const format = FORMATS[t.text.toLowerCase()]
      if (format) return { kind: 'format', format }
      const code = resolveCurrency(t.text)
      if (this.ctx.rates[code]) return { kind: 'currency', code }
    }
    throw new ParseError('Unknown conversion target')
  }

  binaryLevel(next, ops) {
    let left = next()
    for (;;) {
      const t = this.peek()
      const op =
        t?.type === 'op' ? ops[t.text] : t?.type === 'word' ? ops[t.text.toLowerCase()] : null
      if (!op) return left
      this.pos++
      left = { t: 'binary', op, left, right: next() }
    }
  }

  bitOr = () => this.binaryLevel(this.bitXor, { '|': '|' })
  bitXor = () => this.binaryLevel(this.bitAnd, { xor: 'xor' })
  bitAnd = () => this.binaryLevel(this.shift, { '&': '&' })
  shift = () => this.binaryLevel(this.additive, { '<<': '<<', '>>': '>>', '>>>': '>>>' })
  additive = () =>
    this.binaryLevel(this.multiplicative, {
      '+': '+',
      '-': '-',
      plus: '+',
      and: '+',
      with: '+',
      minus: '-',
      subtract: '-',
      without: '-',
    })

  multiplicative = () => {
    let left = this.unary()
    for (;;) {
      const w = this.wordAt()
      let op
      if (this.isOp('*') || w === 'times' || w === 'mul') {
        this.pos++
        op = '*'
      } else if (w === 'multiplied' && this.isWord('by', 1)) {
        this.pos += 2
        op = '*'
      } else if (this.isOp('/')) {
        this.pos++
        op = '/'
      } else if (w === 'divide') {
        this.pos += this.isWord('by', 1) ? 2 : 1
        op = '/'
      } else if (w === 'mod') {
        this.pos++
        op = 'mod'
      } else if (w === 'of' || w === 'on' || w === 'off') {
        this.pos++
        // "5% of what is 6" → the whole that 6 is 5% of
        if (this.isWord('what') && this.isWord('is', 1)) {
          this.pos += 2
          left = { t: 'percentWhole', rel: w, percent: left, right: this.unary() }
        } else {
          left = { t: 'percentOf', rel: w, percent: left, right: this.unary() }
        }
        continue
      } else if (this.startsImplicitOperand()) {
        op = '*'
      } else {
        return left
      }
      left = { t: 'binary', op, left, right: this.unary() }
    }
  }

  // "2 pi", "6 (3)", "3 x", "2sqrt(4)". Never a number: "2 3" is an error.
  startsImplicitOperand() {
    const t = this.peek()
    if (!t) return false
    if (t.type === 'op') return t.text === '('
    if (t.type !== 'word') return false
    const w = t.text.toLowerCase()
    if (KEYWORDS.has(w)) return false
    if (FUNCTIONS.has(w) && this.isOp('(', 1)) return true
    return this.isVariable(t.text) || CONSTANTS.has(w) || w === 'prev'
  }

  unary = () => {
    const t = this.peek()
    if (t?.type === 'op' && (t.text === '-' || t.text === '+' || t.text === '~')) {
      this.pos++
      const node = this.nested(this.unary)
      return { t: 'unary', op: t.text, node }
    }
    return this.power()
  }

  power() {
    const base = this.postfix()
    if (this.isOp('^') || this.isOp('**')) {
      this.pos++
      return { t: 'binary', op: '^', left: base, right: this.nested(this.unary) }
    }
    return base
  }

  postfix() {
    let node = this.primary()
    for (;;) {
      const t = this.peek()
      if (!t) return node
      if (t.type === 'op' && t.text === '%') {
        this.pos++
        node = { t: 'percent', node }
      } else if (t.type === 'unit' || (node.t === 'num' && this.isInchAt(0))) {
        const unit = t.type === 'unit' ? t.unit : INCH
        this.pos++
        node = { t: 'withUnit', node, unit, name: t.type === 'unit' ? t.name : 'in' }
        node = this.compound(node)
      } else if (t.type === 'sym') {
        this.pos++
        node = { t: 'withCurrency', node, code: t.code }
      } else if (t.type === 'word' && this.isCurrencyWord(t.text)) {
        this.pos++
        node = { t: 'withCurrency', node, code: resolveCurrency(t.text) }
      } else {
        return node
      }
    }
  }

  isCurrencyWord(text) {
    if (KEYWORDS.has(text.toLowerCase()) || this.isVariable(text)) return false
    return Boolean(this.ctx.rates[resolveCurrency(text)])
  }

  // "in" right after a number is inches when no conversion target follows it:
  // "12 in", "5 ft 11 in", "5 ft 11 in in cm", but "12 in cm" is a conversion.
  isInchAt(offset) {
    if (!this.isWord('in', offset)) return false
    const next = this.peek(offset + 1)
    if (!next) return true
    if (next.type === 'op') return next.text !== '('
    return next.type === 'word' && ['in', 'to', 'as'].includes(next.text.toLowerCase())
  }

  // "1 meter 20 cm", "5 ft 3 inches": quantities of one kind written side by side
  compound(first) {
    const parts = [first]
    const cat = first.unit.cat
    for (;;) {
      if (this.peek()?.type !== 'num' || cat === 'temperature') break
      const next = this.peek(1)
      let unit
      let name
      if (next?.type === 'unit' && next.unit.cat === cat) {
        unit = next.unit
        name = next.name
      } else if (cat === 'length' && this.isInchAt(1)) {
        unit = INCH
        name = 'in'
      } else {
        break
      }
      parts.push({ t: 'withUnit', node: { t: 'num', value: this.peek().value }, unit, name })
      this.pos += 2
    }
    return parts.length === 1 ? first : { t: 'compound', parts }
  }

  primary() {
    const t = this.peek()
    if (!t) throw new ParseError('Unexpected end of expression')

    if (t.type === 'num') {
      this.pos++
      return { t: 'num', value: t.value, scaled: t.scaled }
    }

    if (t.type === 'date') {
      this.pos++
      return { t: 'dateLiteral', parts: t.parts, iso: t.iso }
    }

    if (t.type === 'sym') {
      // "$30", "€1.5M"
      this.pos++
      const amount = this.peek()
      if (amount?.type !== 'num')
        throw new ParseError('Expected an amount after the currency symbol')
      this.pos++
      return { t: 'withCurrency', node: { t: 'num', value: amount.value }, code: t.code }
    }

    if (t.type === 'op' && t.text === '(') {
      this.pos++
      const node = this.nested(() => this.conversion())
      this.expectOp(')')
      return { t: 'group', node }
    }

    if (t.type === 'unit') {
      // A word that names a unit is still usable as a variable: "years = 3", "x ^ years"
      if (this.isVariable(t.name)) {
        this.pos++
        return { t: 'ident', name: t.name }
      }
      throw new ParseError(`"${t.name}" needs an amount`)
    }

    if (t.type === 'word') return this.wordPrimary(t.text)

    throw new ParseError(`Unexpected "${t.text}"`)
  }

  wordPrimary(text) {
    const w = text.toLowerCase()

    // Functions: "sqrt(16)", "root 3 (27)", "log 2 (8)"
    if (FUNCTIONS.has(w) && this.isOp('(', 1)) {
      this.pos++
      return { t: 'call', fn: w, arg: this.callArgument() }
    }
    if ((w === 'root' || w === 'log') && this.peek(1)?.type === 'num' && this.isOp('(', 2)) {
      const base = this.peek(1).value
      this.pos += 2
      return { t: 'call', fn: w === 'root' ? 'root' : 'logBase', base, arg: this.callArgument() }
    }

    if (this.isVariable(text)) {
      this.pos++
      return { t: 'ident', name: text }
    }

    // "next week", "last month"
    if (w === 'next' || w === 'last') {
      const period = this.peek(1)
      const periodName =
        period?.type === 'unit' || period?.type === 'word' ? (period.name ?? period.text) : ''
      if (RELATIVE_PERIODS.has(periodName.toLowerCase())) {
        this.pos += 2
        return { t: 'date', keyword: `${w} ${periodName.toLowerCase()}` }
      }
    }
    if (DATE_WORDS.has(w)) {
      this.pos++
      return { t: 'date', keyword: w }
    }

    // "sum", "sum checked", "sub unchecked", "total", "average", "avg"
    const aggregate = AGGREGATES[w]
    if (aggregate) {
      this.pos++
      let filter = null
      if (aggregate !== 'avg') {
        const next = this.wordAt()
        if (next === 'checked' || next === 'unchecked') {
          filter = next
          this.pos++
        }
      }
      return { t: 'aggregate', op: aggregate, filter }
    }

    if (KEYWORDS.has(w)) throw new ParseError(`Unexpected "${text}"`)
    this.pos++
    return { t: 'ident', name: text }
  }

  callArgument() {
    this.expectOp('(')
    const arg = this.nested(() => this.conversion())
    this.expectOp(')')
    return arg
  }
}
