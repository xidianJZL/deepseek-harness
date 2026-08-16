import { mkdtemp, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SessionStore, { Session, SessionId } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SelfEvolveService from '../src/index.ts'
import type { AnalysisId, DraftId, IssueId } from '../src/types.ts'
import type { AnalysisDriver } from '../src/analysis/driver.ts'

interface Harness {
  readonly ctx: Context
  readonly session: Session
  readonly root: string
  dispose(): Promise<void>
}

const harnesses: Harness[] = []

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(harness => harness.dispose()))
})

async function setup(maxNoteBytes = 64, driver?: AnalysisDriver): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-self-evolve-test-'))
  const ctx = new Context()
  try {
    await ctx.plugin(SessionStore)
    await ctx.plugin(Storage)
    await ctx.plugin(StorageJson, { root })
    await ctx.plugin(StorageDomain, { backend: 'json' })
    await ctx.plugin(SelfEvolveService, { maxNoteBytes, trigger: 'auto', maxIssuesPerAnalysis: 8, issueDir: '.dsh-evolve/issues', proposalDir: '.agents/notes/proposed', pluginPrefix: 'jzl' })
    if (driver !== undefined) {
      ctx.provide('selfEvolveAnalysisDriver', driver)
    }
  } catch (error) {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
    throw error
  }
  const session = ctx.sessions.create(SessionId('self-evolve-test'), { meta: { cwd: root } })
  const harness: Harness = {
    ctx,
    session,
    root,
    async dispose() {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    },
  }
  harnesses.push(harness)
  return harness
}

/** Append a start/end pair so the turn is a valid feedback target. */
function completeTurn(session: Session, turn: number): void {
  session.append('turn/start', { turn })
  session.append('turn/end', { turn, reason: { kind: 'completed' } })
}

describe('@deepseek-ai/dsh-self-evolve submitFeedback', () => {
  it('records feedback for a completed turn as a log-only event', async () => {
    const { ctx, session } = await setup()
    completeTurn(session, 1)

    const result = await ctx.selfEvolve.submitFeedback({
      sessionId: session.id,
      turn: 1,
      text: '  the diff view is unreadable  ',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(typeof result.feedbackId).toBe('string')

    const events = session.events.filter(event => event.type === 'evolve/feedback')
    expect(events).toHaveLength(1)
    const event = events[0]
    expect(event?.type === 'evolve/feedback' && event.data.turn).toBe(1)
    expect(event?.type === 'evolve/feedback' && event.data.text).toBe('the diff view is unreadable')
    expect(event?.type === 'evolve/feedback' && event.data.feedbackId).toBe(result.feedbackId)
  })

  it('keeps every recorded event out of model context and derived history', async () => {
    const { ctx, session } = await setup()
    completeTurn(session, 1)
    await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: 'invisible to the model' })

    for (const event of session.events) {
      if (event.type === 'evolve/feedback') {
        expect('surfaceOp' in event).toBe(false)
        expect(session.deriveEventMessage(event)).toBeNull()
      }
    }
    expect(session.deriveMessages()).toEqual([])
  })

  it('rejects blank and whitespace-only feedback without touching the log', async () => {
    const { ctx, session } = await setup()
    completeTurn(session, 1)

    await expect(ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: '   ' }))
      .resolves.toEqual({ ok: false, error: { code: 'note-blank' } })
    expect(session.events.filter(event => event.type === 'evolve/feedback')).toHaveLength(0)
  })

  it('rejects feedback exceeding the configured byte bound', async () => {
    const { ctx, session } = await setup(16)
    completeTurn(session, 1)

    const result = await ctx.selfEvolve.submitFeedback({
      sessionId: session.id,
      turn: 1,
      text: 'x'.repeat(17),
    })
    expect(result).toMatchObject({ ok: false, error: { code: 'note-too-large', maxBytes: 16, actualBytes: 17 } })
  })

  it('rejects a missing session', async () => {
    const { ctx } = await setup()
    await expect(ctx.selfEvolve.submitFeedback({
      sessionId: SessionId('missing'),
      turn: 1,
      text: 'nowhere to land',
    })).resolves.toEqual({ ok: false, error: { code: 'session-not-found', sessionId: 'missing' } })
  })

  it('rejects a turn that never started', async () => {
    const { ctx, session } = await setup()
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })

    await expect(ctx.selfEvolve.submitFeedback({
      sessionId: session.id,
      turn: 1,
      text: 'no matching start',
    })).resolves.toEqual({ ok: false, error: { code: 'turn-not-found', sessionId: session.id, turn: 1 } })
  })

  it('rejects a turn that never ended', async () => {
    const { ctx, session } = await setup()
    session.append('turn/start', { turn: 1 })

    await expect(ctx.selfEvolve.submitFeedback({
      sessionId: session.id,
      turn: 1,
      text: 'still running',
    })).resolves.toEqual({ ok: false, error: { code: 'turn-not-found', sessionId: session.id, turn: 1 } })
  })

  it('records each submission independently', async () => {
    const { ctx, session } = await setup()
    completeTurn(session, 1)
    completeTurn(session, 2)

    const first = await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: 'first' })
    const second = await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 2, text: 'second' })

    expect(first.ok && second.ok).toBe(true)
    const texts = session.events
      .filter(event => event.type === 'evolve/feedback')
      .map(event => event.type === 'evolve/feedback' ? event.data.text : '')
    expect(texts).toEqual(['first', 'second'])
  })
})

