/**
 * Turn-digest construction for the analysis driver: renders one completed turn's
 * transcript plus a compact signal summary, then truncates to a character
 * budget. Pure function of the session log — no LLM, no redaction here (the
 * driver layers redaction on the returned text).
 * @module @deepseek-ai/dsh-self-evolve/src/analysis/digest
 */

import type { Message } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'

/** Compact tool-activity facts the analysis model reads at a glance. */
export interface DigestSignals {
  /** Tool name -> invocation count in the turn. */
  readonly toolCalls: ReadonlyMap<string, number>
  /** "errorName:errorCode" -> count, deduplicated. */
  readonly toolErrors: ReadonlyMap<string, number>
  /** Why the turn ended. */
  readonly endReason: string
}

/** One completed turn reduced to model-readable text plus signals. */
export interface TurnDigest {
  readonly transcript: string
  readonly signals: DigestSignals
}

/** Render one message's visible content as plain text. */
function renderMessage(message: Message): string {
  const parts: string[] = []
  for (const block of message.content) {
    switch (block.type) {
      case 'text':
      case 'reasoning':
        parts.push(block.text)
        break
      case 'tool-call':
        parts.push(`[tool-call ${block.name}]`)
        break
      case 'tool-result':
        parts.push('[tool-result]')
        break
      case 'image':
        parts.push('[image]')
        break
      default:
        parts.push('[unknown-block]')
    }
  }
  return parts.join('\n')
}

/** Keep the head and tail, folding the middle into one marker line. */
function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const head = Math.floor(maxChars / 2)
  const tail = maxChars - head
  const omitted = text.length - maxChars
  return `${text.slice(0, head)}\n…（省略 ${omitted} 字符）…\n${text.slice(-tail)}`
}

/**
 * Reduce one completed turn to a digest. Returns an empty transcript when the
 * turn never started (no start marker found); a turn that started but never
 * ended still renders whatever it produced.
 * @param session - the live session.
 * @param turn - turn number to digest.
 * @param maxTranscriptChars - transcript character budget.
 * @returns the reduced digest.
 */
export function buildTurnDigest(session: Session, turn: number, maxTranscriptChars: number): TurnDigest {
  const lines: string[] = []
  const toolCalls = new Map<string, number>()
  const toolErrors = new Map<string, number>()
  let endReason = 'unknown'

  let inTurn = false
  for (const event of session.events) {
    if (event.type === 'turn/start' && event.data.turn === turn) {
      inTurn = true
      continue
    }
    if (event.type === 'turn/end' && event.data.turn === turn) {
      inTurn = false
      endReason = event.data.reason.kind
      continue
    }
    if (!inTurn) continue

    if (event.type === 'tool/call') {
      toolCalls.set(event.data.name, (toolCalls.get(event.data.name) ?? 0) + 1)
    } else if (event.type === 'tool/result' && event.data.error !== undefined) {
      const key = `${event.data.error.name}:${event.data.error.code}`
      toolErrors.set(key, (toolErrors.get(key) ?? 0) + 1)
    }

    const message = session.deriveEventMessage(event)
    if (message !== null) {
      const role = message.role === 'assistant' ? 'Assistant' : 'User'
      lines.push(`${role}: ${renderMessage(message)}`)
    }
  }

  return {
    transcript: truncate(lines.join('\n\n'), maxTranscriptChars),
    signals: { toolCalls, toolErrors, endReason },
  }
}
