import { describe, expect, it } from 'vitest'
import { CallId } from '@deepseek-ai/dsh-llm/brand'
import { createAssistantMessage, createToolResultMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { buildTurnDigest } from '../src/analysis/digest.ts'

function appendTurn(session: Session): void {
  session.append('turn/start', { turn: 1 })
  session.append('step/start', { turn: 1, step: 1 })
  const user = createUserMessage({ content: [{ type: 'text', text: 'Run a command' }], source: { kind: 'user' } })
  session.append('user/message', user, { surfaceOp: 'append' })
  const assistant = createAssistantMessage({
    content: [{ type: 'text', text: 'Running now' }],
    source: { provider: 'test', model: 'test' },
  })
  session.append('assistant/message', { turn: 1, step: 1, message: assistant }, { surfaceOp: 'append' })
  const callId = CallId('call-1')
  session.append('tool/call', { turn: 1, step: 1, callId, name: 'bash', arguments: '{"command":"ls"}' })
  const result = createToolResultMessage({ callId, content: [{ type: 'text', text: 'file.txt' }], isError: true })
  session.append('tool/result', {
    turn: 1,
    step: 1,
    message: result,
    error: { name: 'ExitCodeError', code: 'EXIT_2' },
  }, { surfaceOp: 'append' })
  session.append('step/end', { turn: 1, step: 1 })
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
}

describe('buildTurnDigest', () => {
  it('renders the turn transcript with role prefixes', () => {
    const session = Session.create(SessionId('digest-1'))
    appendTurn(session)

    const digest = buildTurnDigest(session, 1, 100_000)

    expect(digest.transcript).toContain('User: Run a command')
    expect(digest.transcript).toContain('Assistant: Running now')
    expect(digest.transcript).toContain('User: [tool-result]')
  })

  it('summarizes tool calls, tool errors, and the end reason', () => {
    const session = Session.create(SessionId('digest-2'))
    appendTurn(session)

    const digest = buildTurnDigest(session, 1, 100_000)

    expect(digest.signals.toolCalls.get('bash')).toBe(1)
    expect(digest.signals.toolErrors.get('ExitCodeError:EXIT_2')).toBe(1)
    expect(digest.signals.endReason).toBe('completed')
  })

  it('folds the middle of an over-budget transcript', () => {
    const session = Session.create(SessionId('digest-3'))
    appendTurn(session)

    const digest = buildTurnDigest(session, 1, 40)

    expect(digest.transcript).toContain('省略')
    expect(digest.transcript).toContain('User: Run a command')
  })

  it('returns an empty digest for a turn that never started', () => {
    const session = Session.create(SessionId('digest-4'))

    const digest = buildTurnDigest(session, 99, 1000)

    expect(digest.transcript).toBe('')
    expect(digest.signals.toolCalls.size).toBe(0)
    expect(digest.signals.endReason).toBe('unknown')
  })

  it('renders a started-but-unended turn with an unknown end reason', () => {
    const session = Session.create(SessionId('digest-5'))
    session.append('turn/start', { turn: 3 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'still going' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })

    const digest = buildTurnDigest(session, 3, 1000)

    expect(digest.transcript).toContain('User: still going')
    expect(digest.signals.endReason).toBe('unknown')
  })
})