describe('@deepseek-ai/dsh-self-evolve issue accessors', () => {
  it('lists no pending issues on a fresh domain', async () => {
    const { ctx } = await setup()
    expect(ctx.selfEvolve.listPendingIssues()).toEqual({ issues: [] })
  })

  it('reads an unknown analysis as null', async () => {
    const { ctx } = await setup()
    expect(ctx.selfEvolve.getAnalysis({ analysisId: 'missing' as AnalysisId })).toEqual({ analysis: null })
  })

  it('rejects a status change for an unknown issue', async () => {
    const { ctx } = await setup()
    await expect(ctx.selfEvolve.setIssueStatus({
      issueId: 'missing' as IssueId,
      status: 'done',
    })).rejects.toThrow("self-evolve: issue 'missing' not found")
  })
})

describe('@deepseek-ai/dsh-self-evolve analysis pipeline', () => {
  it('analyzes feedback and persists pending issues when a driver is present', async () => {
    const driver: AnalysisDriver = {
      async analyze(_session, input) {
        expect(input.text).toBe('the diff is unreadable')
        return {
          summary: 'diff rendering is unclear',
          issues: [{
            title: 'improve diff rendering',
            description: 'the diff view is hard to read',
            suggestion: 'increase contrast',
            kind: 'ux',
            evidence: ['turn/end reason: completed'],
            effort: 'S',
            priority: 'P2',
            confidence: 0.7,
          }],
        }
      },
    }
    const { ctx, session } = await setup(64, driver)
    completeTurn(session, 1)
    await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: 'the diff is unreadable' })

    await vi.waitFor(() => {
      expect(ctx.selfEvolve.listPendingIssues().issues).toHaveLength(1)
    })
    const issue = ctx.selfEvolve.listPendingIssues().issues[0]
    expect(issue?.title).toBe('improve diff rendering')
    expect(issue?.status).toBe('pending')
    expect(issue?.kind).toBe('ux')

    await vi.waitFor(() => {
      expect(session.events.some(e => e.type === 'evolve/analysis' && e.data.status === 'done')).toBe(true)
    })
  })

  it('records feedback without issues when no driver is present', async () => {
    const { ctx, session } = await setup()
    completeTurn(session, 1)
    await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: 'no driver' })
    await vi.waitFor(() => {
      expect(ctx.selfEvolve.listPendingIssues().issues).toHaveLength(0)
    })
  })

  it('marks an analysis failed when the driver throws', async () => {
    const driver: AnalysisDriver = {
      async analyze() {
        throw new Error('boom')
      },
    }
    const { ctx, session } = await setup(64, driver)
    completeTurn(session, 1)
    await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: 'will fail' })

    await vi.waitFor(() => {
      expect(session.events.some(e => e.type === 'evolve/analysis' && e.data.status === 'failed')).toBe(true)
    })
    expect(ctx.selfEvolve.listPendingIssues().issues).toHaveLength(0)
  })
})

