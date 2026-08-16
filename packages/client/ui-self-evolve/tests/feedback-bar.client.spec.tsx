// @vitest-environment jsdom
// FeedbackDock behavior: the turn-feedback strip above the composer — three
// non-blocking choices and the note form — driven purely through props.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConversationSnapshot } from '@deepseek-ai/dsh-client-runtime/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { FeedbackBar } from '../src/client/FeedbackBar.tsx'
import type { FeedbackId } from '@deepseek-ai/dsh-self-evolve/types'
import type { FeedbackBarActions } from '../src/client/slots.ts'
import { zh } from '../src/client/locales.ts'

const t = makeTranslate(zh, commonZh) as Parameters<typeof FeedbackBar>[0]['t']

afterEach(cleanup)

function makeSession(over: Partial<ConversationSnapshot> = {}): ConversationSnapshot {
  return {
    running: false,
    turnEnds: new Map([[1, 10]]),
    ...over,
  } as ConversationSnapshot
}

function makeActions() {
  return {
    onSubmit: vi.fn<FeedbackBarActions['onSubmit']>(() => Promise.resolve({ ok: true, value: { ok: true, feedbackId: 'fb-1' as unknown as FeedbackId } })),
  } satisfies FeedbackBarActions
}

describe('FeedbackDock', () => {
  it('renders nothing while a turn is running', () => {
    const actions = makeActions()
    const { container } = render(<FeedbackBar session={makeSession({ running: true })} {...actions} t={t} />)
    expect(container.firstChild).toBeNull()
  })

  it('renders nothing without a completed turn', () => {
    const actions = makeActions()
    const { container } = render(<FeedbackBar session={makeSession({ turnEnds: new Map() })} {...actions} t={t} />)
    expect(container.firstChild).toBeNull()
  })

  it('offers the three non-blocking choices after a completed turn', () => {
    const actions = makeActions()
    render(<FeedbackBar session={makeSession()} {...actions} t={t} />)
    expect(screen.getByText('本轮结果如何？')).toBeTruthy()
    expect(screen.getByText('写反馈')).toBeTruthy()
    expect(screen.getByText('不反馈')).toBeTruthy()
    expect(screen.getByText('不再提醒')).toBeTruthy()
  })

  it('expands the form and submits the note with its turn number', () => {
    const actions = makeActions()
    render(<FeedbackBar session={makeSession()} {...actions} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '写反馈' }))
    const box = screen.getByRole('textbox', { name: '反馈意见' })
    fireEvent.change(box, { target: { value: 'the diff is unreadable' } })
    fireEvent.click(screen.getByRole('button', { name: '提交反馈' }))
    expect(actions.onSubmit).toHaveBeenCalledWith(1, 'the diff is unreadable')
  })

  it('skip collapses without submitting', () => {
    const actions = makeActions()
    render(<FeedbackBar session={makeSession()} {...actions} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '不反馈' }))
    expect(actions.onSubmit).not.toHaveBeenCalled()
    expect(screen.queryByText('本轮结果如何？')).toBeNull()
  })

  it('mute hides the bar for the rest of the session, including later turns', () => {
    const actions = makeActions()
    const { rerender } = render(<FeedbackBar session={makeSession()} {...actions} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '不再提醒' }))
    expect(screen.queryByText('本轮结果如何？')).toBeNull()

    rerender(<FeedbackBar session={makeSession({ turnEnds: new Map([[2, 20]]) })} {...actions} t={t} />)
    expect(screen.queryByText('本轮结果如何？')).toBeNull()
  })

  it('a submitted note dismisses the strip for that turn', async () => {
    const actions = makeActions()
    render(<FeedbackBar session={makeSession()} {...actions} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '写反馈' }))
    fireEvent.change(screen.getByRole('textbox', { name: '反馈意见' }), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: '提交反馈' }))
    expect(await screen.queryByText('本轮结果如何？')).toBeNull()
  })
})
