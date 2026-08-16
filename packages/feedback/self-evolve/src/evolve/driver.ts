/**
 * Plugin-draft driver seam: turns an accepted issue into plugin source. The
 * default implementation drives a subagent; tests inject a mock so the
 * naming + safety pipeline is testable without a live model.
 * @module @deepseek-ai/dsh-self-evolve/src/evolve/driver
 */

import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { EvolveIssue } from '../types.ts'

/** What one draft generation consumes. */
export interface PluginDraftInput {
  readonly issue: EvolveIssue
  readonly name: string
  readonly mode: 'create-new' | 'bump-version'
  /** Origin session of the issue's first feedback, resolved for the driver. */
  readonly sessionId: SessionId
  readonly target?: string
}

/** What one draft generation produces. */
export interface PluginDraftOutput {
  readonly code: string
}

/** Optional capability: generates plugin source for one accepted issue. */
export interface PluginDraftDriver {
  /**
   * Generate plugin source for one issue.
   * @param input - issue, resolved name, and creation mode.
   * @returns the generated source.
   */
  generate(input: PluginDraftInput): Promise<PluginDraftOutput>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Optional plugin-draft driver; absent means no plugin evolution. */
    selfEvolvePluginDraftDriver?: PluginDraftDriver
  }
}