describe('@deepseek-ai/dsh-self-evolve action pipeline', () => {
  it('promotes a pending issue into a proposal draft and advances its status', async () => {
    const driver: AnalysisDriver = {
      async analyze() {
        return {
          summary: 'x',
          issues: [{ title: 'improve diff', description: 'd', suggestion: 's', kind: 'ux', evidence: ['e'], effort: 'S', priority: 'P2', confidence: 0.5 }],
        }
      },
    }
    const { ctx, session } = await setup(64, driver)
    completeTurn(session, 1)
    await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: 'x' })

    await vi.waitFor(() => {
      expect(ctx.selfEvolve.listPendingIssues().issues).toHaveLength(1)
    })
    const issue = ctx.selfEvolve.listPendingIssues().issues[0]
    expect(issue).toBeDefined()

    const result = await ctx.selfEvolve.generateProposal({ issueId: issue!.issueId })
    expect(result.ok).toBe(true)
    if (!result.ok) return

    // The proposal advances the issue to `processing`; the board keeps active
    // (pending + processing) issues visible so the draft/safety/mount pipeline
    // can continue, so it still lists exactly one.
    const active = ctx.selfEvolve.listPendingIssues().issues
    expect(active).toHaveLength(1)
    expect(active[0]?.status).toBe('processing')
    expect(session.events.some(e => e.type === 'evolve/analysis' && e.data.status === 'done')).toBe(true)
  })

  it('rejects a proposal for an unknown issue', async () => {
    const { ctx } = await setup()
    const result = await ctx.selfEvolve.generateProposal({ issueId: 'missing' as IssueId })
    expect(result).toEqual({ ok: false, error: { code: 'issue-not-found', issueId: 'missing' } })
  })
})

