/**
 * Feedback-driven self-evolution service: records turn-level feedback as
 * durable log events and owns the `self_evolve` storage domain.
 * @module @deepseek-ai/dsh-self-evolve
 */

import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-agent'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import './events.ts'
import { selfEvolveDomainSpec } from './spec.ts'
import { writeIssueDocument } from './issues/write.ts'
import { writeProposalDocument } from './action/write.ts'
import { foldSafetyVerdict, scanSafety } from './safety/scanner.ts'
import { draftPluginName, slugify } from './evolve/naming.ts'
import type {
  AnalysisId,
  ApproveAndMountRequest,
  ApproveAndMountResult,
  EvolveAnalysis,
  EvolveDraft,
  EvolveFeedbackItem,
  EvolveIssue,
  FeedbackId,
  GetAnalysisRequest,
  GetAnalysisResult,
  GetIssueProgressRequest,
  GetIssueProgressResult,
  DraftId,
  EvolveSafetyReport,
  GeneratePluginDraftRequest,
  GeneratePluginDraftResult,
  GenerateProposalRequest,
  GenerateProposalResult,
  IssueId,
  IssueStatus,
  ListPendingIssuesResult,
  ReportId,
  RunSafetyCheckRequest,
  RunSafetyCheckResult,
  SetIssueStatusRequest,
  SetIssueStatusResult,
  SubmitFeedbackRequest,
  SubmitFeedbackResult,
} from './types.ts'

export type * from './types.ts'
export { selfEvolveDomainSpec } from './spec.ts'

/**
 * Legal issue-status transitions. The lifecycle is
 * `pending → processing → done/rejected`, and a terminal status may only reopen
 * to `pending`. Any other transition is rejected by `setIssueStatus`.
 */
const LEGAL_TRANSITIONS: Readonly<Record<IssueStatus, readonly IssueStatus[]>> = {
  pending: ['processing', 'done', 'rejected'],
  processing: ['done', 'rejected', 'pending'],
  done: ['pending'],
  rejected: ['pending'],
}

/** Minimal face of the dynamic Cordis runner used for mounting. */
interface DynamicCordisMount {
  define(request: {
    readonly sessionId: SessionId
    readonly plugin:
      | { readonly kind: 'new'; readonly idPrefix: string }
      | { readonly kind: 'existing'; readonly pluginId: string }
    readonly name: string
    readonly purpose: string
    readonly code: { readonly host?: string; readonly client?: string }
  }): { readonly pluginId: string; readonly packageId: string }
  run(agent: unknown, pluginId: string, packageId: string, mode: 'run' | 'update'): Promise<{ readonly ok: boolean; readonly reason?: string; readonly message?: string }>
  /** Session-scoped plugin summaries used to resolve a bump target name to a pluginId. */
  listPlugins(agent: unknown): Array<{
    readonly pluginId: string
    readonly name: string
    readonly currentPackageId?: string
    readonly packages: Array<{ readonly name: string }>
  }>
}

/** Deployment policy for optional feedback text. */
export interface Config {
  /** Maximum UTF-8 byte length accepted for one feedback note. */
  readonly maxNoteBytes: number
  /** Whether a submitted feedback auto-triggers analysis. */
  readonly trigger: 'auto' | 'manual'
  /** Maximum number of issues one analysis may produce. */
  readonly maxIssuesPerAnalysis: number
  /** Workspace-relative directory receiving issue documents. */
  readonly issueDir: string
  /** Workspace-relative directory receiving proposal drafts. */
  readonly proposalDir: string
  /** Prefix for newly created plugin names. */
  readonly pluginPrefix: string
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    selfEvolve: SelfEvolveService
  }
}

/** Validated feedback text or one explicit request failure. */
type ResolvedNote =
  | { readonly ok: true; readonly text: string }
  | {
    readonly ok: false
    readonly error: { readonly code: 'note-blank' } | { readonly code: 'note-too-large'; readonly maxBytes: number; readonly actualBytes: number }
  }

