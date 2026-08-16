/**
 * FeedbackBar: the turn-feedback strip docked above the message composer.
 * Shows after a completed turn and offers three non-blocking choices: write
 * feedback, skip, or mute (session-local). Submitting calls the injected
 * verb; skip and mute are browser-local only — no Remote, no event, no
 * evolution flow.
 */

import { useEffect, useMemo, useState } from 'react'
import type { ConversationSnapshot } from '@deepseek-ai/dsh-client-runtime/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { FeedbackBarActions } from './slots.ts'
import type { SelfEvolveKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The feedback strip's copy. */
    'self-evolve': SelfEvolveKey
  }
}

/** Pure strip props: the completed-turn facts plus injected verbs. */
export interface FeedbackBarProps extends FeedbackBarActions {
  session: ConversationSnapshot
}

const barStyle: Readonly<React.CSSProperties> = {
  display: 'flex',
  gap: 8,
  alignItems: 'center',
  padding: '2px 0',
}

const formStyle: Readonly<React.CSSProperties> = {
  display: 'flex',
  gap: 8,
  alignItems: 'flex-end',
  padding: '4px 0',
}

const areaStyle: Readonly<React.CSSProperties> = {
  flex: 1,
  resize: 'vertical',
}

/** The strip body: reads the completed-turn facts off the owner share. */
export function FeedbackBar({ session, onSubmit, t }: FeedbackBarProps & PropsLocale<'self-evolve'>) {
  const running = session.running
  const turnEnds = session.turnEnds

  const latestTurn = useMemo(() => {
    let latest: number | null = null
    for (const turn of turnEnds.keys()) {
      if (latest === null || turn > latest) latest = turn
    }
    return latest
  }, [turnEnds])

  const [dismissedTurn, setDismissedTurn] = useState<number | null>(null)
  const [muted, setMuted] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [draft, setDraft] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // Abandoning counts as skip: collapse the strip once the next turn starts.
  useEffect(() => {
    if (running) {
      setExpanded(false)
      setDraft('')
    }
  }, [running])

  if (muted || running || latestTurn === null || dismissedTurn === latestTurn) return null

  const skip = () => {
    setDismissedTurn(latestTurn)
    setExpanded(false)
    setDraft('')
  }

  const mute = () => {
    setMuted(true)
    setExpanded(false)
    setDraft('')
  }

  const submit = async () => {
    const text = draft.trim()
    if (text === '' || latestTurn === null) return
    setSubmitting(true)
    const carried = await onSubmit(latestTurn, text)
    setSubmitting(false)
    if (carried.ok && carried.value.ok) {
      setDismissedTurn(latestTurn)
      setExpanded(false)
      setDraft('')
    }
  }

  if (expanded) {
    return (
      <div style={formStyle}>
        <textarea
          style={areaStyle}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          placeholder={t('bar.aria')}
          aria-label={t('bar.aria')}
          rows={2}
          autoFocus
        />
        <button type="button" onClick={() => { void submit() }} disabled={submitting || draft.trim() === ''}>
          {t('bar.submit')}
        </button>
        <button type="button" onClick={skip} disabled={submitting}>
          {t('bar.cancel')}
        </button>
      </div>
    )
  }

  return (
    <div style={barStyle}>
      <span>{t('bar.prompt')}</span>
      <button type="button" onClick={() => { setExpanded(true) }}>
        {t('bar.write')}
      </button>
      <button type="button" onClick={skip}>
        {t('bar.skip')}
      </button>
      <button type="button" onClick={mute}>
        {t('bar.mute')}
      </button>
    </div>
  )
}

/** Full props of the dock entry: InputZone owner share + injected verbs + the locale seat. */
export type FeedbackDockProps =
  PropsRuntime<'conversation.input.dock'> & FeedbackBarActions & PropsLocale<'self-evolve'>

/** Dock adapter: threads the framework owner share into the pure strip. */
export function FeedbackDock({ session, onSubmit, t }: FeedbackDockProps) {
  return <FeedbackBar session={session} onSubmit={onSubmit} t={t} />
}
