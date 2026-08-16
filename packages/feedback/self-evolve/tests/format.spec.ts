import { describe, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { renderIssueDocument } from '../src/issues/format.ts'
import type { EvolveIssue } from '../src/types.ts'

function issue(overrides: Partial<EvolveIssue> = {}): EvolveIssue {
  return {
    issueId: 'issue-1' as unknown as EvolveIssue['issueId'],
    feedbackIds: ['fb-1'] as unknown as EvolveIssue['feedbackIds'],
    analysisId: 'anl-1' as unknown as EvolveIssue['analysisId'],
    title: 'bash tool should stream output',
    description: 'Long commands block the turn',
    suggestion: 'Stream incremental output',
    kind: 'improve-plugin',
    evidence: ['bash (1)', 'turn/end reason: max-tokens'],
    effort: 'M',
    priority: 'P1',
    confidence: 0.8,
    status: 'pending',
    createdAt: 1_700_000_000_000,
    ...overrides,
  }
}

describe('renderIssueDocument', () => {
  it('renders frontmatter with lifecycle facts', () => {
    const doc = renderIssueDocument(issue())
    expect(doc).toContain('id: issue-1')
    expect(doc).toContain('status: pending')
    expect(doc).toContain('priority: P1')
    expect(doc).toContain('kind: improve-plugin')
    expect(doc).toContain('effort: M')
    expect(doc).toContain('sourceFeedback: fb-1')
    expect(doc).toContain('analysis: anl-1')
  })

  it('renders the body sections', () => {
    const doc = renderIssueDocument(issue())
    expect(doc).toContain('# bash tool should stream output')
    expect(doc).toContain('## 问题描述')
    expect(doc).toContain('Long commands block the turn')
    expect(doc).toContain('## 修改建议')
    expect(doc).toContain('Stream incremental output')
    expect(doc).toContain('## 证据')
    expect(doc).toContain('- bash (1)')
  })

  it('omits the target line when absent', () => {
    const doc = renderIssueDocument(issue())
    expect(doc).not.toContain('target:')

    const withTarget = renderIssueDocument(issue({ target: '@deepseek-ai/dsh-tool-bash' }))
    expect(withTarget).toContain('target: @deepseek-ai/dsh-tool-bash')
  })

  it('is a pure function of its input', () => {
    const first = renderIssueDocument(issue())
    const second = renderIssueDocument(issue())
    expect(first).toBe(second)
  })

  it('never mentions the owning session', () => {
    const doc = renderIssueDocument(issue())
    expect(doc).not.toContain(String(SessionId('session-1')))
  })
})
