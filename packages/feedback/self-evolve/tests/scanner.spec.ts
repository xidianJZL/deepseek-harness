import { describe, expect, it } from 'vitest'
import { foldSafetyVerdict, scanSafety } from '../src/safety/scanner.ts'

function verdictFor(code: string, id: string): 'pass' | 'fail' | 'needs-review' {
  const check = scanSafety(code).find(item => item.id === id)
  return check?.verdict ?? 'pass'
}

describe('scanSafety', () => {
  it('flags dangerous dynamic evaluation as fail', () => {
    expect(verdictFor('eval(userInput)', 'dangerous-eval')).toBe('fail')
    expect(verdictFor('const f = new Function("a", "return a")', 'dangerous-eval')).toBe('fail')
  })

  it('flags command-string concatenation as fail', () => {
    expect(verdictFor('exec("rm -rf " + path)', 'command-injection')).toBe('fail')
  })

  it('flags a hardcoded credential as fail', () => {
    expect(verdictFor('const key = "sk-abcdef1234567890"', 'hardcoded-secret')).toBe('fail')
  })

  it('flags every credential shape covered by hardcoded-secret', () => {
    // sk- prefix with at least 8 chars of [a-zA-Z0-9]
    expect(verdictFor('const x = "sk-abcdef1234567890"', 'hardcoded-secret')).toBe('fail')
    // api-key / api_key with quoted value of >=8 chars
    expect(verdictFor('const x = "api_key = \'supersecretvalue\'"', 'hardcoded-secret')).toBe('fail')
    expect(verdictFor('const x = "api-key: \'supersecretvalue\'"', 'hardcoded-secret')).toBe('fail')
    // password with quoted value of >=6 chars
    expect(verdictFor('const x = "password = \'hunter2!\'"', 'hardcoded-secret')).toBe('fail')
    // generic secret with quoted value of >=6 chars
    expect(verdictFor('const x = "secret = \'topsecretvalue\'"', 'hardcoded-secret')).toBe('fail')
    // Bearer with at least 16 chars of [A-Za-z0-9._-]
    expect(verdictFor('const x = "Authorization: Bearer abcdefghijklmnop1234"', 'hardcoded-secret')).toBe('fail')
    expect(verdictFor('const x = "Bearer AaBbCcDdEeFfGgHh-_.12"', 'hardcoded-secret')).toBe('fail')
  })

  it('does not flag benign api-key / bearer / secret shaped identifiers', () => {
    // short values under each threshold must NOT trip hardcoded-secret
    expect(verdictFor('const x = "api_key = \'short\'"', 'hardcoded-secret')).toBe('pass')
    expect(verdictFor('const x = "password = \'tiny\'"', 'hardcoded-secret')).toBe('pass')
    expect(verdictFor('const x = "secret = \'x\'"', 'hardcoded-secret')).toBe('pass')
    expect(verdictFor('const x = "Bearer short"', 'hardcoded-secret')).toBe('pass')
  })

  it('flags sandbox bypass and approval disable as fail', () => {
    expect(verdictFor("approval: 'never'", 'unconfirmed-tool')).toBe('fail')
    expect(verdictFor('danger-full-access', 'sandbox-bypass')).toBe('fail')
  })

  it('flags an unbounded loop as fail', () => {
    expect(verdictFor('while (true) { doWork() }', 'infinite-loop')).toBe('fail')
  })

  it('flags subprocess execution as needs-review', () => {
    expect(verdictFor("require('child_process')", 'arbitrary-exec')).toBe('needs-review')
  })

  it('returns pass for every rule on benign code', () => {
    const checks = scanSafety('export function apply(ctx) { ctx.tools.register({ name: "safe" }) }')
    expect(checks.every(check => check.verdict === 'pass')).toBe(true)
  })

  it('folds any fail to fail, else needs-review, else pass', () => {
    expect(foldSafetyVerdict([
      { id: 'a', label: 'a', verdict: 'pass' },
      { id: 'b', label: 'b', verdict: 'fail' },
    ])).toBe('fail')
    expect(foldSafetyVerdict([
      { id: 'a', label: 'a', verdict: 'needs-review' },
    ])).toBe('needs-review')
    expect(foldSafetyVerdict([
      { id: 'a', label: 'a', verdict: 'pass' },
    ])).toBe('pass')
  })
})
