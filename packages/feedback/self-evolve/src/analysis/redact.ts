/**
 * Digest redaction for the analysis driver: strips credential-shaped literals
 * from a turn digest before it crosses into the analysis subagent's prompt.
 * Pure function — the driver layers it on the digest text, never on the
 * canonical session log.
 * @module @deepseek-ai/dsh-self-evolve/src/analysis/redact
 */

/** Default credential-shaped patterns, each replaced with a fixed token. */
const DEFAULT_PATTERNS: readonly RegExp[] = [
  /sk-[a-zA-Z0-9]{8,}/g,
  /Bearer\s+\S+/g,
  /(password|passwd|pwd|secret|api[_-]?key|token)\s*[:=]\s*\S+/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
]

/** The fixed replacement every matched secret becomes. */
export const REDACTED = '[REDACTED]'

/**
 * Replace credential-shaped literals in one digest text with a fixed token.
 * Each configured pattern is applied in order; earlier replacements win.
 * @param text - the digest transcript to sanitize.
 * @param extraPatterns - additional deployment patterns, applied after defaults.
 * @returns the sanitized text; the input is never mutated.
 */
export function redactDigest(text: string, extraPatterns: readonly RegExp[] = []): string {
  let result = text
  for (const pattern of [...DEFAULT_PATTERNS, ...extraPatterns]) {
    result = result.replace(pattern, REDACTED)
  }
  return result
}
