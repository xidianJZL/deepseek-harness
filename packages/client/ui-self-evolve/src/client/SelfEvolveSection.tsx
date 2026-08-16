/**
 * Self-Evolve settings section: the pending-issue review board. Lists every
 * active issue across sessions and drives the decision pipeline — proposal,
 * then a kind-dependent action: plugin kinds (`new-plugin` / `improve-plugin`)
 * go proposal → draft → safety gate → mount, while every other kind
 * (`config` / `prompt` / `tool` / `ux` / `architecture` / `other`) resolves
 * through the proposal note and a mark-done step. Pure presentational logic
 * over injected Remote verbs; no store of its own.
 */

import { useEffect, useState } from 'react'
import type { PropsRuntime, InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  ApproveAndMountRequest,
  ApproveAndMountResult,
  DraftId,
  EvolveIssue,
  EvolveSafetyReport,
  GeneratePluginDraftRequest,
  GeneratePluginDraftResult,
  GenerateProposalRequest,
  GenerateProposalResult,
  GetIssueProgressRequest,
  GetIssueProgressResult,
  ListPendingIssuesResult,
  RunSafetyCheckRequest,
  RunSafetyCheckResult,
  SetIssueStatusRequest,
  SetIssueStatusResult,
} from '@deepseek-ai/dsh-self-evolve/types'
import type { SelfEvolveKey } from './locales.ts'
import { getButtonClickability } from './buttonClickability'

/** One generated draft held locally while the pipeline advances. */
interface DraftState {
  readonly draftId: DraftId
  readonly name: string
  readonly mode: 'create-new' | 'bump-version'
  readonly code: string
}

/** Injected business face: every Remote verb, bound to the selfEvolve namespace. */
export interface SelfEvolveSectionInjected {
  t: (key: SelfEvolveKey) => string
  listPendingIssues: () => Promise<RemoteResult<ListPendingIssuesResult>>
  setIssueStatus: (request: SetIssueStatusRequest) => Promise<RemoteResult<SetIssueStatusResult>>
  generateProposal: (request: GenerateProposalRequest) => Promise<RemoteResult<GenerateProposalResult>>
  generatePluginDraft: (request: GeneratePluginDraftRequest) => Promise<RemoteResult<GeneratePluginDraftResult>>
  getIssueProgress: (request: GetIssueProgressRequest) => Promise<RemoteResult<GetIssueProgressResult>>
  runSafetyCheck: (request: RunSafetyCheckRequest) => Promise<RemoteResult<RunSafetyCheckResult>>
  approveAndMount: (request: ApproveAndMountRequest) => Promise<RemoteResult<ApproveAndMountResult>>
}

export type SelfEvolveSectionProps =
  PropsRuntime<'settings.section'>
  & InjectFace<SelfEvolveSectionInjected>

/** Whether an issue's kind follows the plugin draft → safety → mount pipeline. */
function isPluginKind(kind: EvolveIssue['kind']): boolean {
  return kind === 'new-plugin' || kind === 'improve-plugin'
}

const cardStyle: Readonly<React.CSSProperties> = {
  border: '1px solid var(--dsh-border, #333)',
  borderRadius: 8,
  padding: '12px 14px',
  marginBottom: 12,
}

const rowStyle: Readonly<React.CSSProperties> = {
  display: 'flex',
  gap: 8,
  flexWrap: 'wrap',
  alignItems: 'center',
}

const badgeStyle: Readonly<React.CSSProperties> = {
  fontSize: 12,
  padding: '1px 7px',
  borderRadius: 10,
  border: '1px solid var(--dsh-border, #555)',
}

const buttonStyle: Readonly<React.CSSProperties> = {
  padding: '4px 10px',
  borderRadius: 6,
  cursor: 'pointer',
}

const codeStyle: Readonly<React.CSSProperties> = {
  whiteSpace: 'pre-wrap',
  fontSize: 12,
  background: 'var(--dsh-surface, rgba(127,127,127,0.12))',
  padding: 8,
  borderRadius: 6,
  maxHeight: 200,
  overflow: 'auto',
}

/**
 * Render the active-issue review board.
 * @param props - the section's runtime and injected verbs.
 * @returns the review board.
 */
