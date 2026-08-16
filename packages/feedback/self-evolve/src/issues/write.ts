/**
 * Issue-document persistence: writes one rendered issue into the issue
 * directory under the session workspace. Uses the host process filesystem
 * directly because the issue directory is plugin-owned working state, not a
 * model-facing file operation.
 * @module @deepseek-ai/dsh-self-evolve/src/issues/write
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { EvolveIssue } from '../types.ts'
import { renderIssueDocument } from './format.ts'

/**
 * Write one issue document under `<cwd>/<issueDir>/<issueId>.md`, creating the
 * directory on demand.
 * @param cwd - absolute workspace root.
 * @param issueDir - workspace-relative issue directory.
 * @param issue - the issue record to persist.
 * @returns the absolute path written.
 */
export async function writeIssueDocument(cwd: string, issueDir: string, issue: EvolveIssue): Promise<string> {
  const dir = join(cwd, issueDir)
  await mkdir(dir, { recursive: true })
  const path = join(dir, `${issue.issueId}.md`)
  await writeFile(path, renderIssueDocument(issue), 'utf8')
  return path
}
