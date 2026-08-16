// @vitest-environment jsdom
// SelfEvolveSection: the pending-issue review board, driven purely through props.

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { SelfEvolveSection } from '../src/client/SelfEvolveSection.tsx'
import type { SelfEvolveSectionInjected, SelfEvolveSectionProps } from '../src/client/SelfEvolveSection.tsx'
import { zh } from '../src/client/locales.ts'
import type { EvolveIssue, IssueId } from '@deepseek-ai/dsh-self-evolve/types'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh) as unknown as SelfEvolveSectionInjected['t']
const ok = true as const

function issue(over: Partial<EvolveIssue> = {}): EvolveIssue {
  return {
    issueId: 'issue-1' as IssueId,
    feedbackIds: ['fb-1'],
    analysisId: 'a-1',
    title: 'improve diff',
    description: 'hard to read',
    suggestion: 'increase contrast',
    kind: 'ux',
    evidence: ['e'],
    effort: 'S',
    priority: 'P2',
    confidence: 0.7,
    status: 'pending',
    createdAt: 0,
    ...over,
  } as EvolveIssue
}

function makeProps(): SelfEvolveSectionInjected & { useSessions: SelfEvolveSectionProps['useSessions'] } {
  return {
    t,
    listPendingIssues: vi.fn<SelfEvolveSectionInjected['listPendingIssues']>(() => Promise.resolve({ ok, value: { issues: [issue()] } })),
    setIssueStatus: vi.fn<SelfEvolveSectionInjected['setIssueStatus']>(() => Promise.resolve({ ok, value: { ok, issue: issue() } })),
    generateProposal: vi.fn<SelfEvolveSectionInjected['generateProposal']>(() => Promise.resolve({ ok, value: { ok, path: '/p' } })),
    generatePluginDraft: vi.fn<SelfEvolveSectionInjected['generatePluginDraft']>(() => Promise.resolve({ ok, value: { ok, draftId: 'd-1' as never, name: 'jzl-x', mode: 'create-new' as const, code: 'export const name = "jzl-x"' } })),
    getIssueProgress: vi.fn<SelfEvolveSectionInjected['getIssueProgress']>(() => Promise.resolve({ ok, value: { draft: null, report: null } })),
    runSafetyCheck: vi.fn<SelfEvolveSectionInjected['runSafetyCheck']>(() => Promise.resolve({ ok, value: { ok, report: { reportId: 'r-1' as never, draftId: 'd-1' as never, result: 'pass' as const, checks: [], scannedAt: 0 } } })),
    approveAndMount: vi.fn<SelfEvolveSectionInjected['approveAndMount']>(() => Promise.resolve({ ok, value: { ok, mounted: true } })),
    useSessions: sel => sel({ current: undefined }),
  }
}

describe('SelfEvolveSection', () => {
  it('lists pending issues', async () => {
    const p = makeProps()
    render(<SelfEvolveSection {...p as unknown as SelfEvolveSectionProps} />)
    expect(await screen.findByText('improve diff')).toBeTruthy()
  })

  it('drives the proposal action with the issue id', async () => {
    const p = makeProps()
    render(<SelfEvolveSection {...p as unknown as SelfEvolveSectionProps} />)
    fireEvent.click(await screen.findByRole('button', { name: '生成提案' }))
    await waitFor(() => expect(p.generateProposal).toHaveBeenCalledWith({ issueId: 'issue-1' }))
  })

  it('refreshes the issue list after a successful proposal', async () => {
    const p = makeProps()
    render(<SelfEvolveSection {...p as unknown as SelfEvolveSectionProps} />)
    await waitFor(() => expect(p.listPendingIssues).toHaveBeenCalledTimes(1))
    fireEvent.click(await screen.findByRole('button', { name: '生成提案' }))
    await waitFor(() => expect(p.listPendingIssues).toHaveBeenCalledTimes(2))
  })

  it('falls back to create-new for an improve-plugin issue without a jzl target', async () => {
    const p = makeProps()
    p.listPendingIssues = vi.fn(() => Promise.resolve({ ok, value: { issues: [issue({ kind: 'improve-plugin' })] } }))
    render(<SelfEvolveSection {...p as unknown as SelfEvolveSectionProps} />)
    fireEvent.click(await screen.findByRole('button', { name: '生成草稿' }))
    await waitFor(() => expect(p.generatePluginDraft).toHaveBeenCalledWith({ issueId: 'issue-1', mode: 'create-new' }))
  })

  it('bumps an improve-plugin issue with a jzl target', async () => {
    const p = makeProps()
    p.listPendingIssues = vi.fn(() => Promise.resolve({ ok, value: { issues: [issue({ kind: 'improve-plugin', target: 'jzl-cli-health' })] } }))
    render(<SelfEvolveSection {...p as unknown as SelfEvolveSectionProps} />)
    fireEvent.click(await screen.findByRole('button', { name: '生成草稿' }))
    await waitFor(() => expect(p.generatePluginDraft).toHaveBeenCalledWith({ issueId: 'issue-1', mode: 'bump-version', target: 'jzl-cli-health' }))
  })

  it('mounts a create-new draft with mode create-new', async () => {
    const p = makeProps()
    p.useSessions = sel => sel({ current: 'session-1' as never })
    p.listPendingIssues = vi.fn(() => Promise.resolve({ ok, value: { issues: [issue({ kind: 'new-plugin' })] } }))
    p.getIssueProgress = vi.fn(() => Promise.resolve({
      ok,
      value: {
        draft: { draftId: 'd-1' as never, issueId: 'issue-1' as IssueId, name: 'jzl-x', mode: 'create-new' as const, code: 'return { name: "jzl-x" }', createdAt: 0 },
        report: { reportId: 'r-1' as never, draftId: 'd-1' as never, result: 'pass' as const, checks: [], scannedAt: 0 },
      },
    }))
    render(<SelfEvolveSection {...p as unknown as SelfEvolveSectionProps} />)
    fireEvent.click(await screen.findByRole('button', { name: '批准挂载' }))
    await waitFor(() => expect(p.approveAndMount).toHaveBeenCalledWith({
      sessionId: 'session-1',
      draftId: 'd-1',
      reportId: 'r-1',
      name: 'jzl-x',
      mode: 'create-new',
      code: 'return { name: "jzl-x" }',
    }))
  })

  it('mounts a bump-version draft with mode bump-version and its target', async () => {
    const p = makeProps()
    p.useSessions = sel => sel({ current: 'session-1' as never })
    p.listPendingIssues = vi.fn(() => Promise.resolve({ ok, value: { issues: [issue({ kind: 'improve-plugin', target: 'jzl-cli-health' })] } }))
    p.getIssueProgress = vi.fn(() => Promise.resolve({
      ok,
      value: {
        draft: { draftId: 'd-1' as never, issueId: 'issue-1' as IssueId, name: 'jzl-cli-health', mode: 'bump-version' as const, code: 'return { name: "jzl-cli-health" }', createdAt: 0 },
        report: { reportId: 'r-1' as never, draftId: 'd-1' as never, result: 'pass' as const, checks: [], scannedAt: 0 },
      },
    }))
    render(<SelfEvolveSection {...p as unknown as SelfEvolveSectionProps} />)
    fireEvent.click(await screen.findByRole('button', { name: '批准挂载' }))
    await waitFor(() => expect(p.approveAndMount).toHaveBeenCalledWith({
      sessionId: 'session-1',
      draftId: 'd-1',
      reportId: 'r-1',
      name: 'jzl-cli-health',
      mode: 'bump-version',
      target: 'jzl-cli-health',
      code: 'return { name: "jzl-cli-health" }',
    }))
  })
})
