/**
 * Cross-boundary ids and value types for feedback-driven self-evolution.
 * @module @deepseek-ai/dsh-self-evolve/types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Stable identity of one submitted feedback item. */
export type FeedbackId = Branded<'FeedbackId'>
/** Stable identity of one actionable improvement issue. */
export type IssueId = Branded<'IssueId'>
/** Stable identity of one analysis run. */
export type AnalysisId = Branded<'AnalysisId'>
/** Stable identity of one generated plugin draft (M3). */
export type DraftId = Branded<'DraftId'>
/** Stable identity of one safety-gate report (M3). */
export type ReportId = Branded<'ReportId'>

/** How an issue classifies the change it proposes. */
export type IssueKind =
  | 'new-plugin'
  | 'improve-plugin'
  | 'config'
  | 'prompt'
  | 'tool'
  | 'ux'
  | 'architecture'
  | 'other'

/** Lifecycle of one issue through user decision and action. */
export type IssueStatus = 'pending' | 'processing' | 'done' | 'rejected'

/** Coarse implementation size for one issue. */
export type Effort = 'S' | 'M' | 'L' | 'XL'

/** Coarse ordering priority for one issue. */
export type Priority = 'P0' | 'P1' | 'P2'

/** One durable feedback record. */
export interface EvolveFeedbackItem {
  readonly feedbackId: FeedbackId
  readonly sessionId: SessionId
  readonly turn: number
  readonly text: string
  readonly seq: number
  readonly createdAt: number
}

/** One actionable improvement issue derived from analyzed feedback. */
export interface EvolveIssue {
  readonly issueId: IssueId
  readonly feedbackIds: readonly FeedbackId[]
  readonly analysisId: AnalysisId
  readonly title: string
  readonly description: string
  readonly suggestion: string
  readonly kind: IssueKind
  readonly target?: string
  readonly evidence: readonly string[]
  readonly effort: Effort
  readonly priority: Priority
  readonly confidence: number
  readonly status: IssueStatus
  readonly createdAt: number
  readonly actedAt?: number
}

/** One analysis run over one or more feedback items. */
export interface EvolveAnalysis {
  readonly analysisId: AnalysisId
  readonly feedbackIds: readonly FeedbackId[]
  readonly status: 'queued' | 'running' | 'done' | 'failed'
  readonly childSessionId?: SessionId
  readonly summary?: string
  readonly issueIds?: readonly IssueId[]
  readonly error?: { readonly name: string; readonly code: string }
  readonly startedAt: number
  readonly finishedAt?: number
}

/** One safety-gate verdict for a generated plugin draft (M3). */
export interface EvolveSafetyReport {
  readonly reportId: ReportId
  readonly draftId: DraftId
  readonly result: 'pass' | 'fail' | 'needs-review'
  readonly checks: readonly EvolveSafetyCheck[]
  readonly scannedAt: number
}

/** One checklist item in a safety report. */
export interface EvolveSafetyCheck {
  readonly id: string
  readonly label: string
  readonly verdict: 'pass' | 'fail' | 'needs-review'
  readonly detail?: string
}

/** One generated draft, persisted per issue for resumable review. */
export interface EvolveDraft {
  readonly draftId: DraftId
  readonly issueId: IssueId
  readonly name: string
  readonly mode: 'create-new' | 'bump-version'
  readonly code: string
  readonly createdAt: number
}

/** Request to read one issue's persisted pipeline progress. */
export interface GetIssueProgressRequest {
  readonly issueId: IssueId
}

/** Result of reading one issue's draft and safety report, either nullable. */
export interface GetIssueProgressResult {
  readonly draft: EvolveDraft | null
  readonly report: EvolveSafetyReport | null
}

/** Request to record one turn-level feedback item. */
export interface SubmitFeedbackRequest {
  /** Persisted live session the feedback describes. */
  readonly sessionId: SessionId
  /** Turn number the feedback addresses; must have started and ended. */
  readonly turn: number
  /** Human-authored feedback text. */
  readonly text: string
}

