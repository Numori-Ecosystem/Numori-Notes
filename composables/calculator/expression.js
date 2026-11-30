// Safe arithmetic evaluator.
//
// Evaluates the numeric expression the calculator pipeline produces after its
// natural-language rewrites (e.g. "((10 / 100) * 50) + 2**3"). Only numbers and
// arithmetic/bitwise operators are accepted. Anything else (identifiers,
// strings, property access, calls, template literals) is a syntax error. Note
// text never reaches a JavaScript evaluator.
//
// Grammar, loosest binding first (mirrors JavaScript precedence):
//   or      := xor ('|' xor)*
//   xor     := and ('^' and)*
//   and     := shift ('&' shift)*
//   shift   := add (('<<' | '>>' | '>>>') add)*
//   add     := mul (('+' | '-') mul)*
//   mul     := unary (('*' | '/' | '%') unary)*
//   unary   := ('-' | '+' | '~') unary | power
//   power   := primary ('**' unary)?          (right-associative)
//   primary := number | '(' or ')'
//
// Unlike JavaScript, "-2**2" is allowed and means -(2**2) = -4, the usual math
// convention. Numbers with a leading zero ("010") are decimal, not legacy octal.

export class ExpressionError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ExpressionError'
  }
}

// Tokens: { type: 'num', value: number } | { type: 'op', value: string }

// Longest operators first so "**" wins over "*" and ">>>" over ">>".
const OPERATORS = ['>>>', '**', '<<', '>>', '+', '-', '*', '/', '%', '^', '&', '|', '~', '(', ')']

// Guards against pathological input. Real note lines are far below both.
const MAX_LENGTH = 10_000
const MAX_DEPTH = 200

// Hex, binary, octal, decimal with optional exponent. "_" separators between
// digits ("1_000") are accepted, as the previous JavaScript-based evaluator did.
const DIGITS = String.raw`\d(?:_?\d)*`
const NUMBER_RE = new RegExp(
  String.raw`0[xX][0-9a-fA-F](?:_?[0-9a-fA-F])*|0[bB][01](?:_?[01])*|0[oO][0-7](?:_?[0-7])*` +
    String.raw`|(?:${DIGITS}(?:\.(?:${DIGITS})?)?|\.${DIGITS})(?:[eE][+-]?${DIGITS})?`,
  'y',
)

const parseNumberLiteral = (raw) => {
  const text = raw.replace(/_/g, '')
  const prefix = text.slice(0, 2).toLowerCase()
  if (prefix === '0x') return parseInt(text.slice(2), 16)
  if (prefix === '0b') return parseInt(text.slice(2), 2)
  if (prefix === '0o') return parseInt(text.slice(2), 8)
  return parseFloat(text)
}

export const tokenize = (input) => {
  const tokens = []
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    NUMBER_RE.lastIndex = i
    const numMatch = NUMBER_RE.exec(input)
    if (numMatch) {
      tokens.push({ type: 'num', value: parseNumberLiteral(numMatch[0]) })
      i += numMatch[0].length
      // A number directly followed by a letter, "_" or "." ("2e", "0x1g", "1.2.3")
      // is malformed.
      if (i < input.length && /[\w.]/.test(input[i])) {
        throw new ExpressionError(`Unexpected character "${input[i]}"`)
      }
      continue
    }
    const op = OPERATORS.find((o) => input.startsWith(o, i))
    if (op) {
      tokens.push({ type: 'op', value: op })
      i += op.length
      continue
    }
    throw new ExpressionError(`Unexpected character "${ch}"`)
  }
  return tokens
}

class Parser {
  pos = 0
  depth = 0

  constructor(tokens) {
    this.tokens = tokens
  }

  parse() {
    if (this.tokens.length === 0) throw new ExpressionError('Empty expression')
    const value = this.or()
    if (this.pos < this.tokens.length) throw new ExpressionError('Unexpected token')
    return value
  }

  peekOp() {
    const t = this.tokens[this.pos]
    return t && t.type === 'op' ? t.value : null
  }

  binary(next, ops) {
    let left = next()
    for (let op = this.peekOp(); op !== null && op in ops; op = this.peekOp()) {
      this.pos++
      left = ops[op](left, next())
    }
    return left
  }

  or = () => this.binary(this.xor, { '|': (a, b) => a | b })
  xor = () => this.binary(this.and, { '^': (a, b) => a ^ b })
  and = () => this.binary(this.shift, { '&': (a, b) => a & b })
  shift = () =>
    this.binary(this.add, {
      '<<': (a, b) => a << b,
      '>>': (a, b) => a >> b,
      '>>>': (a, b) => a >>> b,
    })
  add = () => this.binary(this.mul, { '+': (a, b) => a + b, '-': (a, b) => a - b })
  mul = () =>
    this.binary(this.unary, {
      '*': (a, b) => a * b,
      '/': (a, b) => a / b,
      '%': (a, b) => a % b,
    })

  unary = () => {
    const op = this.peekOp()
    if (op === '-' || op === '+' || op === '~') {
      this.pos++
      const operand = this.nested(this.unary)
      if (op === '-') return -operand
      if (op === '~') return ~operand
      return operand
    }
    return this.power()
  }

  power = () => {
    const base = this.primary()
    if (this.peekOp() === '**') {
      this.pos++
      return base ** this.nested(this.unary)
    }
    return base
  }

  primary = () => {
    const t = this.tokens[this.pos]
    if (!t) throw new ExpressionError('Unexpected end of expression')
    if (t.type === 'num') {
      this.pos++
      return t.value
    }
    if (t.value === '(') {
      this.pos++
      const value = this.nested(this.or)
      if (this.peekOp() !== ')') throw new ExpressionError('Missing ")"')
      this.pos++
      return value
    }
    throw new ExpressionError(`Unexpected "${t.value}"`)
  }

  nested(fn) {
    if (++this.depth > MAX_DEPTH) throw new ExpressionError('Expression too deeply nested')
    try {
      return fn()
    } finally {
      this.depth--
    }
  }
}

/** Evaluate an arithmetic expression. Throws ExpressionError on invalid input. */
export const evaluateArithmetic = (input) => {
  if (input.length > MAX_LENGTH) throw new ExpressionError('Expression too long')
  return new Parser(tokenize(input)).parse()
}
