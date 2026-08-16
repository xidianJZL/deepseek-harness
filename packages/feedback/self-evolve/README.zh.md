# @deepseek-ai/dsh-self-evolve

[English](README.md) | 中文

宿主侧、反馈驱动的自进化闭环。本包注册 `ctx.selfEvolve`，将轮次级反馈记录为 log-only 的 `evolve/feedback` 会话事件外加 `self_evolve` 存储域行，并驱动「反馈 → 分析 → issue → 插件草案 → 安全门」流水线。分析与插件草案生成通过可选的子代理驱动完成；静态安全扫描器是草案源码的纯函数。

公共请求、id 与值类型从包根与 `@deepseek-ai/dsh-self-evolve/types` 导出；[`src/types.ts`](src/types.ts) 是其来源。[`src/events.ts`](src/events.ts) 拥有三个 `SessionEventMap` 扩展；[`src/spec.ts`](src/spec.ts) 拥有存储域声明。

## 配置

| key | 含义 |
|---|---|
| `maxNoteBytes` | 必填正整数：单条反馈意见的最大 UTF-8 字节数。 |
| `trigger` | `auto`（提交即分析）或 `manual`（仅记录）。 |
| `maxIssuesPerAnalysis` | 必填正整数：单次分析可产出的最大 issue 数。 |
| `issueDir` | 接收 issue 文档的 workspace 相对目录。 |
| `proposalDir` | 接收 Agent Note 提案草稿的 workspace 相对目录。 |
| `pluginPrefix` | 新建插件名的前缀（D1：`jzl`）。 |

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

服务注入 `sessions` 与 `storageDomain`。其持久域为 `self_evolve`，含 `feedbacks`、`issues`、`analyses`、`safety_reports` 四张表，按各自的品牌 id 作键。

## 服务与 Host Remote 契约

每个方法返回可辨识的业务联合类型。运维性存储失败以拒绝呈现，而不会被误标为业务错误。

| 方法 | 请求 | 成功值 | 拒绝 `error.code` |
|---|---|---|---|
| `submitFeedback` | `SubmitFeedbackRequest { sessionId, turn, text }` | `{ feedbackId }` | `session-not-found`、`turn-not-found`、`note-blank`、`note-too-large` |
| `listPendingIssues` | — | `{ issues }` | — |
| `getAnalysis` | `GetAnalysisRequest { analysisId }` | `{ analysis }` | — |
| `setIssueStatus` | `SetIssueStatusRequest { issueId, status }` | `{ ok, issue }` | — |
| `generateProposal` | `GenerateProposalRequest { issueId }` | `{ ok, path }` | `issue-not-found` |
| `runSafetyCheck` | `RunSafetyCheckRequest { draftId, code }` | `{ ok, report }` | — |
| `generatePluginDraft` | `GeneratePluginDraftRequest { issueId, mode, target? }` | `{ ok, draftId, name, mode, code }` | `issue-not-found`、`driver-absent`、`invalid-target` |
| `approveAndMount` | `ApproveAndMountRequest { sessionId, draftId, reportId, name, code }` | `{ ok, mounted }` | `safety-not-passed` |

## 事件

`evolve/feedback`、`evolve/analysis` 与 `evolve/safety` 是 log-only 的 `SessionEventMap` 扩展：无 `surfaceOp`，永不进入 `deriveMessages()`。反馈事件记录提交文本；分析与安全事件是轻量生命周期标记，其完整载荷在域内。

## 分析、issue 与行动

- `analysis/digest.ts` 将一个轮次降为转录加工具/错误信号，并按预算截断。
- `analysis/redact.ts` 在摘要进入模型前剥除凭证形态的字面量。
- `analysis/subagent-driver.ts` 是默认 `AnalysisDriver`：一个 `subagent-driver` 子路径插件，经 `ctx.subagents` 驱动一次性子代理并投影其结构化输出。
- `issues/format.ts` 与 `issues/write.ts` 将每个改进点渲染并落盘为 `issueDir` 下的一个 markdown issue。
- `action/agent-note.ts` 与 `action/write.ts` 将每个已采纳 issue 渲染并落盘为 `proposalDir` 下的一份 `proposed/` Agent Note 草稿。

## 安全门

`safety/scanner.ts` 对插件草案源码施加固定的 13 项清单。`runSafetyCheck` 将清单折叠为 `pass`/`fail`/`needs-review` 判定并持久化一份 `EvolveSafetyReport`。任一 `fail` 即拦截；`needs-review` 转入人工审批。

## 插件进化

`evolve/naming.ts` 为新建插件派生 `jzl-` 前缀名，并强制 D10 边界（仅 `jzl-*` 插件可被 bump）。`generatePluginDraft` 解析名称并将源码生成委托给可选的 `selfEvolvePluginDraftDriver`；`approveAndMount` 拒绝挂载任何安全报告未通过的草案。

## Model Experience

### 反馈与进化状态

#### 模型看到什么

无。`ctx.selfEvolve` 不注册任何工具、提示词段或模型面上下文；`evolve/*` 事件为 log-only，不在 `deriveMessages()` 中。分析与草案生成运行在子代理会话中，而非反馈会话。

#### Token 影响

零。本包的任何反馈文本、issue、报告或草案都不会进入反馈会话的模型请求。

#### KV Cache 影响

独立。记录反馈或运行流水线不触碰模型请求前缀，也不会使原本可复用的 provider 缓存条目失效。

## Known Limitations and Deferred Work

- **安全门仅静态** — `runSafetyCheck` 运行确定性扫描器；LLM 代码审查与沙箱试运行层延后到 M3 驱动。
- **pproveAndMount 经可选动态 Cordis runner 挂载** — 无 ctx.dynamicCordisRunner 时，草案仅获批而不挂载。
- **issue/提案目录为插件自有工作态** — 经 `node:fs` 写入，而非 `ctx.fs` 接缝。
- **无跨进程 compare-and-set** — 域写入为单进程，与 storage-domain 的限制一致。