/** Validate the one deployment-varying limit at the configuration boundary. */
function resolveMaxNoteBytes(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(`self-evolve: maxNoteBytes must be a positive safe integer, got ${String(value)}`)
  }
  return value
}

/** Validate feedback text against the configured UTF-8 byte bound. */
function resolveNote(text: string, maxNoteBytes: number): ResolvedNote {
  const trimmed = text.trim()
  if (trimmed.length === 0) {
    return { ok: false, error: { code: 'note-blank' } }
  }
  const actualBytes = Buffer.byteLength(trimmed, 'utf8')
  if (actualBytes > maxNoteBytes) {
    return { ok: false, error: { code: 'note-too-large', maxBytes: maxNoteBytes, actualBytes } }
  }
  return { ok: true, text: trimmed }
}

/** Whether the session recorded both a start and an end for the requested turn. */
function hasCompletedTurn(session: Session, turn: number): boolean {
  let started = false
  let ended = false
  for (const event of session.events) {
    if (event.type === 'turn/start' && event.data.turn === turn) started = true
    if (event.type === 'turn/end' && event.data.turn === turn) ended = true
  }
  return started && ended
}

/**
 * Host service owning the self-evolution loop: feedback recording now, and
 * analysis / issue / safety-gate orchestration across later milestones.
 */
export class SelfEvolveService extends TypertRemoteService {
  static inject = ['sessions', 'storageDomain']

  /** Loader validation for the required note-size policy. */
  static Config: s<Config> = s.object({
    maxNoteBytes: s.number().step(1).min(1).required(),
    trigger: s.union(['auto', 'manual']).required(),
    maxIssuesPerAnalysis: s.number().step(1).min(1).required(),
    issueDir: s.string().required(),
    proposalDir: s.string().required(),
    pluginPrefix: s.string().required(),
  })

  private readonly maxNoteBytes: number
  private readonly trigger: 'auto' | 'manual'
  private readonly maxIssuesPerAnalysis: number
  private readonly issueDir: string
  private readonly proposalDir: string
  private readonly pluginPrefix: string
  private feedbackTable?: KvTable<FeedbackId, EvolveFeedbackItem>
  private issueTable?: KvTable<IssueId, EvolveIssue>
  private analysisTable?: KvTable<AnalysisId, EvolveAnalysis>
  private draftTable?: KvTable<IssueId, EvolveDraft>
  private safetyTable?: KvTable<ReportId, EvolveSafetyReport>
  private readonly draftInFlight = new Map<IssueId, Promise<GeneratePluginDraftResult>>()

  /**
   * @param ctx - Host context carrying the session store and storage-domain form.
   * @param config - Required note-size policy.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'selfEvolve')
    this.maxNoteBytes = resolveMaxNoteBytes(config.maxNoteBytes)
    this.trigger = config.trigger
    this.maxIssuesPerAnalysis = config.maxIssuesPerAnalysis
    this.issueDir = config.issueDir
    this.proposalDir = config.proposalDir
    this.pluginPrefix = config.pluginPrefix
  }

  /** Open and own the one self-evolution domain. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(selfEvolveDomainSpec)
    this.ctx.effect(() => async () => { await domain.close() }, 'self-evolve.domainClose')
    this.feedbackTable = domain.table('feedbacks')
    this.issueTable = domain.table('issues')
    this.analysisTable = domain.table('analyses')
    this.draftTable = domain.table('drafts')
    this.safetyTable = domain.table('safety_reports')
  }

  /**
   * Record one turn-level feedback item as a durable log event plus a domain
   * row. Analysis is not started here; the M1 milestone wires that on top of
   * the recorded feedback.
   * @param request - session, turn, and feedback text.
   * @returns the committed feedback id or an explicit business failure.
   */
  @Remote('submitFeedback')
  async submitFeedback(request: SubmitFeedbackRequest): Promise<SubmitFeedbackResult> {
    const note = resolveNote(request.text, this.maxNoteBytes)
    if (!note.ok) return { ok: false, error: note.error }

    const session = this.ctx.sessions.get(request.sessionId)
    if (session === undefined) {
      return { ok: false, error: { code: 'session-not-found', sessionId: request.sessionId } }
    }
    if (!hasCompletedTurn(session, request.turn)) {
      return { ok: false, error: { code: 'turn-not-found', sessionId: request.sessionId, turn: request.turn } }
    }

    const feedbackId = randomUUID() as FeedbackId
    const appended = session.append('evolve/feedback', {
      feedbackId,
      turn: request.turn,
      text: note.text,
    })

    const item: EvolveFeedbackItem = Object.freeze({
      feedbackId,
      sessionId: request.sessionId,
      turn: request.turn,
      text: note.text,
      seq: appended.seq,
      createdAt: Date.now(),
    })
    await this.requireFeedbackTable().put(feedbackId, item)
    if (this.trigger === 'auto') {
      void this.analyzeFeedback(session, { feedbackId, turn: request.turn, text: note.text })
    }
    return { ok: true, feedbackId }
  }

