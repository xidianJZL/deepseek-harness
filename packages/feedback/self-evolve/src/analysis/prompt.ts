/**
 * Analysis-prompt assembly: frames one turn digest plus the human feedback as
 * the analysis subagent's user message. Pure function of its inputs.
 * @module @deepseek-ai/dsh-self-evolve/src/analysis/prompt
 */

import type { TurnDigest } from './digest.ts'

/**
 * Build the analysis subagent's single user message. The role and output
 * contract stay in the child's persona/system prompt; this text carries only
 * the evidence (feedback + digest + signals).
 * @param feedback - the human feedback text.
 * @param digest - the redacted turn digest.
 * @returns the complete prompt text.
 */
export function buildAnalysisPrompt(feedback: string, digest: TurnDigest): string {
  const signalLines: string[] = [`- turn end reason: ${digest.signals.endReason}`]
  for (const [name, count] of digest.signals.toolCalls) {
    signalLines.push(`- tool call: ${name} (${count})`)
  }
  for (const [key, count] of digest.signals.toolErrors) {
    signalLines.push(`- tool error: ${key} (${count})`)
  }

  return [
    '分析以下 DeepSeek Harness（DSH）会话轮次，找出可改进点。',
    '',
    '## 用户反馈',
    feedback,
    '',
    '## 本轮日志摘要',
    digest.transcript === '' ? '（空）' : digest.transcript,
    '',
    '## 信号摘要',
    ...signalLines,
    '',
  ].join('\n')
}
