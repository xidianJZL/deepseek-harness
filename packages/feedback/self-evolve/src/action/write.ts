/**
 * Proposal-document persistence: writes one rendered Agent Note into the
 * proposed notes directory under the session workspace.
 * @module @deepseek-ai/dsh-self-evolve/src/action/write
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { EvolveIssue } from '../types.ts'
import { renderAgentNote } from './agent-note.ts'

/**
 * Write one issue's Agent Note draft under `<cwd>/<proposalDir>/<issueId>.md`,
 * creating the directory on demand.
 * @param cwd - absolute workspace root.
 * @param proposalDir - workspace-relative proposed-notes directory.
 * @param issue - the issue to propose.
 * @returns the absolute path written.
 */
export async function writeProposalDocument(cwd: string, proposalDir: string, issue: EvolveIssue): Promise<string> {
  const dir = join(cwd, proposalDir)
  await mkdir(dir, { recursive: true })
  const path = join(dir, `${issue.issueId}.md`)
  await writeFile(path, renderAgentNote(issue), 'utf8')
  return path
}