export function SelfEvolveSection(props: SelfEvolveSectionProps): React.ReactNode {
  const {
    t, listPendingIssues, setIssueStatus,
    generateProposal, generatePluginDraft,
    getIssueProgress, runSafetyCheck, approveAndMount,
  } = props
  // The session the plugin mounts into is the one the user is currently
  // reviewing in, not the issue's origin session.
  const currentSessionId = props.useSessions(snapshot => snapshot.current)

  const [issues, setIssues] = useState<readonly EvolveIssue[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({})
  const [reports, setReports] = useState<Record<string, EvolveSafetyReport>>({})
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [inFlight, setInFlight] = useState<Record<string, boolean>>({})

  const load = async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const carried = await listPendingIssues()
      if (!carried.ok) {
        setError(carried.error.message)
        return
      }
      setIssues(carried.value.issues)
      // Resume persisted pipeline progress (draft + safety report) per issue.
      const draftsNext: Record<string, DraftState> = {}
      const reportsNext: Record<string, EvolveSafetyReport> = {}
      for (const issue of carried.value.issues) {
        const progress = await getIssueProgress({ issueId: issue.issueId })
        if (!progress.ok) continue
        if (progress.value.draft !== null) {
          const d = progress.value.draft
          draftsNext[issue.issueId] = {
            draftId: d.draftId,
            name: d.name,
            mode: d.mode,
            code: d.code,
          }
        }
        if (progress.value.report !== null) {
          reportsNext[issue.issueId] = progress.value.report
        }
      }
      setDrafts(draftsNext)
      setReports(reportsNext)
    } catch (reason) {
      setError(String(reason))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const note = (issueId: string, message: string): void => {
    setNotes(prev => ({ ...prev, [issueId]: message }))
  }

  const reject = async (issue: EvolveIssue): Promise<void> => {
    const carried = await setIssueStatus({ issueId: issue.issueId, status: 'rejected' })
    if (!carried.ok) {
      note(issue.issueId, carried.error.message)
      return
    }
    await load()
  }

  const done = async (issue: EvolveIssue): Promise<void> => {
    const carried = await setIssueStatus({ issueId: issue.issueId, status: 'done' })
    if (!carried.ok) {
      note(issue.issueId, carried.error.message)
      return
    }
    await load()
  }

  const propose = async (issue: EvolveIssue): Promise<void> => {
    const carried = await generateProposal({ issueId: issue.issueId })
    if (!carried.ok) {
      note(issue.issueId, carried.error.message)
      return
    }
    if (!carried.value.ok) {
      note(issue.issueId, carried.value.error.code)
      return
    }
    note(issue.issueId, `${t('review.proposalPath')} ${carried.value.path}`)
    await load()
  }

  const draft = async (issue: EvolveIssue): Promise<void> => {
    if (inFlight[issue.issueId] === true) return
    setInFlight(prev => ({ ...prev, [issue.issueId]: true }))
    try {
      // bump only when improving a self-generated `jzl-*` plugin; otherwise
      // fall back to create-new so an improve-plugin issue without a jzl target
      // (the common case) still produces a draft.
      const bump = issue.kind === 'improve-plugin' && issue.target !== undefined && issue.target.startsWith('jzl-')
      const mode = bump ? 'bump-version' : 'create-new'
      const carried = await generatePluginDraft({
        issueId: issue.issueId,
        mode,
        ...(bump ? { target: issue.target as string } : {}),
      })
      if (!carried.ok) {
        note(issue.issueId, carried.error.message)
        return
      }
      if (!carried.value.ok) {
        note(issue.issueId, carried.value.error.code)
        return
      }
      const value = carried.value
      setDrafts(prev => ({ ...prev, [issue.issueId]: { draftId: value.draftId, name: value.name, mode: value.mode, code: value.code } }))
      note(issue.issueId, `${t('review.draftName')} ${value.name}`)
    } finally {
      setInFlight(prev => ({ ...prev, [issue.issueId]: false }))
    }
  }

  const safety = async (issue: EvolveIssue): Promise<void> => {
    const draftState = drafts[issue.issueId]
    if (draftState === undefined) return
    const carried = await runSafetyCheck({ draftId: draftState.draftId, code: draftState.code })
    if (!carried.ok) {
      note(issue.issueId, carried.error.message)
      return
    }
    const report = carried.value.report
    setReports(prev => ({ ...prev, [issue.issueId]: report }))
    note(issue.issueId, `${t('review.safetyVerdict')} ${report.result}`)
  }

  const mount = async (issue: EvolveIssue): Promise<void> => {
    if (currentSessionId === undefined) return
    const draftState = drafts[issue.issueId]
    const report = reports[issue.issueId]
    if (draftState === undefined || report === undefined) return
    const carried = await approveAndMount({
      sessionId: currentSessionId,
      draftId: draftState.draftId,
      reportId: report.reportId,
      name: draftState.name,
      mode: draftState.mode,
      ...(draftState.mode === 'bump-version' ? { target: draftState.name } : {}),
      code: draftState.code,
    })
    if (!carried.ok) {
      note(issue.issueId, carried.error.message)
      return
    }
    if (!carried.value.ok) {
      const err = carried.value.error
      if (err.code === 'target-not-found') {
        note(issue.issueId, `${t('review.mountTargetMissing')} ${err.target}`)
      } else if (err.code === 'run-failed') {
        note(issue.issueId, `${t('review.mountRunFailed')} ${err.message ?? err.reason ?? ''}`)
      } else {
        note(issue.issueId, err.result)
      }
      return
    }
    note(issue.issueId, carried.value.mounted ? t('review.mounted') : t('review.mountedFalse'))
  }

  return (
    <div>
      <div style={rowStyle}>
        <h2 style={{ margin: 0, flex: 1 }}>{t('review.nav')}</h2>
        <button type="button" style={buttonStyle} disabled={loading} onClick={() => { void load() }}>
          {t('review.refresh')}
        </button>
      </div>
      {error === null ? null : <p role="alert">{error}</p>}
      {loading ? <p>{t('review.loading')}</p> : null}
      {!loading && issues.length === 0 ? <p>{t('review.empty')}</p> : null}
      <ul style={{ listStyle: 'none', padding: 0 }}>
        {issues.map((issue) => {
          const draftState = drafts[issue.issueId]
          const report = reports[issue.issueId]
          const message = notes[issue.issueId]
          const busy = inFlight[issue.issueId] === true
          return (
            <li key={issue.issueId} style={cardStyle}>
              <div style={rowStyle}>
                <strong>{issue.title}</strong>
                <span style={badgeStyle}>{issue.kind}</span>
                <span style={badgeStyle}>{issue.priority}</span>
                <span style={badgeStyle}>{issue.effort}</span>
                <span style={badgeStyle}>{Math.round(issue.confidence * 100)}%</span>
                <span style={badgeStyle}>{issue.status}</span>
              </div>
              <p>{issue.description}</p>
              <p>{issue.suggestion}</p>
              {issue.evidence.length === 0 ? null : (
                <ul>
                  {issue.evidence.map((item, index) => <li key={index} style={{ fontSize: 13 }}>{item}</li>)}
                </ul>
              )}
              {draftState === undefined ? null : <pre style={codeStyle}>{draftState.code}</pre>}
              {report === undefined ? null : (
                <details>
                  <summary>{t('review.safetyReport')}</summary>
                  <ul>
                    {report.checks.map(check => (
                      <li key={check.id}>
                        <span style={badgeStyle}>{check.verdict}</span> {check.label}
                        {check.detail === undefined ? '' : ` — ${check.detail}`}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {message === undefined ? null : <p role="status">{message}</p>}
              <div style={rowStyle}>
                <button
                  type="button"
                  style={buttonStyle}
                  disabled={issue.status === 'processing'}
                  onClick={() => { void propose(issue) }}
                >
                  {t('review.propose')}
                </button>
                <button
                  type="button"
                  style={buttonStyle}
                  disabled={busy}
                  onClick={() => { void draft(issue) }}
                >
                  {busy ? t('review.drafting') : t('review.draft')}
                </button>
                <button
                  type="button"
                  style={buttonStyle}
                  disabled={draftState === undefined}
                  onClick={() => { void safety(issue) }}
                >
                  {t('review.safety')}
                </button>
                {isPluginKind(issue.kind) ? (
                  <button
                    type="button"
                    style={buttonStyle}
                    disabled={!getButtonClickability(issue, report, draft, currentSessionId).mount}
                    onClick={() => { void mount(issue) }}
                  >
                    {t('review.mount')}
                  </button>
                ) : null}
                <button
                  type="button"
                  style={buttonStyle}
                  disabled={!getButtonClickability(issue, report, draft, currentSessionId).complete}
                  onClick={() => { void done(issue) }}
                >
                  {t('review.done')}
                </button>
                <button type="button" style={buttonStyle} onClick={() => { void reject(issue) }}>
                  {t('review.reject')}
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