  /**
   * Analyze one feedback item through the optional driver and persist the
   * resulting issues and analysis run. Fire-and-forget from submitFeedback;
   * a missing driver leaves the feedback recorded without analysis.
   */
  private async analyzeFeedback(
    session: Session,
    feedback: { readonly feedbackId: FeedbackId; readonly turn: number; readonly text: string },
  ): Promise<void> {
    const driver = this.ctx.get('selfEvolveAnalysisDriver')
    if (driver === undefined) return

    const analysisId = randomUUID() as AnalysisId
    const started: EvolveAnalysis = Object.freeze({
      analysisId,
      feedbackIds: [feedback.feedbackId],
      status: 'running',
      startedAt: Date.now(),
    })
    await this.requireAnalysisTable().put(analysisId, started)
    session.append('evolve/analysis', { analysisId, feedbackId: feedback.feedbackId, status: 'running' })

    try {
      const result = await driver.analyze(session, {
        feedbackId: feedback.feedbackId,
        sessionId: session.id,
        turn: feedback.turn,
        text: feedback.text,
      })

      const issueIds: IssueId[] = []
      for (const proposed of result.issues.slice(0, this.maxIssuesPerAnalysis)) {
        const issueId = randomUUID() as IssueId
        const issue: EvolveIssue = Object.freeze({
          issueId,
          feedbackIds: [feedback.feedbackId],
          analysisId,
          title: proposed.title,
          description: proposed.description,
          suggestion: proposed.suggestion,
          kind: proposed.kind,
          ...(proposed.target === undefined ? {} : { target: proposed.target }),
          evidence: proposed.evidence,
          effort: proposed.effort,
          priority: proposed.priority,
          confidence: proposed.confidence,
          status: 'pending',
          createdAt: Date.now(),
        })
        await this.requireIssueTable().put(issueId, issue)
        await writeIssueDocument(session.header.cwd ?? process.cwd(), this.issueDir, issue)
        issueIds.push(issueId)
      }

      const done: EvolveAnalysis = Object.freeze({
        analysisId,
        feedbackIds: [feedback.feedbackId],
        status: 'done',
        summary: result.summary,
        issueIds,
        startedAt: started.startedAt,
        finishedAt: Date.now(),
      })
      await this.requireAnalysisTable().put(analysisId, done)
      session.append('evolve/analysis', { analysisId, feedbackId: feedback.feedbackId, status: 'done' })
    } catch (error) {
      const failed: EvolveAnalysis = Object.freeze({
        analysisId,
        feedbackIds: [feedback.feedbackId],
        status: 'failed',
        error: { name: error instanceof Error ? error.name : 'Error', code: 'ANALYSIS_FAILED' },
        startedAt: started.startedAt,
        finishedAt: Date.now(),
      })
      await this.requireAnalysisTable().put(analysisId, failed)
      session.append('evolve/analysis', { analysisId, feedbackId: feedback.feedbackId, status: 'failed' })
    }
  }

