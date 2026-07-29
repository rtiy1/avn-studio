import { describe, it, expect } from 'vitest';
import {
  evalCondition,
  parseCondition,
  validateCondition,
  collectVariables,
  ExprError,
} from '../src/expression.js';

describe('expression evaluator', () => {
  const vars = {
    'affection.yuki': 5,
    'affection.rin': 2,
    metRin: true,
    route: 'yuki',
    zero: 0,
    emptyStr: '',
  };

  it('evaluates comparison operators on numbers', () => {
    expect(evalCondition('affection.yuki >= 5', vars)).toBe(true);
    expect(evalCondition('affection.yuki > 5', vars)).toBe(false);
    expect(evalCondition('affection.rin < 3', vars)).toBe(true);
    expect(evalCondition('affection.rin <= 1', vars)).toBe(false);
    expect(evalCondition('affection.yuki == 5', vars)).toBe(true);
    expect(evalCondition('affection.yuki != 5', vars)).toBe(false);
  });

  it('evaluates logical && / || / ! with correct precedence', () => {
    expect(evalCondition('affection.yuki >= 5 && metRin', vars)).toBe(true);
    expect(evalCondition('affection.yuki >= 9 || metRin', vars)).toBe(true);
    expect(evalCondition('!metRin', vars)).toBe(false);
    expect(evalCondition('!!metRin', vars)).toBe(true);
    // && 优先于 ||：false || true && true => true
    expect(evalCondition('affection.yuki > 9 || metRin && affection.rin >= 2', vars)).toBe(true);
    // 括号改变结合：(false || true) && false => false
    expect(evalCondition('(affection.yuki > 9 || metRin) && affection.rin > 9', vars)).toBe(false);
  });

  it('compares strings and booleans with == / !=', () => {
    expect(evalCondition("route == 'yuki'", vars)).toBe(true);
    expect(evalCondition('route != "rin"', vars)).toBe(true);
    expect(evalCondition('metRin == true', vars)).toBe(true);
    expect(evalCondition('metRin == false', vars)).toBe(false);
  });

  it('handles literals, negative numbers and truthiness', () => {
    expect(evalCondition('true', {})).toBe(true);
    expect(evalCondition('false', {})).toBe(false);
    expect(evalCondition('1 < 2', {})).toBe(true);
    expect(evalCondition('-1 < 0', {})).toBe(true);
    expect(evalCondition('zero', vars)).toBe(false); // 0 为假
    expect(evalCondition('emptyStr', vars)).toBe(false);
    expect(evalCondition('route', vars)).toBe(true);
  });

  it('is robust for missing variables', () => {
    expect(evalCondition('unknownVar >= 1', vars)).toBe(false); // 缺失变量的关系比较为 false
    expect(evalCondition('unknownVar == 1', vars)).toBe(false);
    expect(evalCondition('!unknownVar', vars)).toBe(true);
  });

  it('rejects invalid expressions without eval', () => {
    expect(() => parseCondition('')).toThrow(ExprError);
    expect(() => parseCondition('affection.yuki >=')).toThrow(ExprError);
    expect(() => parseCondition('(a > 1')).toThrow(ExprError);
    expect(() => parseCondition('a ++ b')).toThrow(ExprError);
    expect(() => parseCondition('a > 1 &&')).toThrow(ExprError);
    expect(() => parseCondition("'unterminated")).toThrow(ExprError);
    expect(() => parseCondition('process.exit(1)')).toThrow(ExprError); // 无函数调用语法
  });

  it('validateCondition returns null for valid and message for invalid', () => {
    expect(validateCondition('affection.yuki >= 5 && !metRin')).toBeNull();
    expect(validateCondition('>= 5')).toBeTypeOf('string');
  });

  it('collectVariables extracts referenced identifiers', () => {
    expect(collectVariables("affection.yuki >= 5 && route == 'yuki' || !flag_a").sort()).toEqual(
      ['affection.yuki', 'flag_a', 'route'].sort(),
    );
    expect(collectVariables('true && 1 < 2')).toEqual([]);
    expect(collectVariables('!!!broken >=')).toEqual([]); // 非法表达式不抛异常，返回空
  });
});
