/**
 * Subagent-backed analysis driver: reduces a turn digest, drives a one-shot
 * child through `ctx.subagents`, and projects the structured result into
 * improvement points. Registered as an optional driver provider; absent from a
 * composition, feedback only records.
 * @module @deepseek-ai/dsh-self-evolve/src/analysis/subagent-driver
 */

import { Context } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import { z } from 'zod'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subagent'
import type { ObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import type { AnalysisDriver, AnalysisInput, AnalysisResult } from './driver.ts'
import { analysisOutputSchema } from './driver.ts'
import { buildTurnDigest } from './digest.ts'
import { buildAnalysisPrompt } from './prompt.ts'
import { redactDigest } from './redact.ts'

/** Deployment policy for the subagent analysis driver. */
export interface Config {
  /** Named subagent provider to delegate to (e.g. `spawn`). */
  readonly provider: string
  /** Transcript character budget for the digest. */
  readonly maxDigestChars: number
  /** Maximum issues one analysis may propose. */
  readonly maxIssuesPerAnalysis: number
}

export const name = 'self-evolve-subagent-driver'
export const inject = ['agents', 'subagents']

export const Config: s<Config> = s.object({
  provider: s.string().required(),
  maxDigestChars: s.number().step(1).min(1).required(),
  maxIssuesPerAnalysis: s.number().step(1).min(1).required(),
})

/**
 * Register the subagent driver as the optional analysis capability.
 * @param ctx - host context carrying the agent and subagent registries.
 * @param config - provider name and digest/issue bounds.
 */
export function apply(ctx: Context, config: Config): void {
  const driver = new SubagentAnalysisDriver(ctx, config)
  ctx.effect(() => ctx.provide('selfEvolveAnalysisDriver', driver), 'self-evolve: analysis driver')
}

/** Runtime schema mirroring {@link analysisOutputSchema}, applied to the child output. */
const analyzedIssueSchema = z.object({
  title: z.string(),
  description: z.string(),
  suggestion: z.string(),
  kind: z.enum(['new-plugin', 'improve-plugin', 'config', 'prompt', 'tool', 'ux', 'architecture', 'other']),
  target: z.string().optional(),
  evidence: z.array(z.string()),
  effort: z.enum(['S', 'M', 'L', 'XL']),
  priority: z.enum(['P0', 'P1', 'P2']),
  confidence: z.number(),
})

const analysisResultSchema = z.object({
  summary: z.string(),
  issues: z.array(analyzedIssueSchema),
})

/**
 * Validate and project the child's structured output into the driver contract.
 * @param structured - the child's captured output.
 * @param maxIssues - maximum issues to project.
 * @returns the projected analysis result.
 */
export function projectAnalysisResult(structured: unknown, maxIssues: number): AnalysisResult {
  const parsed = analysisResultSchema.safeParse(structured)
  if (!parsed.success) {
    throw new Error('self-evolve: analysis result failed schema validation')
  }
  return {
    summary: parsed.data.summary,
    issues: parsed.data.issues.slice(0, maxIssues).map(issue => ({
      title: issue.title,
      description: issue.description,
      suggestion: issue.suggestion,
      kind: issue.kind,
      ...(issue.target === undefined ? {} : { target: issue.target }),
      evidence: issue.evidence,
      effort: issue.effort,
      priority: issue.priority,
      confidence: issue.confidence,
    })),
  }
}

/** The default analysis driver: digest → subagent → structured issues. */
export class SubagentAnalysisDriver implements AnalysisDriver {
  constructor(
    private readonly ctx: Context,
    private readonly config: Config,
  ) {}

  async analyze(session: Session, input: AnalysisInput): Promise<AnalysisResult> {
    const parent = this.ctx.agents.get(session.id)
    if (parent === undefined) {
      throw new Error(`self-evolve: no live agent for session '${session.id}'`)
    }

    const digest = buildTurnDigest(session, input.turn, this.config.maxDigestChars)
    const promptText = buildAnalysisPrompt(input.text, {
      ...digest,
      transcript: redactDigest(digest.transcript),
    })

    const run = await this.ctx.subagents.start(this.config.provider, {
      label: 'self-evolve-analysis',
      prompt: [{ type: 'text', text: promptText }],
      parent,
      signal: new AbortController().signal,
      outputSchema: analysisOutputSchema as unknown as ObjectJsonSchema,
    })

    try {
      const result = await run.result
      if (result.stopReason !== 'completed') {
        throw new Error(`self-evolve: analysis run ended with stop reason '${result.stopReason}'`)
      }
      return projectAnalysisResult(result.structured, this.config.maxIssuesPerAnalysis)
    } finally {
      await run.dispose()
    }
  }
}
