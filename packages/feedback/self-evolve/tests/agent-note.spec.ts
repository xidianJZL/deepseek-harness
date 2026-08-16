import { describe, expect, it } from 'vitest'
import { renderAgentNote } from '../src/action/agent-note.ts'
import type { EvolveIssue } from '../src/types.ts'

function issue(overrides: Partial<EvolveIssue> = {}): EvolveIssue {
  return {
    issueId: 'issue-1' as unknown as EvolveIssue['issueId'],
    feedbackIds: ['fb-1'] as unknown as EvolveIssue['feedbackIds'],
    analysisId: 'anl-1' as unknown as EvolveIssue['analysisId'],
    title: 'stream bash output',
    description: 'long commands block the turn',
    suggestion: 'stream incremental output',
    kind: 'improve-plugin',
    evidence: ['bash (1)'],
    effort: 'M',
    priority: 'P1',
    confidence: 0.8,
    status: 'pending',
    createdAt: 1_700_000_000_000,
    ...overrides,
  }
}

describe('renderAgentNote', () => {
  it('renders a proposed Agent Note with the required sections', () => {
    const doc = renderAgentNote(issue())
    expect(doc.startsWith('# Agent Note: stream bash output')).toBe(true)
    expect(doc).toContain('Status: proposed')
    expect(doc).toContain('## Problem')
    expect(doc).toContain('long commands block the turn')
    expect(doc).toContain('## Proposal')
    expect(doc).toContain('stream incremental output')
    expect(doc).toContain('## Alternatives considered')
    expect(doc).toContain('## Acceptance criteria')
    expect(doc).toContain('## Risks')
  })

  it('carries the issue evidence', () => {
    const doc = renderAgentNote(issue())
    expect(doc).toContain('## Evidence')
    expect(doc).toContain('- bash (1)')
  })

  it('is a pure function of its input', () => {
    expect(renderAgentNote(issue())).toBe(renderAgentNote(issue()))
  })
})
