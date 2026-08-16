/**
 * Subagent-backed plugin-draft driver: turns an accepted issue into plugin
 * source through a one-shot child. Registered as an optional driver provider;
 * absent from a composition, draft generation reports `driver-absent`.
 * @module @deepseek-ai/dsh-self-evolve/src/evolve/draft-driver
 */

import { Context } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import { z } from 'zod'
import type {} from '@deepseek-ai/dsh-subagent'
import type { ObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import type { PluginDraftDriver, PluginDraftInput, PluginDraftOutput } from './driver.ts'
import { buildDraftPrompt } from './prompt.ts'

/** Deployment policy for the subagent draft driver. */
export interface Config {
  /** Named subagent provider to delegate to (e.g. `spawn`). */
  readonly provider: string
  /** Character budget for the issue text folded into the prompt. */
  readonly maxPromptChars: number
}

export const name = 'self-evolve-draft-driver'
export const inject = ['agents', 'subagents']

export const Config: s<Config> = s.object({
  provider: s.string().required(),
  maxPromptChars: s.number().step(1).min(1).required(),
})

/** Object-rooted output schema: the child emits a single `code` string. */
export const draftOutputSchema = {
  type: 'object',
  properties: {
    code: { type: 'string' },
  },
  required: ['code'],
} as const

const draftResultSchema = z.object({
  code: z.string(),
})

/**
 * Validate and project the child's structured output into the driver contract.
 * @param structured - the child's captured output.
 * @returns the projected draft output.
 */
export function projectDraftResult(structured: unknown): PluginDraftOutput {
  const parsed = draftResultSchema.safeParse(structured)
  if (!parsed.success) {
    throw new Error('self-evolve: draft result failed schema validation')
  }
  return { code: parsed.data.code }
}

/**
 * Register the subagent draft driver as the optional plugin-draft capability.
 * @param ctx - host context carrying the agent and subagent registries.
 * @param config - provider name and prompt budget.
 */
export function apply(ctx: Context, config: Config): void {
  const driver = new SubagentDraftDriver(ctx, config)
  ctx.effect(() => ctx.provide('selfEvolvePluginDraftDriver', driver), 'self-evolve: plugin-draft driver')
}

/** Keep the head and tail of the issue text, folding the middle into one marker. */
function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const head = Math.floor(maxChars / 2)
  const tail = maxChars - head
  return `${text.slice(0, head)}\n…（省略 ${text.length - maxChars} 字符）…\n${text.slice(-tail)}`
}

/** The default plugin-draft driver: issue → subagent → plugin source. */
export class SubagentDraftDriver implements PluginDraftDriver {
  constructor(
    private readonly ctx: Context,
    private readonly config: Config,
  ) {}

  async generate(input: PluginDraftInput): Promise<PluginDraftOutput> {
    // Parent the child from the origin session's live agent when it is still
    // around, else from any live root agent. The child has no tools and only
    // emits a `code` string, so any root agent with the standard coding persona
    // suffices — drafting must not depend on the origin session staying alive.
    const parent = this.ctx.agents.get(input.sessionId) ?? this.ctx.agents.roots()[0]
    if (parent === undefined) {
      throw new Error('self-evolve: no live agent to parent the draft subagent')
    }

    const promptText = buildDraftPrompt(
      { ...input.issue, description: truncate(input.issue.description, this.config.maxPromptChars) },
      input.name,
      input.mode,
    )

    const run = await this.ctx.subagents.start(this.config.provider, {
      label: 'self-evolve-draft',
      prompt: [{ type: 'text', text: promptText }],
      parent,
      signal: new AbortController().signal,
      outputSchema: draftOutputSchema as unknown as ObjectJsonSchema,
      // The draft child only produces a `code` string; every tool is removed so
      // it cannot read or modify the workspace as a side effect (a full agent
      // otherwise rewrites the very files the issue points at).
      toolFilter: { allow: [] },
    })

    try {
      const result = await run.result
      if (result.stopReason !== 'completed') {
        throw new Error(`self-evolve: draft run ended with stop reason '${result.stopReason}'`)
      }
      return projectDraftResult(result.structured)
    } finally {
      await run.dispose()
    }
  }
}
