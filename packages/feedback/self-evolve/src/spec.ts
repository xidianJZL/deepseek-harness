/**
 * Durable storage-domain declaration for feedback-driven self-evolution.
 * @module @deepseek-ai/dsh-self-evolve/src/spec
 */

import { z } from 'zod'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type {
  AnalysisId,
  DraftId,
  EvolveAnalysis,
  EvolveDraft,
  EvolveFeedbackItem,
  EvolveIssue,
  EvolveSafetyReport,
  FeedbackId,
  IssueId,
  ReportId,
} from './types.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

const sessionIdSchema = z.string().min(1).transform(value => value as SessionId)
const feedbackIdSchema = z.uuid().transform(value => value as FeedbackId)
const issueIdSchema = z.uuid().transform(value => value as IssueId)
const analysisIdSchema = z.uuid().transform(value => value as AnalysisId)
const draftIdSchema = z.uuid().transform(value => value as DraftId)
const reportIdSchema = z.uuid().transform(value => value as ReportId)

const issueKindSchema = z.enum(['new-plugin', 'improve-plugin', 'config', 'prompt', 'tool', 'ux', 'architecture', 'other'])
const issueStatusSchema = z.enum(['pending', 'processing', 'done', 'rejected'])
const effortSchema = z.enum(['S', 'M', 'L', 'XL'])
const prioritySchema = z.enum(['P0', 'P1', 'P2'])
const analysisStatusSchema = z.enum(['queued', 'running', 'done', 'failed'])
const verdictSchema = z.enum(['pass', 'fail', 'needs-review'])

/** Runtime schema for one durable feedback record. */
export const evolveFeedbackItemSchema = z.object({
  feedbackId: feedbackIdSchema,
  sessionId: sessionIdSchema,
  turn: z.number().int().nonnegative(),
  text: z.string().min(1),
  seq: z.number().int().nonnegative(),
  createdAt: nonNegativeSafeInteger,
}) as unknown as z.ZodType<EvolveFeedbackItem>

/** Runtime schema for one actionable improvement issue. */
export const evolveIssueSchema = z.object({
  issueId: issueIdSchema,
  feedbackIds: z.array(feedbackIdSchema),
  analysisId: analysisIdSchema,
  title: z.string().min(1),
  description: z.string(),
  suggestion: z.string(),
  kind: issueKindSchema,
  target: z.string().optional(),
  evidence: z.array(z.string()),
  effort: effortSchema,
  priority: prioritySchema,
  confidence: z.number().min(0).max(1),
  status: issueStatusSchema,
  createdAt: nonNegativeSafeInteger,
  actedAt: nonNegativeSafeInteger.optional(),
}) as unknown as z.ZodType<EvolveIssue>

/** Runtime schema for one analysis run. */
export const evolveAnalysisSchema = z.object({
  analysisId: analysisIdSchema,
  feedbackIds: z.array(feedbackIdSchema),
  status: analysisStatusSchema,
  childSessionId: sessionIdSchema.optional(),
  summary: z.string().optional(),
  issueIds: z.array(issueIdSchema).optional(),
  error: z.object({ name: z.string(), code: z.string() }).optional(),
  startedAt: nonNegativeSafeInteger,
  finishedAt: nonNegativeSafeInteger.optional(),
}) as unknown as z.ZodType<EvolveAnalysis>

/** Runtime schema for one persisted draft. */
export const evolveDraftSchema = z.object({
  draftId: draftIdSchema,
  issueId: issueIdSchema,
  name: z.string().min(1),
  mode: z.enum(['create-new', 'bump-version']),
  code: z.string(),
  createdAt: nonNegativeSafeInteger,
}) as unknown as z.ZodType<EvolveDraft>

/** Runtime schema for one safety-gate report. */
export const evolveSafetyReportSchema = z.object({
  reportId: reportIdSchema,
  draftId: draftIdSchema,
  result: verdictSchema,
  checks: z.array(z.object({
    id: z.string().min(1),
    label: z.string().min(1),
    verdict: verdictSchema,
    detail: z.string().optional(),
  })),
  scannedAt: nonNegativeSafeInteger,
}) as unknown as z.ZodType<EvolveSafetyReport>

/**
 * One durable domain holding feedback, issues, and analyses. The safety
 * reports table joins in the M3 milestone.
 */
export const selfEvolveDomainSpec = defineDomain({
  name: 'self_evolve',
  version: 0,
  tables: {
    feedbacks: domainTable<FeedbackId, EvolveFeedbackItem>(evolveFeedbackItemSchema),
    issues: domainTable<IssueId, EvolveIssue>(evolveIssueSchema),
    analyses: domainTable<AnalysisId, EvolveAnalysis>(evolveAnalysisSchema),
    drafts: domainTable<IssueId, EvolveDraft>(evolveDraftSchema),
    safety_reports: domainTable<ReportId, EvolveSafetyReport>(evolveSafetyReportSchema),
  },
})
