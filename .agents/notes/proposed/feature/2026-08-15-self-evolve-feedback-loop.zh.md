# Agent Note: self-evolve — feedback-driven harness self-evolution

Status: proposed

[English](2026-08-15-self-evolve-feedback-loop.md) | 中文

## Problem

DSH 只有反馈「采集」（`message-feedback` 的消息级评分、`/feedback` 的自由文本），却没有反馈「闭环」：一条被记录的抱怨永远不会变成对 harness 本身可落地的改进。说「这不对」的用户只留下一个评分；harness 不会把该信号转化为新的 Cordis 插件、对现有插件的改进或任何具体变更。扩展面已经就绪（产品的每个部分都是插件），但「分析反馈 → 提议变更 → 安全实现」的流水线并不存在。

## Proposal

新增 `@deepseek-ai/dsh-self-evolve` 宿主服务与 `@deepseek-ai/dsh-client-ui-self-evolve` 浏览器反馈条，二者均为 opt-in，置于 `examples/self-evolve/cordis.yml` overlay 之后。

- **采集（M0）。** 一轮完成后，停靠的 `FeedbackBar` 只提供三种非阻塞选择——写反馈、跳过、静音（会话级）。跳过与静音仅为浏览器本地，因此未答复的提示绝不会启动进化流程。提交经 `selfEvolve.submitFeedback` 追加 log-only `evolve/feedback` 事件与 `self_evolve` 域行。
- **分析 + issue（M1）。** 当 `trigger: auto`，服务将轮次降为脱敏摘要，并经 `analysis/subagent-driver.ts` 驱动一次性子代理（`ctx.subagents`）；其结构化输出投影为 `EvolveIssue`（每个改进点一份 `issueDir` 下的 markdown）与 `EvolveAnalysis` 行。`listPendingIssues`/`getAnalysis`/`setIssueStatus` 暴露决策面。
- **行动（M2）。** `generateProposal` 将一份已采纳 issue 渲染为 `proposalDir` 下的 `proposed/` Agent Note 草稿并推进其状态。
- **进化 + 安全门（M3）。** `generatePluginDraft` 为新建插件解析 `jzl-` 前缀名（D1）并强制 D10 边界（仅 `jzl-*` 目标可被 bump），随后将源码生成委托给可选草案驱动。`runSafetyCheck` 运行固定的 13 项静态清单（`safety/scanner.ts`）并持久化 `EvolveSafetyReport`；`approveAndMount` 拒绝挂载任何报告未通过的草案。

分析与草案生成是可选接缝：没有驱动时，反馈仍会记录。静态安全门是当前承重层；LLM 审查、沙箱试运行层与动态 Cordis 挂载被延后。

## Alternatives considered

- **直接经 `ctx.llm` 分析。** 拒绝：旁路模型调用违反会话日志不变量；子代理子会话保持分析可回放且隔离。
- **扩展 `message-feedback` 而非新建包。** 拒绝：消息反馈是无轮次边界的消息级侧车；进化循环需要轮次级事件与自有域。
- **无门自动安装生成的插件。** 拒绝：fail-closed 安全正是重点；每个草案在挂载前都须通过 13 项清单。
- **经 `ctx.fs` 挂载。** 暂拒绝：issue/提案目录是插件自有工作态；在需要模型面文件操作前 `node:fs` 已足够。

## Acceptance criteria

- `submitFeedback` 记录 log-only 事件与域行，对 `deriveMessages()` 不可见；空白/超长/缺会话/缺轮次输入以带类型码失败。
- 用 mock 分析驱动，提交 → 分析 → 待办 issue → 提案 →（草案 → 安全校验）经域与 `issueDir`/`proposalDir` 文件系统完整闭环。
- `runSafetyCheck` 对含 `eval`/命令拼接/硬编码凭证的草案判 fail，对良性源码判 pass。
- `generatePluginDraft` 将新插件命名为 `jzl-<slug>` 并拒绝非 `jzl-*` 的 bump 目标。
- 每个已交付行为都可由 `cordis.yml` 配置；未打补丁的 profile 行为与之前一致。

## Risks

- **静态启发式不等于安全证明。** 扫描器只捕获语法标记；在信任生成的插件前需要 LLM 审查与沙箱试运行层。
- **issue/提案文档不受策略约束。** 目录可在无保留规则下增长；后续消费者必须自有限额。
- **`node:fs` 写入绕过沙箱接缝。** 对插件自有工作态可接受，但未来迁移到 `ctx.fs` 必须保留原子性与沙箱策略。
- **`runSafetyCheck` 此前直接信任线上 `draftId`(2026-08-16 事件)。** `KvTable.put` 写入时不会重新校验 spec,因此线上的非 UUID `draftId` 会落盘并毒化下次 `DomainFacility.open()` 的加载(`safety_reports.draftId` 报 `invalid-record`)。Remote 现已用 `evolveSafetyReportSchema.shape.draftId.safeParse` 在任何扫描前拒绝并返回 `draft-id-invalid`。事件发现于清理一次早期手工测试遗留的脏 `~/.dsh/storages/self_evolve.json`;备份保留为 `self_evolve.json.bak-20260816-0118`。
