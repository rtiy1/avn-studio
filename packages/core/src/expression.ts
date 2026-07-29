/**
 * 条件表达式求值器（禁止 eval，手写 tokenizer + 递归下降 parser）。
 *
 * 支持语法：
 *   - 字面量：数字（含小数/一元负号）、字符串（'…' / "…"）、true / false
 *   - 变量：标识符，允许点号与下划线，如 affection.yuki
 *   - 比较：== != > >= < <=
 *   - 逻辑：&& || !，可用括号分组
 *
 * 示例："affection.yuki >= 5 && !metRin || route == 'yuki'"
 *
 * 注意：本文件被 packages/player/src/expr.ts 以源码共享方式镜像
 * （player 需保持零运行时依赖；该镜像文件由项目作者以 MIT 双许可提供）。
 * 修改本文件时必须同步修改镜像。
 */

export type ExprValue = number | boolean | string;
export type ExprVars = Record<string, unknown>;

export class ExprError extends Error {
  constructor(message: string, public readonly expr: string) {
    super(`${message} in expression: ${JSON.stringify(expr)}`);
    this.name = 'ExprError';
  }
}

// ---------- Tokenizer ----------

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'str'; value: string }
  | { kind: 'ident'; value: string }
  | { kind: 'bool'; value: boolean }
  | { kind: 'op'; value: string } // && || ! == != > >= < <= ( )
  ;

const TWO_CHAR_OPS = ['&&', '||', '==', '!=', '>=', '<='];
const ONE_CHAR_OPS = ['!', '>', '<', '(', ')'];

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (TWO_CHAR_OPS.includes(two)) {
      tokens.push({ kind: 'op', value: two });
      i += 2;
      continue;
    }
    if (ONE_CHAR_OPS.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      let s = '';
      while (j < expr.length && expr[j] !== quote) {
        if (expr[j] === '\\' && j + 1 < expr.length) {
          s += expr[j + 1];
          j += 2;
        } else {
          s += expr[j];
          j++;
        }
      }
      if (j >= expr.length) throw new ExprError('unterminated string', expr);
      tokens.push({ kind: 'str', value: s });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '-' && /[0-9.]/.test(expr[i + 1] ?? ''))) {
      // 一元负号仅在数字紧随其后时按负数字面量处理
      const m = /^-?[0-9]+(\.[0-9]+)?/.exec(expr.slice(i));
      if (!m) throw new ExprError(`invalid number at position ${i}`, expr);
      tokens.push({ kind: 'num', value: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(expr.slice(i))!;
      const word = m[0];
      if (word === 'true') tokens.push({ kind: 'bool', value: true });
      else if (word === 'false') tokens.push({ kind: 'bool', value: false });
      else tokens.push({ kind: 'ident', value: word });
      i += word.length;
      continue;
    }
    throw new ExprError(`unexpected character ${JSON.stringify(ch)} at position ${i}`, expr);
  }
  return tokens;
}

// ---------- Parser（递归下降）----------
// 优先级：|| < && < 比较 < 一元 ! < 原子

export type ExprAst =
  | { type: 'lit'; value: ExprValue }
  | { type: 'var'; name: string }
  | { type: 'not'; operand: ExprAst }
  | { type: 'bin'; op: '&&' | '||' | '==' | '!=' | '>' | '>=' | '<' | '<='; left: ExprAst; right: ExprAst };

class Parser {
  private pos = 0;
  constructor(private readonly tokens: Token[], private readonly expr: string) {}

  parse(): ExprAst {
    if (this.tokens.length === 0) throw new ExprError('empty expression', this.expr);
    const ast = this.parseOr();
    if (this.pos < this.tokens.length) {
      throw new ExprError(`unexpected token ${JSON.stringify(this.tokens[this.pos])}`, this.expr);
    }
    return ast;
  }

  private peekOp(): string | null {
    const t = this.tokens[this.pos];
    return t && t.kind === 'op' ? t.value : null;
  }

