/**
 * Agent Note rendering for the action pipeline: one accepted issue becomes a
 * `proposed/` Agent Note draft following the harness's canonical format. Pure
 * function of the issue record; the caller owns the filesystem write.
 * @module @deepseek-ai/dsh-self-evolve/src/action/agent-note
 */

import type { EvolveIssue } from '../types.ts'

/**
 * Render one issue as a proposed Agent Note draft. Problem and Proposal map
 * directly from the issue; the decision-only sections stay as explicit TODO
 * markers for the human author to complete before the note enters review.
 * @param issue - the issue to propose.
 * @returns the complete Agent Note text, trailing newline included.
 */
export function renderAgentNote(issue: EvolveIssue): string {
  const evidence = issue.evidence.map(item => `- ${item}`).join('\n')
  return [
    `# Agent Note: ${issue.title}`,
    '',
    'Status: proposed',
    '',
    '## Problem',
    issue.description,
    '',
    '## Proposal',
    issue.suggestion,
    '',
    '## Evidence',
    evidence,
    '',
    '## Alternatives considered',
    '<!-- TODO: 补充备选方案（每个方案一段，说明为何落选） -->',
    '',
    '## Acceptance criteria',
    '<!-- TODO: 补充可观测的完成标准 -->',
    '',
    '## Risks',
    '<!-- TODO: 补充风险与取舍 -->',
    '',
  ].join('\n')
}
