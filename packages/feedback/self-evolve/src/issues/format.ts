/**
 * Issue-document rendering for the analysis pipeline: one improvement point
 * becomes one self-contained markdown file with a frontmatter header. Pure
 * function of the issue record — the caller owns the filesystem write.
 * @module @deepseek-ai/dsh-self-evolve/src/issues/format
 */

import type { EvolveIssue } from '../types.ts'

/**
 * Render one issue as a markdown document (frontmatter + body). The frontmatter
 * carries the machine-readable lifecycle facts; the body carries the human
 * problem, suggestion, and evidence.
 * @param issue - the analyzed issue record.
 * @returns the complete document text, trailing newline included.
 */
export function renderIssueDocument(issue: EvolveIssue): string {
  const frontmatter = [
    `id: ${issue.issueId}`,
    `status: ${issue.status}`,
    `priority: ${issue.priority}`,
    `kind: ${issue.kind}`,
    ...(issue.target === undefined ? [] : [`target: ${issue.target}`]),
    `effort: ${issue.effort}`,
    `createdAt: ${new Date(issue.createdAt).toISOString()}`,
    `sourceFeedback: ${issue.feedbackIds.join(',')}`,
    `analysis: ${issue.analysisId}`,
  ]
  const evidence = issue.evidence.map(item => `- ${item}`).join('\n')
  return [
    '---',
    ...frontmatter,
    '---',
    `# ${issue.title}`,
    '',
    '## 问题描述',
    issue.description,
    '',
    '## 修改建议',
    issue.suggestion,
    '',
    '## 证据',
    evidence,
    '',
  ].join('\n')
}
