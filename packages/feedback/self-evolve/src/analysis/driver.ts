/**
 * Analysis-driver seam: turns one feedback item plus its session into a
 * structured analysis result. The default implementation drives a subagent;
 * tests inject a mock driver so the feedback → issue pipeline is testable
 * without a live model.
 * @module @deepseek-ai/dsh-self-evolve/src/analysis/driver
 */

import type { Session } from '@deepseek-ai/dsh-session'
import type { Effort, FeedbackId, IssueKind, Priority } from '../types.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** What one analysis run consumes. */
export interface AnalysisInput {
  readonly feedbackId: FeedbackId
  readonly sessionId: SessionId
  readonly turn: number
  readonly text: string
}

/** One improvement point the analysis model proposed. */
export interface AnalyzedIssue {
  readonly title: string
  readonly description: string
  readonly suggestion: string
  readonly kind: IssueKind
  readonly target?: string
  readonly evidence: readonly string[]
  readonly effort: Effort
  readonly priority: Priority
  readonly confidence: number
}

/** The analysis model's whole output. */
export interface AnalysisResult {
  readonly summary: string
  readonly issues: readonly AnalyzedIssue[]
}

/** Optional capability: analyzes one feedback item into improvement points. */
export interface AnalysisDriver {
  /**
   * Analyze one feedback item against its turn digest.
   * @param session - the live session holding the target turn.
   * @param input - feedback identity and text.
   * @returns the structured analysis.
   */
  analyze(session: Session, input: AnalysisInput): Promise<AnalysisResult>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Optional analysis driver; absent means feedback only records. */
    selfEvolveAnalysisDriver?: AnalysisDriver
  }
}

/**
 * The object-rooted output schema the subagent driver requests. Kept here as
 * the single contract between the model output and the issue projection.
 */
export const analysisOutputSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          suggestion: { type: 'string' },
          kind: { type: 'string', enum: ['new-plugin', 'improve-plugin', 'config', 'prompt', 'tool', 'ux', 'architecture', 'other'] },
          target: { type: 'string' },
          evidence: { type: 'array', items: { type: 'string' } },
          effort: { type: 'string', enum: ['S', 'M', 'L', 'XL'] },
          priority: { type: 'string', enum: ['P0', 'P1', 'P2'] },
          confidence: { type: 'number' },
        },
        required: ['title', 'description', 'suggestion', 'kind', 'evidence', 'effort', 'priority', 'confidence'],
      },
    },
  },
  required: ['summary', 'issues'],
} as const
