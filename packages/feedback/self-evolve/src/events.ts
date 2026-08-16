/**
 * Session-log event extensions for feedback-driven self-evolution. All three
 * events are log-only: no `surfaceOp`, never in derived model history.
 * @module @deepseek-ai/dsh-self-evolve/events
 */

// Establish the module reference so the declaration merge below augments the
// real SessionEventMap rather than declaring a fresh ambient module.
import type {} from '@deepseek-ai/dsh-session/types'

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * One submitted feedback item. Log-only and model-invisible; the
     * authoritative record also lives in the `self_evolve` storage domain.
     */
    'evolve/feedback': { feedbackId: string; turn: number; text: string }
    /** Lifecycle marker for one analysis run. Log-only. */
    'evolve/analysis': {
      analysisId: string
      feedbackId: string
      status: 'running' | 'done' | 'failed'
      childSessionId?: string
    }
    /** Safety-gate verdict marker for one plugin draft. Log-only. */
    'evolve/safety': { reportId: string; draftId: string; result: 'pass' | 'fail' | 'needs-review' }
  }
}
