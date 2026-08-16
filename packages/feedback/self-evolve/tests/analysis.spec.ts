import { describe, expect, it } from 'vitest'
import { buildAnalysisPrompt } from '../src/analysis/prompt.ts'
import { redactDigest, REDACTED } from '../src/analysis/redact.ts'

describe('redactDigest', () => {
  it('replaces API-key, bearer, and password literals', () => {
    const text = 'key=sk-abcdef1234567890 and Bearer tok123 and password: hunter2'
    const result = redactDigest(text)
    expect(result).not.toContain('sk-abcdef1234567890')
    expect(result).not.toContain('tok123')
    expect(result).not.toContain('hunter2')
    expect(result).toContain(REDACTED)
  })

  it('applies deployment extra patterns after the defaults', () => {
    const result = redactDigest('internal secret foo-9999', [/foo-\d+/g])
    expect(result).toContain(REDACTED)
    expect(result).not.toContain('foo-9999')
  })

  it('leaves ordinary prose untouched', () => {
    const text = 'the diff view is unreadable on the second run'
    expect(redactDigest(text)).toBe(text)
  })

  it('never mutates its input', () => {
    const text = 'api_key=abc123def456'
    redactDigest(text)
    expect(text).toBe('api_key=abc123def456')
  })
})

describe('buildAnalysisPrompt', () => {
  it('carries feedback, transcript, and signal summary', () => {
    const prompt = buildAnalysisPrompt('the diff is unreadable', {
      transcript: 'User: hello\nAssistant: hi',
      signals: {
        toolCalls: new Map([['bash', 2]]),
        toolErrors: new Map([['ExitCodeError:EXIT_2', 1]]),
        endReason: 'completed',
      },
    })

    expect(prompt).toContain('the diff is unreadable')
    expect(prompt).toContain('User: hello')
    expect(prompt).toContain('turn end reason: completed')
    expect(prompt).toContain('tool call: bash (2)')
    expect(prompt).toContain('tool error: ExitCodeError:EXIT_2 (1)')
  })

  it('renders an empty digest as an explicit marker', () => {
    const prompt = buildAnalysisPrompt('nothing happened', {
      transcript: '',
      signals: { toolCalls: new Map(), toolErrors: new Map(), endReason: 'unknown' },
    })
    expect(prompt).toContain('（空）')
  })
})