  /**
   * Promote one issue into an Agent Note proposal draft on disk, then advance
   * its status to processing.
   * @param request - issue identity.
   * @returns the written path or an explicit failure.
   */
  @Remote('generateProposal')
  async generateProposal(request: GenerateProposalRequest): Promise<GenerateProposalResult> {
    const table = this.requireIssueTable()
    const issue = table.get(request.issueId)
    if (issue === undefined) {
      return { ok: false, error: { code: 'issue-not-found', issueId: request.issueId } }
    }
    if (issue.status !== 'pending' && issue.status !== 'processing') {
      throw new Error(`self-evolve: cannot propose issue in status '${issue.status}'`)
    }
    const cwd = this.resolveIssueCwd(issue) ?? process.cwd()
    const path = await writeProposalDocument(cwd, this.proposalDir, issue)
    const next: EvolveIssue = Object.freeze({
      issueId: issue.issueId,
      feedbackIds: issue.feedbackIds,
      analysisId: issue.analysisId,
      title: issue.title,
      description: issue.description,
      suggestion: issue.suggestion,
      kind: issue.kind,
      ...(issue.target === undefined ? {} : { target: issue.target }),
      evidence: issue.evidence,
      effort: issue.effort,
      priority: issue.priority,
      confidence: issue.confidence,
      status: 'processing',
      createdAt: issue.createdAt,
      actedAt: Date.now(),
    })
    await table.put(request.issueId, next)
    return { ok: true, path }
  }

  /** Resolve the workspace root of the issue's first feedback's session. */
  private resolveIssueCwd(issue: EvolveIssue): string | undefined {
    const firstFeedbackId = issue.feedbackIds[0]
    if (firstFeedbackId === undefined) return undefined
    const feedback = this.requireFeedbackTable().get(firstFeedbackId)
    if (feedback === undefined) return undefined
    return this.ctx.sessions.get(feedback.sessionId)?.header.cwd
  }

  /** Resolve the origin session id of the issue's first feedback. */
  private resolveIssueSessionId(issueId: IssueId): SessionId | undefined {
    const issue = this.requireIssueTable().get(issueId)
    if (issue === undefined) return undefined
    const firstFeedbackId = issue.feedbackIds[0]
    if (firstFeedbackId === undefined) return undefined
    return this.requireFeedbackTable().get(firstFeedbackId)?.sessionId
  }

  /**
   * Generate one draft for an issue, idempotently: a persisted draft is returned
   * unchanged, and concurrent calls for the same issue share one in-flight
   * generation, so repeated clicks or cross-client retries never spawn a second
   * child.
   * @param request - issue, creation mode, and optional bump target.
   * @returns the draft identity and source, or an explicit failure.
   */
  @Remote('generatePluginDraft')
  async generatePluginDraft(request: GeneratePluginDraftRequest): Promise<GeneratePluginDraftResult> {
    const issue = this.requireIssueTable().get(request.issueId)
    if (issue === undefined) {
      return { ok: false, error: { code: 'issue-not-found', issueId: request.issueId } }
    }

    const existing = this.requireDraftTable().get(request.issueId)
    if (existing !== undefined) {
      return { ok: true, draftId: existing.draftId, name: existing.name, mode: existing.mode, code: existing.code }
    }

    const inFlight = this.draftInFlight.get(request.issueId)
    if (inFlight !== undefined) return await inFlight

    const promise = this.doGeneratePluginDraft(issue, request)
    this.draftInFlight.set(request.issueId, promise)
    try {
      return await promise
    } finally {
      this.draftInFlight.delete(request.issueId)
    }
  }

