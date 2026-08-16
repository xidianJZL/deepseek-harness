# @deepseek-ai/dsh-self-evolve

English | [中文](README.zh.md)

Host-owned, feedback-driven self-evolution loop. The package registers `ctx.selfEvolve`, records turn-level feedback as a log-only `evolve/feedback` Session event plus a `self_evolve` storage-domain row, and drives the feedback → analysis → issue → plugin-draft → safety-gate pipeline. Analysis and plugin-draft generation run through optional subagent-backed drivers; the static safety scanner is a pure function of draft source.

Public request, id, and value types are exported from the package root and `@deepseek-ai/dsh-self-evolve/types`; [`src/types.ts`](src/types.ts) is their source. [`src/events.ts`](src/events.ts) owns the three `SessionEventMap` extensions; [`src/spec.ts`](src/spec.ts) owns the storage-domain declaration.

## Configuration

| key | meaning |
|---|---|
| `maxNoteBytes` | Required positive safe integer: maximum UTF-8 byte length of one feedback note. |
| `trigger` | `auto` (analyze on submit) or `manual` (record only). |
| `maxIssuesPerAnalysis` | Required positive safe integer: maximum issues one analysis may produce. |
| `issueDir` | Workspace-relative directory receiving issue documents. |
| `proposalDir` | Workspace-relative directory receiving Agent Note proposal drafts. |
| `pluginPrefix` | Prefix for newly created plugin names (D1: `jzl`). |

```yaml
- id: self-evolve
  name: '@deepseek-ai/dsh-self-evolve'
  config:
    maxNoteBytes: 8192
    trigger: auto
    maxIssuesPerAnalysis: 8
    issueDir: .dsh-evolve/issues
    proposalDir: .agents/notes/proposed
    pluginPrefix: jzl
```

The service injects `sessions` and `storageDomain`. Its durable domain is `self_evolve`, with `feedbacks`, `issues`, `analyses`, and `safety_reports` tables keyed by their branded ids.

## Service and Host Remote contract

Every method returns a discriminated business union. Operational storage failures reject instead of being mislabeled as business errors.

| Method | Request | Success value | Rejected `error.code` |
|---|---|---|---|
| `submitFeedback` | `SubmitFeedbackRequest { sessionId, turn, text }` | `{ feedbackId }` | `session-not-found`, `turn-not-found`, `note-blank`, `note-too-large` |
| `listPendingIssues` | — | `{ issues }` | — |
| `getAnalysis` | `GetAnalysisRequest { analysisId }` | `{ analysis }` | — |
| `setIssueStatus` | `SetIssueStatusRequest { issueId, status }` | `{ ok, issue }` | — |
| `generateProposal` | `GenerateProposalRequest { issueId }` | `{ ok, path }` | `issue-not-found` |
| `runSafetyCheck` | `RunSafetyCheckRequest { draftId, code }` | `{ ok, report }` | — |
| `generatePluginDraft` | `GeneratePluginDraftRequest { issueId, mode, target? }` | `{ ok, draftId, name, mode, code }` | `issue-not-found`, `driver-absent`, `invalid-target` |
| `approveAndMount` | `ApproveAndMountRequest { sessionId, draftId, reportId, name, code }` | `{ ok, mounted }` | `safety-not-passed` |

## Events

`evolve/feedback`, `evolve/analysis`, and `evolve/safety` are log-only `SessionEventMap` extensions: no `surfaceOp`, never in `deriveMessages()`. The feedback event records the submitted text; the analysis and safety events are lightweight lifecycle markers whose full payloads live in the domain.

## Analysis, issues, and action

- `analysis/digest.ts` reduces one turn to a transcript plus tool/error signals, budget-truncated.
- `analysis/redact.ts` strips credential-shaped literals from the digest before it reaches a model.
- `analysis/subagent-driver.ts` is the default `AnalysisDriver`: a `subagent-driver` subpath plugin that drives a one-shot child via `ctx.subagents` and projects its structured output.
- `issues/format.ts` and `issues/write.ts` render and persist one markdown issue per improvement point under `issueDir`.
- `action/agent-note.ts` and `action/write.ts` render and persist one `proposed/` Agent Note draft per accepted issue under `proposalDir`.

## Safety gate

`safety/scanner.ts` applies a fixed 13-item checklist over plugin draft source. `runSafetyCheck` folds the checklist into a `pass`/`fail`/`needs-review` verdict and persists an `EvolveSafetyReport`. Any `fail` blocks; `needs-review` routes to human approval.

## Plugin evolution

`evolve/naming.ts` derives a `jzl-`-prefixed name for new plugins and enforces the D10 boundary (only `jzl-*` plugins may be bumped). `generatePluginDraft` resolves the name and delegates source generation to the optional `selfEvolvePluginDraftDriver`; `approveAndMount` refuses to mount any draft whose safety report did not pass.

## Model Experience

### Feedback and evolution state

#### What the model sees

Nothing. `ctx.selfEvolve` registers no tool, prompt section, or model-facing context; the `evolve/*` events are log-only and absent from `deriveMessages()`. Analysis and draft generation run in child subagent sessions, not in the feedback session.

#### Token effect

Zero. No feedback text, issue, report, or draft from this package enters the feedback session's model request.

#### KV Cache effect

Independent. Recording feedback or running the pipeline does not touch a model request prefix and cannot invalidate an otherwise reusable provider cache entry.

## Known Limitations and Deferred Work

- **Static-only safety gate** — `runSafetyCheck` runs the deterministic scanner; the LLM code review and sandbox smoke-run layers are deferred to the M3 driver.
- **`approveAndMount` is a skeleton** — the safety check is enforced, but mounting through the dynamic Cordis runner is not wired yet.
- **Issue/proposal directories are plugin-owned working state** — written through `node:fs`, not the `ctx.fs` seam.
- **No cross-process compare-and-set** — the domain writes are single-process, sharing the storage-domain limitation.