describe('@deepseek-ai/dsh-self-evolve safety gate', () => {
  it('fails a draft containing dangerous dynamic evaluation', async () => {
    const { ctx } = await setup()
    const result = await ctx.selfEvolve.runSafetyCheck({ draftId: randomUUID() as DraftId, code: 'eval(userInput)' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.report.result).toBe('fail')
    expect(result.report.checks.find(check => check.id === 'dangerous-eval')?.verdict).toBe('fail')
  })

  it('passes a benign draft', async () => {
    const { ctx } = await setup()
    const result = await ctx.selfEvolve.runSafetyCheck({
      draftId: randomUUID() as DraftId,
      code: 'export function apply(ctx) { ctx.tools.register({ name: "safe" }) }',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.report.result).toBe('pass')
    expect(result.report.checks.every(check => check.verdict === 'pass')).toBe(true)
  })

  it('routes subprocess usage to needs-review', async () => {
    const { ctx } = await setup()
    const result = await ctx.selfEvolve.runSafetyCheck({ draftId: randomUUID() as DraftId, code: "require('child_process')" })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.report.result).toBe('needs-review')
  })
})

describe('@deepseek-ai/dsh-self-evolve plugin draft and mount', () => {
  it('generates a jzl-prefixed draft via a mock driver', async () => {
    const driver: AnalysisDriver = {
      async analyze() {
        return { summary: 'x', issues: [{ title: 'weekly report generator', description: 'd', suggestion: 's', kind: 'new-plugin', evidence: ['e'], effort: 'M', priority: 'P1', confidence: 0.6 }] }
      },
    }
    const { ctx, session } = await setup(64, driver)
    completeTurn(session, 1)
    await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: 'x' })
    await vi.waitFor(() => {
      expect(ctx.selfEvolve.listPendingIssues().issues).toHaveLength(1)
    })
    const issue = ctx.selfEvolve.listPendingIssues().issues[0]!

    ctx.provide('selfEvolvePluginDraftDriver', {
      async generate(input: { readonly name: string }) {
        expect(input.name).toBe('jzl-weekly-report-generator')
        return { code: 'export const name = "jzl-weekly-report-generator"' }
      },
    })

    const result = await ctx.selfEvolve.generatePluginDraft({ issueId: issue.issueId, mode: 'create-new' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.name).toBe('jzl-weekly-report-generator')
    expect(result.code).toContain('jzl-weekly-report-generator')
  })

  it('bumps an improve-plugin issue to its jzl target', async () => {
    const driver: AnalysisDriver = {
      async analyze() {
        return { summary: 'x', issues: [{ title: 'improve', description: 'd', suggestion: 's', kind: 'improve-plugin', target: 'jzl-cli-health', evidence: ['e'], effort: 'M', priority: 'P1', confidence: 0.6 }] }
      },
    }
    const { ctx, session } = await setup(64, driver)
    completeTurn(session, 1)
    await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: 'x' })
    await vi.waitFor(() => { expect(ctx.selfEvolve.listPendingIssues().issues).toHaveLength(1) })
    const issue = ctx.selfEvolve.listPendingIssues().issues[0]!

    ctx.provide('selfEvolvePluginDraftDriver', {
      async generate(input: { readonly name: string }) {
        expect(input.name).toBe('jzl-cli-health')
        return { code: 'export const name = "jzl-cli-health"' }
      },
    })

    const result = await ctx.selfEvolve.generatePluginDraft({ issueId: issue.issueId, mode: 'bump-version', target: 'jzl-cli-health' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.name).toBe('jzl-cli-health')
    expect(result.mode).toBe('bump-version')
  })

  it('rejects a non-jzl bump target (D10)', async () => {
    const { ctx, session } = await setup(64, {
      async analyze() {
        return { summary: 'x', issues: [{ title: 't', description: 'd', suggestion: 's', kind: 'improve-plugin', evidence: ['e'], effort: 'S', priority: 'P2', confidence: 0.5 }] }
      },
    })
    completeTurn(session, 1)
    await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: 'x' })
    await vi.waitFor(() => {
      expect(ctx.selfEvolve.listPendingIssues().issues).toHaveLength(1)
    })
    const issue = ctx.selfEvolve.listPendingIssues().issues[0]!

    const result = await ctx.selfEvolve.generatePluginDraft({
      issueId: issue.issueId,
      mode: 'bump-version',
      target: '@deepseek-ai/dsh-tool-bash',
    })
    expect(result).toEqual({ ok: false, error: { code: 'invalid-target', target: '@deepseek-ai/dsh-tool-bash' } })
  })

  it('refuses to mount a draft whose safety gate did not pass', async () => {
    const { ctx } = await setup()
    const draftId = randomUUID() as DraftId
    const check = await ctx.selfEvolve.runSafetyCheck({ draftId, code: 'eval(1)' })
    expect(check.ok).toBe(true)
    if (!check.ok) return
    const result = await ctx.selfEvolve.approveAndMount({
      sessionId: 'none' as SessionId,
      draftId,
      reportId: check.report.reportId,
      name: 'jzl-x',
      mode: 'create-new',
      code: 'eval(1)',
    })
    expect(result).toEqual({ ok: false, error: { code: 'safety-not-passed', result: 'fail' } })
  })

  it('mounts a safety-cleared draft through the dynamic Cordis runner', async () => {
    const { ctx, session } = await setup()

    const draftId = randomUUID() as DraftId
    const check = await ctx.selfEvolve.runSafetyCheck({ draftId, code: 'export const name = "jzl-safe"' })
    expect(check.ok).toBe(true)
    if (!check.ok) return

    const define = vi.fn(() => ({ pluginId: 'jzl-safe', packageId: 'pkg-1' }))
    const run = vi.fn(() => Promise.resolve({ ok: true }))
    ctx.provide('dynamicCordisRunner', { define, run })
    ctx.provide('agents', { get: () => ({ id: session.id, session }) })

    const result = await ctx.selfEvolve.approveAndMount({
      sessionId: session.id,
      draftId,
      reportId: check.report.reportId,
      name: 'jzl-safe',
      mode: 'create-new',
      code: 'export const name = "jzl-safe"',
    })
    expect(result).toEqual({ ok: true, mounted: true })
    expect(define).toHaveBeenCalledWith(expect.objectContaining({ plugin: { kind: 'new', idPrefix: 'jzl' } }))
    expect(run).toHaveBeenCalled()
  })

  it('mounts a needs-review draft (human review does not block)', async () => {
    const { ctx, session } = await setup()

    const draftId = randomUUID() as DraftId
    const check = await ctx.selfEvolve.runSafetyCheck({ draftId, code: "require('child_process')" })
    expect(check.ok).toBe(true)
    if (!check.ok) return
    expect(check.report.result).toBe('needs-review')

    const define = vi.fn(() => ({ pluginId: 'jzl-safe', packageId: 'pkg-1' }))
    const run = vi.fn(() => Promise.resolve({ ok: true }))
    ctx.provide('dynamicCordisRunner', { define, run })
    ctx.provide('agents', { get: () => ({ id: session.id, session }) })

    const result = await ctx.selfEvolve.approveAndMount({
      sessionId: session.id,
      draftId,
      reportId: check.report.reportId,
      name: 'jzl-safe',
      mode: 'create-new',
      code: "require('child_process')",
    })
    expect(result).toEqual({ ok: true, mounted: true })
  })

  it('reports mounted false when no dynamic Cordis runner is present', async () => {
    const { ctx, session } = await setup()

    const draftId = randomUUID() as DraftId
    const check = await ctx.selfEvolve.runSafetyCheck({ draftId, code: 'export const name = "jzl-safe"' })
    expect(check.ok).toBe(true)
    if (!check.ok) return
    const result = await ctx.selfEvolve.approveAndMount({
      sessionId: session.id,
      draftId,
      reportId: check.report.reportId,
      name: 'jzl-safe',
      mode: 'create-new',
      code: 'export const name = "jzl-safe"',
    })
    expect(result).toEqual({ ok: true, mounted: false })
  })

  it('mounts a bump-version draft onto its existing plugin (update mode)', async () => {
    const { ctx, session } = await setup()

    const draftId = randomUUID() as DraftId
    const check = await ctx.selfEvolve.runSafetyCheck({ draftId, code: 'export const name = "jzl-cli-health"' })
    expect(check.ok).toBe(true)
    if (!check.ok) return

    const define = vi.fn(() => ({ pluginId: 'jzl-7', packageId: 'pkg-2' }))
    const run = vi.fn(() => Promise.resolve({ ok: true }))
    const listPlugins = vi.fn(() => [
      { pluginId: 'jzl-7', name: 'jzl-cli-health', currentPackageId: 'pkg-1', packages: [{ name: 'jzl-cli-health' }] },
    ])
    ctx.provide('dynamicCordisRunner', { define, run, listPlugins })
    ctx.provide('agents', { get: () => ({ id: session.id, session }) })

    const result = await ctx.selfEvolve.approveAndMount({
      sessionId: session.id,
      draftId,
      reportId: check.report.reportId,
      name: 'jzl-cli-health',
      mode: 'bump-version',
      target: 'jzl-cli-health',
      code: 'export const name = "jzl-cli-health"',
    })
    expect(result).toEqual({ ok: true, mounted: true })
    expect(define).toHaveBeenCalledWith(expect.objectContaining({ plugin: { kind: 'existing', pluginId: 'jzl-7' } }))
    expect(run).toHaveBeenCalledWith(expect.anything(), 'jzl-7', 'pkg-2', 'update')
  })

  it('rejects a bump-version mount whose target plugin is missing', async () => {
    const { ctx, session } = await setup()

    const draftId = randomUUID() as DraftId
    const check = await ctx.selfEvolve.runSafetyCheck({ draftId, code: 'export const name = "jzl-ghost"' })
    expect(check.ok).toBe(true)
    if (!check.ok) return

    const define = vi.fn(() => ({ pluginId: 'jzl-7', packageId: 'pkg-2' }))
    const run = vi.fn(() => Promise.resolve({ ok: true }))
    const listPlugins = vi.fn(() => [])
    ctx.provide('dynamicCordisRunner', { define, run, listPlugins })
    ctx.provide('agents', { get: () => ({ id: session.id, session }) })

    const result = await ctx.selfEvolve.approveAndMount({
      sessionId: session.id,
      draftId,
      reportId: check.report.reportId,
      name: 'jzl-ghost',
      mode: 'bump-version',
      target: 'jzl-ghost',
      code: 'export const name = "jzl-ghost"',
    })
    expect(result).toEqual({ ok: false, error: { code: 'target-not-found', target: 'jzl-ghost' } })
    expect(define).not.toHaveBeenCalled()
  })

  it('surfaces the dynamic runner failure reason when run fails', async () => {
    const { ctx, session } = await setup()

    const draftId = randomUUID() as DraftId
    const check = await ctx.selfEvolve.runSafetyCheck({ draftId, code: 'return { name: "jzl-x", apply() {} }' })
    expect(check.ok).toBe(true)
    if (!check.ok) return

    const define = vi.fn(() => ({ pluginId: 'jzl-x', packageId: 'pkg-1' }))
    const run = vi.fn(() => Promise.resolve({ ok: false, reason: 'host-half-failed', message: 'ctx.fs 缺少 readFileSync' }))
    ctx.provide('dynamicCordisRunner', { define, run })
    ctx.provide('agents', { get: () => ({ id: session.id, session }) })

    const result = await ctx.selfEvolve.approveAndMount({
      sessionId: session.id,
      draftId,
      reportId: check.report.reportId,
      name: 'jzl-x',
      mode: 'create-new',
      code: 'return { name: "jzl-x", apply() {} }',
    })
    expect(result).toEqual({
      ok: false,
      error: { code: 'run-failed', reason: 'host-half-failed', message: 'ctx.fs 缺少 readFileSync' },
    })
  })

  it('persists a draft and its safety report, resumable via getIssueProgress', async () => {
    const driver: AnalysisDriver = {
      async analyze() {
        return { summary: 'x', issues: [{ title: 'report', description: 'd', suggestion: 's', kind: 'new-plugin', evidence: ['e'], effort: 'M', priority: 'P1', confidence: 0.6 }] }
      },
    }
    const { ctx, session } = await setup(64, driver)
    completeTurn(session, 1)
    await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: 'x' })
    await vi.waitFor(() => { expect(ctx.selfEvolve.listPendingIssues().issues).toHaveLength(1) })
    const issue = ctx.selfEvolve.listPendingIssues().issues[0]!

    ctx.provide('selfEvolvePluginDraftDriver', {
      async generate() {
        return { code: 'export const name = "jzl-report"' }
      },
    })

    const draft = await ctx.selfEvolve.generatePluginDraft({ issueId: issue.issueId, mode: 'create-new' })
    expect(draft.ok).toBe(true)
    if (!draft.ok) return

    const check = await ctx.selfEvolve.runSafetyCheck({ draftId: draft.draftId, code: draft.code })
    expect(check.ok).toBe(true)
    if (!check.ok) return

    const progress = ctx.selfEvolve.getIssueProgress({ issueId: issue.issueId })
    expect(progress.draft?.code).toBe('export const name = "jzl-report"')
    expect(progress.draft?.draftId).toBe(draft.draftId)
    expect(progress.report?.reportId).toBe(check.report.reportId)
  })

  it('returns the persisted draft on repeat generation (idempotent)', async () => {
    const driver: AnalysisDriver = {
      async analyze() {
        return { summary: 'x', issues: [{ title: 'idem', description: 'd', suggestion: 's', kind: 'new-plugin', evidence: ['e'], effort: 'S', priority: 'P2', confidence: 0.5 }] }
      },
    }
    const { ctx, session } = await setup(64, driver)
    completeTurn(session, 1)
    await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: 'x' })
    await vi.waitFor(() => { expect(ctx.selfEvolve.listPendingIssues().issues).toHaveLength(1) })
    const issue = ctx.selfEvolve.listPendingIssues().issues[0]!

    const generate = vi.fn(() => Promise.resolve({ code: 'export const name = "jzl-idem"' }))
    ctx.provide('selfEvolvePluginDraftDriver', { generate })

    const first = await ctx.selfEvolve.generatePluginDraft({ issueId: issue.issueId, mode: 'create-new' })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const second = await ctx.selfEvolve.generatePluginDraft({ issueId: issue.issueId, mode: 'create-new' })
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.draftId).toBe(first.draftId)
    expect(generate).toHaveBeenCalledTimes(1)
  })
})

