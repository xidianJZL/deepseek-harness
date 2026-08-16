/**
 * Draft-prompt assembly: frames one accepted issue as the draft subagent's
 * user message. The instruction is kind-aware — a plugin kind asks for a
 * dynamic-runner host-half function body, while config/prompt/tool/ux/
 * architecture/other kinds ask for the matching artifact. Pure function of its
 * inputs.
 * @module @deepseek-ai/dsh-self-evolve/src/evolve/prompt
 */

import type { EvolveIssue, IssueKind } from '../types.ts'

/**
 * The host-half contract every plugin-kind draft must satisfy: the dynamic
 * Cordis runner evaluates `code.host` as the BODY of an async function, so the
 * output is plain JavaScript (no import/export, no TypeScript annotations) that
 * `return`s a plugin object. `ctx` / `harness` / `console` are sandbox globals.
 */
const PLUGIN_HOST_FORMAT = [
  '输出必须是纯 JavaScript 的函数体（无 import、无 export、无 TypeScript 类型标注），直接 `return` 一个插件对象：',
  '```js',
  'return {',
  "  name: '<名称>',",
  "  inject: ['<依赖服务>'],  // 可选；无依赖可省略",
  '  apply(ctx) {',
  '    // ctx：受限制的 Cordis Context（ctx.get / ctx.on / ctx.provide / ctx.effect）',
  '    // harness：handle / defineTool / registerTool',
  '  },',
  '}',
  '```',
  '- `name` 填上面「草稿信息」里的名称；`inject` 列出你真正依赖的服务名。',
  '- `ctx`、`harness`、`console`、`btoa`、`atob`、`TextEncoder`、`TextDecoder` 由沙箱直接提供，禁止 import。',
  '- 禁止 require / fetch / setTimeout / setInterval / setImmediate（改走 cordis 服务：在 inject 里声明后经 ctx.<service> 访问，如 ctx.fs、ctx.web、ctx.timeout）。',
  '- 文件系统统一走 `ctx.fs`（DSH FileSystem 服务，异步 API：`resolve` / `stat` / `readText` / `streamText` / `readBytes` / `listDir` / `writeText` / `editText`）。没有 `readFileSync` / `writeFileSync` / `outputFileSync` 等 Node fs 方法；需要读写文件时把 `apply` 声明为 `async apply(ctx)`，先 `await ctx.fs.resolve(path, { cwd })` 得到 target，再 `await ctx.fs.readText(target)` / `await ctx.fs.writeText(target, content)`。',
].join('\n')

/** Kind-specific instruction for what artifact the draft subagent produces. */
const KIND_INSTRUCTIONS: Readonly<Record<IssueKind, string>> = {
  'new-plugin': `生成一个可被 DeepSeek Harness 动态挂载器加载的插件。\n${PLUGIN_HOST_FORMAT}`,
  'improve-plugin': `生成对现有插件的改进代码，输出完整的插件函数体。\n${PLUGIN_HOST_FORMAT}`,
  'config': '生成配置变更（cordis.patch.yml / settings.yaml 片段或 JSON patch），并说明改动点与影响。',
  'prompt': '生成 prompt / system-prompt 变更文本（改动的完整段落，说明前后差异）。',
  'tool': '生成工具定义或调用链路的变更代码（TypeScript 补丁）。',
  'ux': '生成前端 UI 变更代码（TSX/TS 补丁），说明改哪个文件、如何改。',
  'architecture': '生成架构设计文档（Markdown），说明结构、职责划分与取舍。',
  'other': '生成通用解决方案说明与代码（Markdown + TypeScript 片段）。',
}

/**
 * Build the draft subagent's single user message. The output contract is a
 * single `code` string carrying the kind-appropriate draft.
 * @param issue - the accepted issue.
 * @param name - the resolved draft name.
 * @param mode - create-new or bump-version.
 * @returns the complete prompt text.
 */
export function buildDraftPrompt(issue: EvolveIssue, name: string, mode: 'create-new' | 'bump-version'): string {
  const evidence = issue.evidence.map(item => `- ${item}`).join('\n')
  const instruction = KIND_INSTRUCTIONS[issue.kind]
  return [
    '根据下面的改进 issue，生成解决方案草稿。',
    '',
    '## 草稿信息',
    `- 名称：${name}`,
    `- 类型：${issue.kind}`,
    `- 模式：${mode === 'create-new' ? '新建' : '版本升级'}`,
    '',
    '## Issue',
    `- 标题：${issue.title}`,
    `- 描述：${issue.description}`,
    `- 建议：${issue.suggestion}`,
    '',
    '## 证据',
    evidence === '' ? '（无）' : evidence,
    '',
    '## 输出要求',
    '只通过 `code` 字段输出草稿内容——不要写任何文件、不要调用任何工具，直接把草稿作为字符串返回。',
    instruction,
    '1. 只使用安全、无副作用的方案（不 eval、不 child_process、不访问外部网络）。',
    '2. 保持最小实现，只解决 issue 描述的问题。',
    '3. 用注释说明改动意图。',
    '',
  ].join('\n')
}