  private parseOr(): ExprAst {
    let left = this.parseAnd();
    while (this.peekOp() === '||') {
      this.pos++;
      left = { type: 'bin', op: '||', left, right: this.parseAnd() };
    }
    return left;
  }

  private parseAnd(): ExprAst {
    let left = this.parseComparison();
    while (this.peekOp() === '&&') {
      this.pos++;
      left = { type: 'bin', op: '&&', left, right: this.parseComparison() };
    }
    return left;
  }

  private parseComparison(): ExprAst {
    const left = this.parseUnary();
    const op = this.peekOp();
    if (op === '==' || op === '!=' || op === '>' || op === '>=' || op === '<' || op === '<=') {
      this.pos++;
      return { type: 'bin', op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): ExprAst {
    if (this.peekOp() === '!') {
      this.pos++;
      return { type: 'not', operand: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): ExprAst {
    const t = this.tokens[this.pos];
    if (!t) throw new ExprError('unexpected end of expression', this.expr);
    if (t.kind === 'op' && t.value === '(') {
      this.pos++;
      const inner = this.parseOr();
      const close = this.tokens[this.pos];
      if (!close || close.kind !== 'op' || close.value !== ')') {
        throw new ExprError('missing closing parenthesis', this.expr);
      }
      this.pos++;
      return inner;
    }
    if (t.kind === 'num' || t.kind === 'str' || t.kind === 'bool') {
      this.pos++;
      return { type: 'lit', value: t.value };
    }
    if (t.kind === 'ident') {
      this.pos++;
      return { type: 'var', name: t.value };
    }
    throw new ExprError(`unexpected token ${JSON.stringify(t)}`, this.expr);
  }
}

/** 解析表达式为 AST；非法表达式抛出 ExprError */
export function parseCondition(expr: string): ExprAst {
  return new Parser(tokenize(expr), expr).parse();
}

// ---------- Evaluator ----------

function evalAst(ast: ExprAst, vars: ExprVars): unknown {
  switch (ast.type) {
    case 'lit':
      return ast.value;
    case 'var':
      return vars[ast.name];
    case 'not':
      return !truthy(evalAst(ast.operand, vars));
    case 'bin': {
      if (ast.op === '&&') return truthy(evalAst(ast.left, vars)) && truthy(evalAst(ast.right, vars));
      if (ast.op === '||') return truthy(evalAst(ast.left, vars)) || truthy(evalAst(ast.right, vars));
      const l = evalAst(ast.left, vars);
      const r = evalAst(ast.right, vars);
      switch (ast.op) {
        case '==':
          return l === r;
        case '!=':
          return l !== r;
        // 关系比较仅对数字有意义；变量缺失或类型不符时判为 false（保证播放期健壮性）
        case '>':
          return typeof l === 'number' && typeof r === 'number' && l > r;
        case '>=':
          return typeof l === 'number' && typeof r === 'number' && l >= r;
        case '<':
          return typeof l === 'number' && typeof r === 'number' && l < r;
        case '<=':
          return typeof l === 'number' && typeof r === 'number' && l <= r;
      }
    }
  }
}

function truthy(v: unknown): boolean {
  return Boolean(v);
}

/** 求值条件表达式，结果按真值处理返回 boolean */
export function evalCondition(expr: string, vars: ExprVars): boolean {
  return truthy(evalAst(parseCondition(expr), vars));
}

/** 校验表达式语法：返回 null 表示合法，否则返回错误信息（供 GraphValidator 的 bad-condition 检查） */
export function validateCondition(expr: string): string | null {
  try {
    parseCondition(expr);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** 收集表达式中引用的全部变量名（供 unused-variable 检查） */
export function collectVariables(expr: string): string[] {
  const names = new Set<string>();
  const walk = (ast: ExprAst): void => {
    if (ast.type === 'var') names.add(ast.name);
    else if (ast.type === 'not') walk(ast.operand);
    else if (ast.type === 'bin') {
      walk(ast.left);
      walk(ast.right);
    }
  };
  try {
    walk(parseCondition(expr));
  } catch {
    // 非法表达式由 validateCondition 负责报告
  }
  return [...names];
}