/** Successful feedback submission. */
export interface SubmitFeedbackOk {
  readonly ok: true
  readonly feedbackId: FeedbackId
}

/** One business failure for a feedback submission. */
export type SubmitFeedbackFailure =
  | { readonly code: 'session-not-found'; readonly sessionId: SessionId }
  | { readonly code: 'turn-not-found'; readonly sessionId: SessionId; readonly turn: number }
  | { readonly code: 'note-blank' }
  | { readonly code: 'note-too-large'; readonly maxBytes: number; readonly actualBytes: number }

/** Rejected feedback submission. */
export type SubmitFeedbackRejected = { readonly ok: false; readonly error: SubmitFeedbackFailure }

/** Result of recording one feedback item. */
export type SubmitFeedbackResult = SubmitFeedbackOk | SubmitFeedbackRejected
/** Result of listing every pending issue across sessions. */
export interface ListPendingIssuesResult {
  readonly issues: readonly EvolveIssue[]
}

/** Request to read one analysis run. */
export interface GetAnalysisRequest {
  readonly analysisId: AnalysisId
}

/** Result of reading one analysis run; null when unknown. */
export interface GetAnalysisResult {
  readonly analysis: EvolveAnalysis | null
}

/** Request to advance one issue through the decision lifecycle. */
export interface SetIssueStatusRequest {
  readonly issueId: IssueId
  readonly status: IssueStatus
}

/** Result of one issue status change. */
export interface SetIssueStatusResult {
  readonly ok: true
  readonly issue: EvolveIssue
}
/** Request to promote one issue into an Agent Note proposal draft. */
export interface GenerateProposalRequest {
  readonly issueId: IssueId
}

/** Result of generating one proposal draft. */
export type GenerateProposalResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly error: { readonly code: 'issue-not-found'; readonly issueId: IssueId } }
/** Request to run the static safety gate over one plugin draft. */
export interface RunSafetyCheckRequest {
  readonly draftId: DraftId
  /** The plugin draft source to scan. */
  readonly code: string
}

/** Result of one safety-gate run. */
export type RunSafetyCheckResult = {
  readonly ok: true
  readonly report: EvolveSafetyReport
}
/** Request to generate one plugin draft from an accepted issue. */
export interface GeneratePluginDraftRequest {
  readonly issueId: IssueId
  readonly mode: 'create-new' | 'bump-version'
  readonly target?: string
}

/** Failures for plugin-draft generation. */
export type GeneratePluginDraftFailure =
  | { readonly code: 'issue-not-found'; readonly issueId: IssueId }
  | { readonly code: 'driver-absent' }
  | { readonly code: 'invalid-target'; readonly target: string }

/** Result of generating one plugin draft. */
export type GeneratePluginDraftResult =
  | { readonly ok: true; readonly draftId: DraftId; readonly name: string; readonly mode: 'create-new' | 'bump-version'; readonly code: string }
  | { readonly ok: false; readonly error: GeneratePluginDraftFailure }

/** Request to approve and mount a safety-cleared plugin draft. */
export interface ApproveAndMountRequest {
  /** The live session the plugin mounts into (the reviewing session, not the origin). */
  readonly sessionId: SessionId
  readonly draftId: DraftId
  readonly reportId: ReportId
  readonly name: string
  readonly code: string
  /** How the draft was generated: create a new plugin or bump an existing one. */
  readonly mode: 'create-new' | 'bump-version'
  /** For bump-version, the existing `jzl-*` plugin name to append a package to. */
  readonly target?: string
}

/** Result of one approve-and-mount attempt. */
export type ApproveAndMountResult =
  | { readonly ok: true; readonly mounted: boolean }
  | { readonly ok: false; readonly error: { readonly code: 'safety-not-passed'; readonly result: 'fail' | 'needs-review' } }
  | { readonly ok: false; readonly error: { readonly code: 'target-not-found'; readonly target: string } }
  | { readonly ok: false; readonly error: { readonly code: 'run-failed'; readonly reason?: string; readonly message?: string } }
