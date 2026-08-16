# Agent Note: self-evolve — feedback-driven harness self-evolution

Status: proposed

English | [中文](2026-08-15-self-evolve-feedback-loop.zh.md)

## Problem

DSH ships feedback *capture* (`message-feedback` per-message ratings, `/feedback` free-text) but no feedback *loop*: a recorded complaint never becomes an actionable improvement to the harness itself. Users who say "this is wrong" leave nothing but a rating; the harness does not turn that signal into a new Cordis plugin, an improved existing plugin, or any other concrete change. The extension surface is ready (every part of the product is a plugin), but the "analyze feedback → propose change → implement safely" pipeline does not exist.

## Proposal

Add a `@deepseek-ai/dsh-self-evolve` host service plus a `@deepseek-ai/dsh-client-ui-self-evolve` browser bar, both opt-in behind an `examples/self-evolve/cordis.yml` overlay.

- **Capture (M0).** After a completed turn, the docked `FeedbackBar` offers exactly three non-blocking choices — write feedback, skip, or mute (session-local). Skip and mute are browser-local only, so an unanswered prompt never starts the evolution flow. Submitting appends a log-only `evolve/feedback` event and a `self_evolve` domain row via `selfEvolve.submitFeedback`.
- **Analyze + issue (M1).** On `trigger: auto`, the service reduces the turn to a redacted digest and drives a one-shot subagent (`ctx.subagents`) through `analysis/subagent-driver.ts`; its structured output projects into `EvolveIssue`s, one markdown document per issue under `issueDir`, plus `EvolveAnalysis` rows. `listPendingIssues`/`getAnalysis`/`setIssueStatus` expose the decision surface.
- **Action (M2).** `generateProposal` renders one accepted issue into a `proposed/` Agent Note draft under `proposalDir` and advances its status.
- **Evolve + safety gate (M3).** `generatePluginDraft` resolves a `jzl-`-prefixed name for new plugins (D1) and enforces the D10 boundary (only `jzl-*` targets may be bumped), then delegates source generation to an optional draft driver. `runSafetyCheck` runs a fixed 13-item static checklist (`safety/scanner.ts`) and persists an `EvolveSafetyReport`; `approveAndMount` refuses any draft whose report did not pass.

Analysis and draft generation are optional seams: without a driver, feedback still records. The static safety gate is the load-bearing layer today; the LLM review and sandbox smoke-run layers and the dynamic-Cordis mount are deferred.

## Alternatives considered

- **Run analysis directly via `ctx.llm`.** Rejected: a side model call bypasses the session-log invariant; a subagent child keeps the analysis replayable and isolated.
- **Extend `message-feedback` instead of a new package.** Rejected: message feedback is a per-message sidecar with no turn boundary or pipeline; the evolution loop needs a turn-level event and its own domain.
- **Auto-install generated plugins without a gate.** Rejected: fail-closed safety is the whole point; every draft passes the 13-item checklist before any mount attempt.
- **Mount through `ctx.fs`.** Rejected for now: issue/proposal directories are plugin-owned working state; `node:fs` is sufficient until a model-facing file operation needs the seam.

## Acceptance criteria

- `submitFeedback` records a log-only event and domain row, invisible to `deriveMessages()`; blank/oversized/missing-session/missing-turn inputs fail with typed codes.
- With a mock analysis driver, submit → analyze → pending issues → proposal → (draft → safety check) round-trips through the domain and the `issueDir`/`proposalDir` filesystem.
- `runSafetyCheck` fails a draft containing `eval`/command-concatenation/hardcoded credentials and passes benign source.
- `generatePluginDraft` names new plugins `jzl-<slug>` and rejects a non-`jzl-*` bump target.
- Every shipped behavior is `cordis.yml`-configurable; an unpatched profile behaves identically to before.

## Risks

- **Static heuristics are not a proof of safety.** The scanner catches syntactic markers only; the LLM review and sandbox smoke-run layers are required before trusting a generated plugin.
- **Issue/proposal documents are unbounded by policy.** Directories can grow without a retention rule; a later consumer must own a cap.
- **`node:fs` writes bypass the sandbox seam.** Acceptable for plugin-owned working state, but a future move to `ctx.fs` must preserve atomicity and the sandbox policy.
- **`runSafetyCheck` previously trusted the wire `draftId` (2026-08-16 incident).** `KvTable.put` writes without re-validating against the spec, so a non-UUID `draftId` from the wire could persist and poison the next `DomainFacility.open()` load (`invalid-record` for `safety_reports.draftId`). The Remote now `safeParse`s the request's `draftId` against `evolveSafetyReportSchema.shape.draftId` and rejects with `draft-id-invalid` before any scan work runs. Identified while clearing the dirty `~/.dsh/storages/self_evolve.json` left by an earlier manual test; backup kept as `self_evolve.json.bak-20260816-0118`.
