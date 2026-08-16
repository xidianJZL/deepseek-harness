import { describe, expect, it } from 'vitest'
import { draftPluginName, slugify } from '../src/evolve/naming.ts'

describe('slugify', () => {
  it('kebab-cases an issue title', () => {
    expect(slugify('improve diff rendering')).toBe('improve-diff-rendering')
  })

  it('falls back to a placeholder for an empty title', () => {
    expect(slugify('!!!')).toBe('plugin')
  })
})

describe('draftPluginName', () => {
  it('derives a jzl-prefixed name for a new plugin', () => {
    expect(draftPluginName('create-new', 'weekly report generator', 'jzl')).toEqual({
      name: 'jzl-weekly-report-generator',
      kind: 'new',
    })
  })

  it('accepts a jzl-prefixed target for bump-version', () => {
    expect(draftPluginName('bump-version', 'whatever', 'jzl', 'jzl-tool-report')).toEqual({
      name: 'jzl-tool-report',
      kind: 'existing',
    })
  })

  it('rejects a non-jzl target for bump-version (D10)', () => {
    expect(() => draftPluginName('bump-version', 'x', 'jzl', '@deepseek-ai/dsh-tool-bash'))
      .toThrow("only supports 'jzl-*'")
  })

  it('rejects bump-version without a target', () => {
    expect(() => draftPluginName('bump-version', 'x', 'jzl')).toThrow('requires a target')
  })
})
