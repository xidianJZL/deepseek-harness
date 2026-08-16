# Self-Evolve

English | [中文](self-evolve.zh.md)

[`@deepseek-ai/dsh-self-evolve`](../../packages/feedback/self-evolve) owns the feedback-driven self-evolution loop: turn-level feedback, analysis into improvement issues, proposal and plugin-draft generation, and the safety gate. It registers `ctx.selfEvolve` and publishes the Host Remote contract below.

Source: [`packages/feedback/self-evolve/src/index.ts`](../../packages/feedback/self-evolve/src/index.ts)

## Types

Public request, id, and value types are exported from `@deepseek-ai/dsh-self-evolve/types`; [`src/types.ts`](../../packages/feedback/self-evolve/src/types.ts) is their source. Branded ids (`FeedbackId`, `IssueId`, `AnalysisId`, `DraftId`, `ReportId`) are opaque string brands. `EvolveIssue` and `EvolveAnalysis` carry the analysis pipeline state; `EvolveSafetyReport` carries one safety-gate verdict.

The three log-only events (`evolve/feedback`, `evolve/analysis`, `evolve/safety`) are documented on [`session.md`](session.md) and the generated persistence catalog.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxselfevolve--selfevolveservice"></a>

### `ctx.selfEvolve` — `SelfEvolveService`

Host service owning the self-evolution loop: feedback recording now, and analysis / issue / safety-gate orchestration across later milestones.

```ts cordis-catalog
/**
 * Record one turn-level feedback item as a durable log event plus a domain
 * row. Analysis is not started here; the M1 milestone wires that on top of
 * the recorded feedback.
 * @param request - session, turn, and feedback text.
 * @returns the committed feedback id or an explicit business failure.
 */
@Remote('submitFeedback') async submitFeedback(request: SubmitFeedbackRequest): Promise<SubmitFeedbackResult>

/**
 * Promote one issue into an Agent Note proposal draft on disk, then advance
 * its status to processing.
 * @param request - issue identity.
 * @returns the written path or an explicit failure.
 */
@Remote('generateProposal') async generateProposal(request: GenerateProposalRequest): Promise<GenerateProposalResult>

/**
 * Generate one plugin draft from an accepted issue. Resolves the plugin name
 * (D1 `jzl-` prefix for new plugins, D10 boundary for bumps), then delegates
 * source generation to the optional draft driver.
 * @param request - issue, creation mode, and optional bump target.
 * @returns the draft identity and source, or an explicit failure.
 */
@Remote('generatePluginDraft') async generatePluginDraft(request: GeneratePluginDraftRequest): Promise<GeneratePluginDraftResult>

/**
 * Approve and mount a safety-cleared plugin draft. Mounting runs through the
 * optional dynamic Cordis runner; without one the draft is approved but not
 * mounted.
 * @param request - draft, its safety report, and resolved name/source.
 * @returns whether the draft mounted, or a safety-gate refusal.
 */
@Remote('approveAndMount') async approveAndMount(request: ApproveAndMountRequest): Promise<ApproveAndMountResult>

/**
 * Run the static safety gate over one plugin draft and persist the report.
 * The LLM review and sandbox smoke run layer on top in the M3 driver.
 * @param request - draft identity and source.
 * @returns the safety report.
 */
@Remote('runSafetyCheck') async runSafetyCheck(request: RunSafetyCheckRequest): Promise<RunSafetyCheckResult>

/**
 * List every pending issue across sessions, in insertion order.
 * @returns the pending issues.
 */
@Remote('listPendingIssues') listPendingIssues(): ListPendingIssuesResult

/**
 * Read one analysis run by id.
 * @param request - analysis identity.
 * @returns the analysis, or null when unknown.
 */
@Remote('getAnalysis') getAnalysis(request: GetAnalysisRequest): GetAnalysisResult

/**
 * Advance one issue through the decision lifecycle.
 * @param request - issue identity and desired status.
 * @returns the committed issue.
 */
@Remote('setIssueStatus') async setIssueStatus(request: SetIssueStatusRequest): Promise<SetIssueStatusResult>
```

Source: [`packages/feedback/self-evolve/src/index.ts:130`](../../packages/feedback/self-evolve/src/index.ts)
<!-- END GENERATED cordis-surface -->
