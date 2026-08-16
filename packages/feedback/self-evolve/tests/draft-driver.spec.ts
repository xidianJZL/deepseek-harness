import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { assertObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import { draftOutputSchema, projectDraftResult, SubagentDraftDriver } from '../src/evolve/draft-driver.ts'
import { buildDraftPrompt } from '../src/evolve/prompt.ts'
import type { EvolveIssue } from '../src/types.ts'

const issue = {
  issueId: 'issue-1',
  feedbackIds: ['fb-1'],
  analysisId: 'a-1',
  title: 'weekly report generator',
  description: 'generate a weekly report',
  suggestion: 'register a command',
  kind: 'new-plugin',
  evidence: ['e'],
  effort: 'M',
  priority: 'P1',
  confidence: 0.6,
  status: 'pending',
  createdAt: 0,
} as unknown as EvolveIssue

describe('draftOutputSchema', () => {
  it('satisfies the enforced object-rooted JSON Schema subset', () => {
    expect(() => assertObjectJsonSchema(draftOutputSchema)).not.toThrow()
  })
})

describe('projectDraftResult', () => {
  it('projects a valid structured result', () => {
    expect(projectDraftResult({ code: 'export const name = "jzl-x"' })).toEqual({ code: 'export const name = "jzl-x"' })
  })

  it('rejects structured input missing the code field', () => {
    expect(() => projectDraftResult({})).toThrow('schema validation')
  })
})

describe('SubagentDraftDriver', () => {
  it('drives a subagent and returns the generated code', async () => {
    const ctx = new Context()
    const session = Session.create(SessionId('draft-test'))
    const fakeAgent = { id: session.id, session } as never
    ctx.provide('agents', { get: (id: string) => (id === session.id ? fakeAgent : undefined) })
    ctx.provide('subagents', {
      async start(_provider: string, request: { readonly prompt: readonly unknown[] }) {
        expect(request.prompt).toHaveLength(1)
        return {
          id: session.id,
          result: Promise.resolve({
            output: [],
            structured: { code: 'export const name = "jzl-x"' },
            stopReason: 'completed',
          }),
          dispose: async () => {},
        }
      },
    })

    const driver = new SubagentDraftDriver(ctx, { provider: 'spawn', maxPromptChars: 1000 })
    const result = await driver.generate({
      issue,
      name: 'jzl-weekly-report-generator',
      mode: 'create-new',
      sessionId: session.id,
    })
    expect(result.code).toBe('export const name = "jzl-x"')
  })

  it('falls back to a root agent when the origin session is dead', async () => {
    const ctx = new Context()
    const session = Session.create(SessionId('draft-dead'))
    const rootAgent = { id: 'root-1', session } as never
    ctx.provide('agents', { get: () => undefined, roots: () => [rootAgent] })
    ctx.provide('subagents', {
      async start() {
        return {
          id: session.id,
          result: Promise.resolve({
            output: [],
            structured: { code: 'export const name = "jzl-x"' },
            stopReason: 'completed',
          }),
          dispose: async () => {},
        }
      },
    })

    const driver = new SubagentDraftDriver(ctx, { provider: 'spawn', maxPromptChars: 1000 })
    const result = await driver.generate({
      issue,
      name: 'jzl-x',
      mode: 'create-new',
      sessionId: session.id,
    })
    expect(result.code).toBe('export const name = "jzl-x"')
  })

  it('fails when the child ends without completing', async () => {
    const ctx = new Context()
    const session = Session.create(SessionId('draft-test-2'))
    const fakeAgent = { id: session.id, session } as never
    ctx.provide('agents', { get: (id: string) => (id === session.id ? fakeAgent : undefined) })
    ctx.provide('subagents', {
      async start() {
        return {
          id: session.id,
          result: Promise.resolve({ output: [], stopReason: 'error' }),
          dispose: async () => {},
        }
      },
    })

    const driver = new SubagentDraftDriver(ctx, { provider: 'spawn', maxPromptChars: 1000 })
    await expect(driver.generate({
      issue,
      name: 'jzl-x',
      mode: 'create-new',
      sessionId: session.id,
    })).rejects.toThrow("stop reason 'error'")
  })
})

describe('buildDraftPrompt', () => {
  it('instructs plugin kinds to emit a dynamic-runner host-half function body', () => {
    const prompt = buildDraftPrompt(issue, 'jzl-x', 'create-new')
    expect(prompt).toContain('纯 JavaScript 的函数体')
    expect(prompt).toContain('无 import')
    expect(prompt).toContain('return {')
    expect(prompt).toContain('apply(ctx)')
    expect(prompt).toContain('禁止 require')
    expect(prompt).toContain('ctx.fs')
    expect(prompt).toContain('readFileSync')
  })
})
