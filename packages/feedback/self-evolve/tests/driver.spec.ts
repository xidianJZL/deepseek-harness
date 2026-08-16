import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { assertObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import { analysisOutputSchema } from '../src/analysis/driver.ts'
import { projectAnalysisResult, SubagentAnalysisDriver } from '../src/analysis/subagent-driver.ts'
import type { FeedbackId } from '../src/types.ts'

const VALID = {
  summary: 'diff rendering is unclear',
  issues: [{
    title: 'improve diff rendering',
    description: 'hard to read',
    suggestion: 'increase contrast',
    kind: 'ux',
    evidence: ['turn/end reason: completed'],
    effort: 'S',
    priority: 'P2',
    confidence: 0.7,
  }],
}

describe('analysisOutputSchema', () => {
  it('satisfies the enforced object-rooted JSON Schema subset', () => {
    expect(() => assertObjectJsonSchema(analysisOutputSchema)).not.toThrow()
  })
})

describe('projectAnalysisResult', () => {
  it('projects a valid structured result', () => {
    const result = projectAnalysisResult(VALID, 8)
    expect(result.summary).toBe('diff rendering is unclear')
    expect(result.issues).toHaveLength(1)
    expect(result.issues[0]?.title).toBe('improve diff rendering')
    expect(result.issues[0]?.kind).toBe('ux')
  })

  it('caps issues at the configured bound', () => {
    const many = { summary: 'x', issues: [VALID.issues[0], VALID.issues[0], VALID.issues[0]] }
    const result = projectAnalysisResult(many, 2)
    expect(result.issues).toHaveLength(2)
  })

  it('rejects structured input missing required fields', () => {
    expect(() => projectAnalysisResult({ summary: 'x' }, 8)).toThrow('schema validation')
    expect(() => projectAnalysisResult({ summary: 'x', issues: [{ title: 'no rest' }] }, 8)).toThrow('schema validation')
  })
})

describe('SubagentAnalysisDriver', () => {
  it('drives a subagent and returns projected issues', async () => {
    const ctx = new Context()
    const session = Session.create(SessionId('driver-test'))
    const fakeAgent = { id: session.id, session } as never
    ctx.provide('agents', { get: (id: string) => (id === session.id ? fakeAgent : undefined) })
    ctx.provide('subagents', {
      async start(_provider: string, request: { readonly prompt: readonly unknown[] }) {
        expect(request.prompt).toHaveLength(1)
        return {
          id: session.id,
          result: Promise.resolve({
            output: [],
            structured: VALID,
            stopReason: 'completed',
          }),
          dispose: async () => {},
        }
      },
    })

    const driver = new SubagentAnalysisDriver(ctx, {
      provider: 'spawn',
      maxDigestChars: 1000,
      maxIssuesPerAnalysis: 8,
    })

    const result = await driver.analyze(session, {
      feedbackId: 'fb-1' as unknown as FeedbackId,
      sessionId: session.id,
      turn: 1,
      text: 'the diff is unreadable',
    })

    expect(result.summary).toBe('diff rendering is unclear')
    expect(result.issues).toHaveLength(1)
  })

  it('fails when the child ends without completing', async () => {
    const ctx = new Context()
    const session = Session.create(SessionId('driver-test-2'))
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

    const driver = new SubagentAnalysisDriver(ctx, { provider: 'spawn', maxDigestChars: 1000, maxIssuesPerAnalysis: 8 })
    await expect(driver.analyze(session, {
      feedbackId: 'fb-1' as unknown as FeedbackId,
      sessionId: session.id,
      turn: 1,
      text: 'x',
    })).rejects.toThrow("stop reason 'error'")
  })
})