  /**
   * Generate one draft from an accepted issue, kind-aware: plugin kinds resolve
   * a `jzl-`-prefixed plugin name (D1 / D10), while every other kind resolves a
   * `<kind>-<slug>` label. Source generation is delegated to the optional draft
   * driver, whose prompt produces the kind-appropriate artifact.
   * @param issue - the accepted issue.
   * @param request - creation mode and optional bump target.
   * @returns the draft identity and source, or an explicit failure.
   */
  private async doGeneratePluginDraft(issue: EvolveIssue, request: GeneratePluginDraftRequest): Promise<GeneratePluginDraftResult> {
    const isPlugin = issue.kind === 'new-plugin' || issue.kind === 'improve-plugin'
    let name: string
    try {
      if (isPlugin) {
        name = draftPluginName(request.mode, issue.title, this.pluginPrefix, request.target).name
      } else {
        name = `${issue.kind}-${slugify(issue.title)}`
      }
    } catch (error) {
      if (request.mode === 'bump-version' && request.target !== undefined) {
        return { ok: false, error: { code: 'invalid-target', target: request.target } }
      }
      throw error
    }

    const driver = this.ctx.get('selfEvolvePluginDraftDriver')
    if (driver === undefined) {
      return { ok: false, error: { code: 'driver-absent' } }
    }

    const sessionId = this.resolveIssueSessionId(request.issueId)
    if (sessionId === undefined) {
      throw new Error(`self-evolve: cannot resolve the origin session of issue '${request.issueId}'`)
    }

    const output = await driver.generate({
      issue,
      name,
      mode: request.mode,
      sessionId,
      ...(request.target === undefined ? {} : { target: request.target }),
    })
    const draftId = randomUUID() as DraftId
    const draft: EvolveDraft = Object.freeze({
      draftId,
      issueId: issue.issueId,
      name,
      mode: request.mode,
      code: output.code,
      createdAt: Date.now(),
    })
    await this.requireDraftTable().put(issue.issueId, draft)
    return { ok: true, draftId, name, mode: request.mode, code: output.code }
  }

  /**
   * Approve and mount a safety-cleared plugin draft. Mounting runs through the
   * optional dynamic Cordis runner; without one the draft is approved but not
   * mounted.
   * @param request - draft, its safety report, and resolved name/source.
   * @returns whether the draft mounted, or a safety-gate refusal.
   */
  @Remote('approveAndMount')
  async approveAndMount(request: ApproveAndMountRequest): Promise<ApproveAndMountResult> {
    const report = this.requireSafetyTable().get(request.reportId)
    if (report === undefined) {
      return { ok: false, error: { code: 'safety-not-passed', result: 'needs-review' } }
    }
    // `needs-review` does not block mounting — the human reviewer is the one
    // approving here. Only a hard `fail` closes the gate.
    if (report.result === 'fail') {
      return { ok: false, error: { code: 'safety-not-passed', result: 'fail' } }
    }

    const runner = this.ctx.get('dynamicCordisRunner') as DynamicCordisMount | undefined
    const agent = this.ctx.get('agents')?.get(request.sessionId)
    if (runner === undefined || agent === undefined) {
      return { ok: true, mounted: false }
    }

    // Create-new mints a fresh plugin under the semantic prefix; bump-version
    // appends a package to the existing plugin named by `target`.
    let selector: { readonly kind: 'new'; readonly idPrefix: string } | { readonly kind: 'existing'; readonly pluginId: string }
    let runMode: 'run' | 'update'
    if (request.mode === 'bump-version') {
      const target = request.target
      if (target === undefined) {
        throw new Error('self-evolve: bump-version mount requires a target plugin name')
      }
      const resolved = this.resolveBumpTarget(runner, agent, target)
      if (resolved === undefined) {
        return { ok: false, error: { code: 'target-not-found', target } }
      }
      selector = { kind: 'existing', pluginId: resolved.pluginId }
      runMode = resolved.hasCurrent ? 'update' : 'run'
    } else {
      selector = { kind: 'new', idPrefix: this.pluginPrefix }
      runMode = 'run'
    }

    const receipt = runner.define({
      sessionId: request.sessionId,
      plugin: selector,
      name: request.name,
      purpose: `self-evolve generated plugin: ${request.name}`,
      code: { host: request.code },
    })
    const response = await runner.run(agent, receipt.pluginId, receipt.packageId, runMode)
    if (!response.ok) {
      return {
        ok: false,
        error: {
          code: 'run-failed',
          ...(response.reason === undefined ? {} : { reason: response.reason }),
          ...(response.message === undefined ? {} : { message: response.message }),
        },
      }
    }
    return { ok: true, mounted: true }
  }