describe('@deepseek-ai/dsh-self-evolve status transitions', () => {
  const driver: AnalysisDriver = {
    async analyze() {
      return { summary: 'x', issues: [{ title: 't', description: 'd', suggestion: 's', kind: 'ux', evidence: ['e'], effort: 'S', priority: 'P2', confidence: 0.5 }] }
    },
  }

  async function makeIssue() {
    const { ctx, session } = await setup(64, driver)
    completeTurn(session, 1)
    await ctx.selfEvolve.submitFeedback({ sessionId: session.id, turn: 1, text: 'x' })
    await vi.waitFor(() => { expect(ctx.selfEvolve.listPendingIssues().issues).toHaveLength(1) })
    return { ctx, issue: ctx.selfEvolve.listPendingIssues().issues[0]! }
  }

  it('rejects an illegal rejected -> done transition', async () => {
    const { ctx, issue } = await makeIssue()
    await ctx.selfEvolve.setIssueStatus({ issueId: issue.issueId, status: 'rejected' })
    await expect(ctx.selfEvolve.setIssueStatus({ issueId: issue.issueId, status: 'done' }))
      .rejects.toThrow("illegal issue transition 'rejected' -> 'done'")
  })

  it('rejects marking done before the safety gate', async () => {
    const { ctx, issue } = await makeIssue()
    await ctx.selfEvolve.setIssueStatus({ issueId: issue.issueId, status: 'processing' })
    await expect(ctx.selfEvolve.setIssueStatus({ issueId: issue.issueId, status: 'done' }))
      .rejects.toThrow('cannot mark an issue done before running the safety gate')
  })

  it('marks done after the safety gate', async () => {
    const { ctx, issue } = await makeIssue()
    ctx.provide('selfEvolvePluginDraftDriver', { async generate() { return { code: 'export const name = "jzl-x"' } } })
    const draft = await ctx.selfEvolve.generatePluginDraft({ issueId: issue.issueId, mode: 'create-new' })
    if (!draft.ok) throw new Error('draft failed')
    await ctx.selfEvolve.runSafetyCheck({ draftId: draft.draftId, code: draft.code })
    await ctx.selfEvolve.setIssueStatus({ issueId: issue.issueId, status: 'processing' })
    const result = await ctx.selfEvolve.setIssueStatus({ issueId: issue.issueId, status: 'done' })
    expect(result.ok).toBe(true)
  })

  it('rejects marking done when the safety gate failed', async () => {
    const { ctx, issue } = await makeIssue()
    ctx.provide('selfEvolvePluginDraftDriver', { async generate() { return { code: 'eval(1)' } } })
    const draft = await ctx.selfEvolve.generatePluginDraft({ issueId: issue.issueId, mode: 'create-new' })
    if (!draft.ok) throw new Error('draft failed')
    const check = await ctx.selfEvolve.runSafetyCheck({ draftId: draft.draftId, code: draft.code })
    expect(check.ok).toBe(true)
    if (!check.ok) return
    expect(check.report.result).toBe('fail')
    await ctx.selfEvolve.setIssueStatus({ issueId: issue.issueId, status: 'processing' })
    await expect(ctx.selfEvolve.setIssueStatus({ issueId: issue.issueId, status: 'done' }))
      .rejects.toThrow('when the safety gate failed')
  })

  it('allows reopening a rejected issue to pending', async () => {
    const { ctx, issue } = await makeIssue()
    await ctx.selfEvolve.setIssueStatus({ issueId: issue.issueId, status: 'rejected' })
    const result = await ctx.selfEvolve.setIssueStatus({ issueId: issue.issueId, status: 'pending' })
    expect(result.ok).toBe(true)
  })
})