  /**
   * Resolve a bump target's plugin name to its stable pluginId within the
   * reviewing session, plus whether it has a current version (which selects the
   * `update` run mode over the first-run `run` mode).
   * @param runner - the dynamic Cordis runner.
   * @param agent - the reviewing agent whose session owns the plugin.
   * @param target - the `jzl-*` plugin name to append to.
   * @returns the pluginId and current-version flag, or undefined when absent.
   */
  private resolveBumpTarget(
    runner: DynamicCordisMount,
    agent: unknown,
    target: string,
  ): { readonly pluginId: string; readonly hasCurrent: boolean } | undefined {
    for (const plugin of runner.listPlugins(agent)) {
      if (plugin.name === target || plugin.packages.some(pkg => pkg.name === target)) {
        return { pluginId: plugin.pluginId, hasCurrent: plugin.currentPackageId !== undefined }
      }
    }
    return undefined
  }

  /**
   * Run the static safety gate over one plugin draft and persist the report.
   * The LLM review and sandbox smoke run layer on top in the M3 driver.
   * @param request - draft identity and source.
   * @returns the safety report.
   */
  @Remote('runSafetyCheck')
  async runSafetyCheck(request: RunSafetyCheckRequest): Promise<RunSafetyCheckResult> {
    const checks = scanSafety(request.code).map(check => ({
      id: check.id,
      label: check.label,
      verdict: check.verdict,
      ...(check.detail === undefined ? {} : { detail: check.detail }),
    }))
    const report: EvolveSafetyReport = Object.freeze({
      reportId: randomUUID() as ReportId,
      draftId: request.draftId,
      result: foldSafetyVerdict(checks),
      checks,
      scannedAt: Date.now(),
    })
    await this.requireSafetyTable().put(report.reportId, report)
    return { ok: true, report }
  }

  /** Resolve the initialized durable safety table or fail a broken lifecycle. */
  private requireSafetyTable(): KvTable<ReportId, EvolveSafetyReport> {
    if (this.safetyTable === undefined) {
      throw new Error('self-evolve: durable domain is not initialized')
    }
    return this.safetyTable
  }

  /**
   * List every active issue across sessions — `pending` (undecided) and
   * `processing` (proposal generated, awaiting draft/safety/mount) — in
   * insertion order. `done` and `rejected` issues are excluded so the board
   * only carries work the user can still act on.
   * @returns the active issues.
   */
  @Remote('listPendingIssues')
  listPendingIssues(): ListPendingIssuesResult {
    const issues: EvolveIssue[] = []
    for (const [, issue] of this.requireIssueTable().entries()) {
      if (issue.status === 'pending' || issue.status === 'processing') issues.push(issue)
    }
    return { issues }
  }

  /**
   * Read one analysis run by id.
   * @param request - analysis identity.
   * @returns the analysis, or null when unknown.
   */
  @Remote('getAnalysis')
  getAnalysis(request: GetAnalysisRequest): GetAnalysisResult {
    return { analysis: this.requireAnalysisTable().get(request.analysisId) ?? null }
  }

  /**
   * Read one issue's persisted pipeline progress — its latest draft and the
   * safety report scanned from that draft — so the review board can resume
   * after a reload.
   * @param request - issue identity.
   * @returns the draft and report, either nullable.
   */
  @Remote('getIssueProgress')
  getIssueProgress(request: GetIssueProgressRequest): GetIssueProgressResult {
    const draft = this.requireDraftTable().get(request.issueId) ?? null
    const report = draft === null ? null : this.resolveSafetyReport(draft.draftId)
    return { draft, report }
  }

  /** Find the safety report scanned from one draft id, or null. */
  private resolveSafetyReport(draftId: DraftId): EvolveSafetyReport | null {
    for (const [, candidate] of this.requireSafetyTable().entries()) {
      if (candidate.draftId === draftId) return candidate
    }
    return null
  }

  /**
   * Advance one issue through the decision lifecycle.
   * @param request - issue identity and desired status.
   * @returns the committed issue.
   */
  @Remote('setIssueStatus')
  async setIssueStatus(request: SetIssueStatusRequest): Promise<SetIssueStatusResult> {
    const table = this.requireIssueTable()
    const issue = table.get(request.issueId)
    if (issue === undefined) {
      throw new Error(`self-evolve: issue '${request.issueId}' not found`)
    }
    if (request.status !== issue.status && !LEGAL_TRANSITIONS[issue.status].includes(request.status)) {
      throw new Error(`self-evolve: illegal issue transition '${issue.status}' -> '${request.status}'`)
    }
    if (request.status === 'done') {
      const draft = this.requireDraftTable().get(request.issueId)
      const report = draft === undefined ? null : this.resolveSafetyReport(draft.draftId)
      if (report === null) {
        throw new Error('self-evolve: cannot mark an issue done before running the safety gate')
      }
      if (report.result === 'fail') {
        throw new Error('self-evolve: cannot mark an issue done when the safety gate failed')
      }
    }
    const next: EvolveIssue = Object.freeze({
      issueId: issue.issueId,
      feedbackIds: issue.feedbackIds,
      analysisId: issue.analysisId,
      title: issue.title,
      description: issue.description,
      suggestion: issue.suggestion,
      kind: issue.kind,
      ...(issue.target === undefined ? {} : { target: issue.target }),
      evidence: issue.evidence,
      effort: issue.effort,
      priority: issue.priority,
      confidence: issue.confidence,
      status: request.status,
      createdAt: issue.createdAt,
      ...(request.status === 'pending' ? {} : { actedAt: Date.now() }),
    })
    await table.put(request.issueId, next)
    return { ok: true, issue: next }
  }

  /** Resolve the initialized durable feedback table or fail a broken lifecycle. */
  private requireFeedbackTable(): KvTable<FeedbackId, EvolveFeedbackItem> {
    if (this.feedbackTable === undefined) {
      throw new Error('self-evolve: durable domain is not initialized')
    }
    return this.feedbackTable
  }

  /** Resolve the initialized durable issue table or fail a broken lifecycle. */
  private requireIssueTable(): KvTable<IssueId, EvolveIssue> {
    if (this.issueTable === undefined) {
      throw new Error('self-evolve: durable domain is not initialized')
    }
    return this.issueTable
  }

  /** Resolve the initialized durable analysis table or fail a broken lifecycle. */
  private requireAnalysisTable(): KvTable<AnalysisId, EvolveAnalysis> {
    if (this.analysisTable === undefined) {
      throw new Error('self-evolve: durable domain is not initialized')
    }
    return this.analysisTable
  }

  /** Resolve the initialized durable draft table or fail a broken lifecycle. */
  private requireDraftTable(): KvTable<IssueId, EvolveDraft> {
    if (this.draftTable === undefined) {
      throw new Error('self-evolve: durable domain is not initialized')
    }
    return this.draftTable
  }
}

export default SelfEvolveService
