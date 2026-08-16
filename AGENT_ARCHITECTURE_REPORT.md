# DeepSeek Harness 架构分析总报告

> 本报告基于仓库 `D:\code\AIproject\Agent\deepseek-harness` 当前 HEAD 状态生成。
> 项目为 pre-1.0 开发者预览版本，遵循"基础先行于兼容性"的 stance——下文中的版本号、API、文件路径均以源码为准。
>
> 报告面向**五类读者**：产品经理 / 测试工程师 / 项目管理者 / 新人 / 内核开发。每一节先用通俗语言讲"是什么 / 为什么"，再展开"怎么做 / 在哪一行"。

---

## 📋 项目概览卡片

| 项目信息 | 内容 |
|----------|------|
| **项目名称** | DeepSeek Harness（命令名 `dsh`） |
| **主要语言** | TypeScript（strict + noImplicitAny），辅以少量 Rust（`native/landlock-run`）和 Python SDK |
| **代码规模** | pnpm monorepo，49 个 npm 包（`packages/*/*`），约 ~190+ 内部子包；核心源码 80K~120K 行（TypeScript） |
| **一句话定位** | 基于 vendored Cordis 的"全插件化"开源 AI Agent 框架，让 DeepSeek 模型能在浏览器、终端、自动化协议中以可替换、可审计、可回放的方式驱动工具调用 |
| **目标用户** | CLI 开发者、自动化集成方、企业内部 Coding Agent 平台 |
| **核心技术栈** | Cordis（插件运行时） + DeepSeek v4-flash（默认模型） + pnpm workspaces + VitePress（文档站点）+ Node.js 22.19+ |

---

## 1. 执行摘要

### 1.1 项目是什么？

DeepSeek Harness 是一个**插件化的 AI Agent 运行框架**。它的全部能力——模型适配、工具系统、会话日志、Agent 循环、安全护栏、UI 表面——都通过**插件**组合在一棵 Cordis 树上。仓库内 `vendor/` 目录 vendored 了 Cordis 的核心源代码（fork 自上游 [cordiverse/cordis](https://github.com/cordiverse/cordis)），并在此基础上扩展 `dsh-*` 命名空间。文档把这种设计称为 *"everything is a plugin"*。

这意味着没有"内核代码"是开发者不能替换的：换模型只需注册一个新的 `LlmAdapter`；换工具集合只需挂载新的 `cordis.yml`；换前端只需替换 `dsh-web-app` 这个 bundle。

### 1.2 核心能力

| 能力 | 说明 | 限制/边界 |
|------|------|-----------|
| **多 Profile 启动** | `dsh web`（浏览器 UI）、`dsh headless`（单次 CLI 任务）、`dsh --profile <自定>`（用户组合）都共享同一棵 Cordis 树 | 自定 profile 需要手写 `cordis.yml`，门槛较高 |
| **可替换的 LLM 适配器** | DeepSeek（默认）、pi-ai（多 Provider 路由，含 OpenAI/Anthropic 等）、自定义适配器都通过 `ctx.llm.registerAdapter` 注入 | 当前 DeepSeek 官方端点不支持图像输入（`serialize.ts` 显式拒绝） |
| **沙箱化的本地执行** | Linux（bwrap + landlock）、macOS（seatbelt）、Windows（ACL）三平台同世界（same-world）进程级沙箱 | 仅约束文件写入；不约束网络与进程可见性 |
| **会话级可回放** | 所有模型可见输入必须从会话日志重建（"Model-visible ⟺ logged" 不变量） | 新增模型可见输入必须扩 `SessionEventMap` |
| **三层工具调用** | `native`（直送 schema）、`code`（生成 SDK + `run_code` 沙箱）、`both`（并行） | code 模式仅 TypeScript 和 Python SDK |
| **背景任务与会话内定时** | `ctx.jobs`（任意后台）+ `ctx.schedule`（会话内 one-shot / 周期提醒） | 周期提醒最小间隔 300s |
| **子代理 / 派生子会话** | `spawn`（独立子 agent）、`fork`（继承父已完成 turn 前缀）、`continuable`（可跨 turn 控制） | 派生的会话不共享父的活跃状态 |
| **多平台前端** | Web 浏览器（`dsh-web-app`）、ACP 自动化协议、JSON-RPC SDK | Web 客户端强绑定 React + Vite 构建链 |

### 1.3 关键设计亮点

1. **会话日志是模型的唯一真源**。模型请求体是会话日志的纯函数（`session.deriveMessages()` + `requestHeader()` 折叠），`assistant/chunk` 事件保留原始流用于回放。这意味着任何模型行为都能从 `SessionEvent` 序列中重新构建——便于回放、调试、A/B、审计。
2. **能力三角色缝（Capability Seam）**。每个能力都设计为 **Service Definition / Service Provider / Consumer** 三角色完整闭环；一个能力要么完整实现，要么不引入。这避免了"半个能力"的抽象漂移。
3. **Patch Layering 而非 Inherit 继承**。Bundle 用 `cordis.patch.yml` 按 `id` 覆盖整行 `config`，不深合并；模式相关配置只出现在模式 bundle 中。这让配置语义扁平、可追溯。
4. **作用域化注册（ScopedLayers）**。每个 Agent 携带自己的 scope；同一服务可对不同 Agent 暴露不同工具集、不同提示词、不同权限。`agent.ctx` 即作用域入口。
5. **Abort 融合三方**。每个 Agent 的 `AbortController` 同时 fuse 调用方信号、拥有者 fiber 卸载信号、工厂销毁信号——任何一方退出都会干净回滚。
6. **fail-closed 沙箱**。沙箱后端若不可用则返回 `SANDBOX_UNAVAILABLE` 错误，绝不"静默回退到无沙箱"——这是安全语义而非性能优化。

### 1.4 已知局限

| 局限 | 影响 | 建议 |
|------|------|------|
| **Pre-1.0，无兼容性承诺** | `SESSION_FORMAT_VERSION = 0`，on-disk 格式随时可能改 | 升级前读 release notes + CHANGELOG |
| **DeepSeek 官方端点无视觉能力** | `serialize.ts` 拒绝 `image` 块 | 改用 pi-ai 或自建适配器 |
| **Web UI 与宿主强耦合** | `client/*` 包有专门的导出约束（`/client` 入口、store 工厂、slot 协议） | 改前端必须读 `packages/client/AGENTS.md` |
| **文档量大但分层严格** | `docs/architecture.md` 是权威架构地图；其余按"主页唯一"原则分散 | 先读 AGENTS.md → architecture.md → 各子系统页 |
| **测试门槛高** | 单元测试要求每文件 100% 覆盖率（`test:coverage` 是 CI gate），快照测试需真实模型 key | `test:snapshot:record` 需要 `DEEPSEEK_API_KEY` |

---

## 2. 系统架构总览

### 2.1 模块依赖图

```mermaid
flowchart TB
    %% 用户入口
    subgraph 用户层
        CLI["dsh CLI (apps/cli)"]
        ACP["dsh-acp (packages/acp)"]
        WebUI["Browser (apps/web)"]
        SDK["JSON-RPC SDK (packages/sdk)"]
    end

    %% 引导层
    subgraph 引导层
        AppBoot["app-boot (packages/boot/app-boot)"]
        Cmdline["cmdline (packages/boot/cmdline)"]
    end

    %% Bundle 层
    subgraph Bundle层
        Base["dsh-base (packages/bundle/base)"]
        WebApp["dsh-web-app (packages/bundle/web-app)"]
        Headless["dsh-headless (packages/bundle/headless)"]
    end

    %% 核心层
    subgraph 核心层_Cordis
        AgentLoop["agent-loop"]
        Agent["agent"]
        Session["session"]
        Tools["tools"]
        SystemPrompt["system-prompt"]
        Scope["scope"]
    end

    %% LLM 层
    subgraph LLM层
        LLM["llm (Service Definition)"]
        DeepSeek["llm-deepseek"]
        PiAI["llm-pi-ai"]
        Retry["llm-retry"]
        TokenMeter["token-meter"]
    end

    %% 能力缝
    subgraph 能力缝
        Shell["shell"]
        Subprocess["subprocess"]
        Terminal["terminal"]
        FS["fs"]
        LSP["lsp"]
        Web["web (search/fetch)"]
        Sandbox["sandbox"]
        SandboxPolicy["sandbox-policy"]
        SandboxLocal["sandbox-local"]
        SandboxACL["sandbox-windows-acl"]
        Compaction["compaction"]
        Storage["storage"]
    end

    %% 交互
    subgraph 交互层
        Approval["user-approval"]
        UserQuestions["user-questions"]
        Commands["commands"]
        PermissionPresets["permission-presets"]
    end

    %% 后台
    subgraph 后台
        Jobs["jobs + jobs-local"]
        Schedule["schedule"]
        Subagent["subagent + providers"]
        Workflow["workflow"]
    end

    %% 扩展
    subgraph 扩展
        Skill["skill"]
        MCP["mcp-client"]
        Hooks["hooks-claude-code"]
        Goal["goal + tool-goal"]
        Plan["plan-mode"]
        Feedback["feedback"]
        Todo["todo"]
    end

    %% 持久化
    subgraph 持久化
        SessionPersistence["session-persistence-jsonl"]
        SessionQuery["session-query-sqlite"]
        Settings["settings-file"]
        Credentials["credentials-local"]
        Identity["anonymous-user-id"]
    end

    %% 客户端
    subgraph 客户端
        ClientRuntime["client/runtime"]
        ClientReact["client/web-react"]
        UI["client/ui-* (35 packages)"]
    end

    %% Host
    subgraph Host
        Webserver["webserver"]
        APIProxy["apiproxy"]
        PluginInventory["plugin-inventory"]
    end

    %% API
    subgraph API
        Gateway["api/gateway"]
        Remotes["api/remotes"]
        Typert["typert + typert-registry + typert-loader"]
    end

    %% 连接
    CLI --> AppBoot
    ACP --> AppBoot
    SDK --> AppBoot
    WebUI --> Webserver
    AppBoot --> Base
    AppBoot --> WebApp
    AppBoot --> Headless

    WebApp --> Base
    Headless --> Base

    Base --> AgentLoop
    Base --> Agent
    Base --> Session
    Base --> Tools
    Base --> SystemPrompt
    Base --> LLM

    AgentLoop --> Agent
    AgentLoop --> Session
    AgentLoop --> Tools
    AgentLoop --> LLM

    LLM --> DeepSeek
    LLM --> PiAI
    LLM --> Retry
    LLM --> TokenMeter

    Tools --> Approval
    Tools --> Sandbox
    Tools --> Shell
    Tools --> FS
    Tools --> Subprocess
    Tools --> Web

    Shell --> Subprocess
    Terminal --> Subprocess
    SandboxPolicy --> Sandbox
    Sandbox --> SandboxLocal
    Sandbox --> SandboxACL

    AgentLoop --> Jobs
    AgentLoop --> Schedule
    AgentLoop --> Subagent
    AgentLoop --> Workflow
    AgentLoop --> Goal
    AgentLoop --> Plan

    Agent --> Workspace
    Session --> SessionPersistence
    Session --> SessionQuery
    Session --> Storage
    Session --> Settings
    Session --> Credentials
    Session --> Identity

    Base --> Skill
    Base --> MCP
    Base --> Hooks
    Base --> Todo
    Base --> Feedback

    WebApp --> Webserver
    WebApp --> APIProxy
    WebApp --> PluginInventory
    Webserver --> ClientRuntime
    APIProxy --> Gateway
    Gateway --> Typert
    Typert --> Remotes
    ClientRuntime --> ClientReact
    ClientReact --> UI
```

### 2.2 技术栈速查

| 层级 | 技术选型 | 选择理由 |
|------|----------|----------|
| AI 模型 | DeepSeek v4-flash（默认），可选 OpenAI/Anthropic 等 | v4-flash 性价比高；pi-ai 多 Provider 适配可拓展 |
| 编程语言 | TypeScript（strict, ESM, noImplicitAny） | 与 Cordis 生态一致；类型即契约 |
| 插件运行时 | Vendored Cordis（fork 自 cordiverse/cordis） | 全插件化、声明式配置、原生 ESM |
| 包管理 | pnpm workspaces（pnpm-workspace.yaml） | monorepo 标准；锁文件可重放 |
| 文档站 | VitePress | 中文/英文双语、`pnpm website:build` 兼 dead-link 校验 |
| 沙箱内核 | Linux：bwrap + landlock；macOS：seatbelt；Windows：NTFS ACL | 跨平台 fail-closed |
| 数据存储 | JSONL session log + SQLite 全文索引 | JSONL 便于回放；SQLite 提供 `session-query` 搜索 |
| 工具调用 | JSON Schema + Code Mode（TS/Python SDK） | 标准化；Code Mode 降低 token 消耗 |

### 2.3 关键设计决策速查

| 决策点 | 选择 | 为什么这样选 | 对用户的影响 |
|--------|------|---------------|--------------|
| **插件模型** | 全 Cordis 插件 | 没有特权核心可 patch | 任何能力都可换；学习曲线陡 |
| **配置语义** | `cordis.patch.yml` 按 id 整行替换 | 扁平可追溯 | 模式相关配置必须在模式 bundle |
| **请求体来源** | 纯函数于 session log | 模型可见 ⟺ 可回放 | 新增输入必须扩 SessionEventMap |
| **工具调用** | JSON Schema + 可选 Code Mode | 标准化 + token 经济 | Code Mode 工具需 SDK 重新生成 |
| **沙箱策略** | fail-closed 同世界 | 安全语义优先 | 缺后端时拒绝执行，不是回退无沙箱 |
| **Abort 融合** | 调用方 + 拥有者 + 工厂三方 | 任何一方退出都干净回滚 | 没有"半生不熟"的状态 |
| **持久化** | JSONL（事件源）+ SQLite（搜索） | 分工明确 | 重型检索走 SQLite |

---

## 3. 使用指南

### 3.1 快速开始

```bash
# 1. 安装依赖（Node 22.19+）
pnpm install

# 2. 构建所有包
pnpm run build

# 3. 设置 DeepSeek API key
echo "DEEPSEEK_API_KEY=sk-..." > .env

# 4. 启动 Web UI（默认 http://127.0.0.1:3080）
pnpm dsh --profile web

# 5. 启动 CLI 单次任务
pnpm dsh --profile headless "帮我分析 src/index.ts 的复杂度"

# 6. 查看当前 profile 实际加载的 plugin 树
pnpm dsh --profile web --dump-config
```

### 3.2 配置说明

| 配置项 | 默认值 | 说明 | 修改建议 |
|--------|--------|------|----------|
| `--profile` | `web` | 选择 profile（web / headless / 用户自定） | 大多数场景保持 web |
| `dsh-base` persona | 默认通用 coding agent | `system-prompt.persona` 在 web-app / headless bundle 中覆盖 | web 模式已是 coding agent |
| `tools.mode` | `native` | `native` 直送 schema；`code` 走 run_code；`both` 并行 | 长上下文考虑 `code` 节省 token |
| `sandbox.mode` | `workspace-write` | 见 `dsh-sandbox-policy` | CI 环境用 `read-only` |
| `approval.policy` | `ask` | 危险操作是否需要确认 | 自动化场景用 `never`（务必审计） |
| `DEEPSEEK_API_KEY` | 必须设置 | DeepSeek 模型 key | 通过 settings UI 配置也可 |
| `DSH_HOME` | `~/.dsh` | Harness home 路径（profile、settings、credentials） | 多用户环境可分目录 |

### 3.3 限制与注意事项

| 场景 | 限制 | 替代方案 |
|------|------|----------|
| 超长会话 | 触发自动 compaction（见 `dsh-compaction`） | 手动拆分会话 |
| Windows + 沙箱 | 仅 NTFS ACL 实现（`partial` 强制），不支持 console 隔离 | 用 WSL 获得 landlock/bwrap |
| 危险命令 | 默认 `ask` 策略 | 用 `/permission` 切到预设（`worktree`/`auto`/`full-access`） |
| 切换 Provider | `pi-ai` 可挂，但需要 `llm-pi-ai:` 设置段 | 在 Web UI 的 Models 页面配置 |
| macOS Apple Silicon | seatbelt 支持，但需 Xcode CLT | 启用 `Full Disk Access` 给 dsh |

### 3.4 故障排查

| 问题 | 可能原因 | 解决方案 |
|------|----------|----------|
| `dsh --profile web` 启动后空白 | API key 未配置或 key 失效 | 在 Models 页面设置 key，或检查 `.env` |
| 工具调用失败 `UNKNOWN_TOOL` | Code Mode 下直接调了非 `run_code` 工具 | 切换到 `native` 模式，或用生成的 SDK |
| 沙箱 `SANDBOX_UNAVAILABLE` | 后端不可用（Linux 无 bwrap/landlock 等） | 安装 `bubblewrap` 或 `linux-*-landlock-run` 包 |
| 会话回放失败 | `SESSION_FORMAT_VERSION` 升级 | 升级前导出；旧 session 不保证兼容 |
| `pnpm run test` 卡在 coverage | 100% 覆盖率 gate | 新增分支时同步加测试；用 `verify-package-invariants` |

---

## 4. 设计决策与权衡

| 决策 | 选择 | 备选方案 | 为什么选这个 | 代价 |
|------|------|----------|--------------|------|
| **插件模型** | 全 Cordis | 类 Next.js 的中央 kernel | 一切皆可换，零特权核心 | 学习曲线陡；类型契约需 declaration merging |
| **请求体纯函数** | session log → request | 直接构造请求对象 | 模型可见 ⟺ 可回放 | 新模型可见输入必须扩 SessionEventMap |
| **Patch Layering** | 整行替换 `config` | 深合并 | 扁平可追溯 | 模式相关值要复述全部键 |
| **Abort 融合** | 调用方 + 拥有者 + 工厂 | 单一信号 | 三方任意退出都能干净回滚 | 需要明确信号 owner |
| **沙箱策略** | fail-closed 同世界 | 容器/VM 隔离 | 共享 host kernel，FS 视图一致 | 不约束网络/进程可见 |
| **Code Mode** | 生成 SDK + `run_code` | 直送所有 schema | token 经济；模型聚焦 | TS/Python 双栈维护；code 模式工具受限 |
| **会话日志** | JSONL + SQLite 索引 | 单 SQLite | JSONL 便于审计；SQLite 搜索快 | 双存储需 projection 插件对齐 |
| **Scope 化注册** | 每个 agent 一个 scope | 全局注册 | 同一服务对不同 agent 暴露不同工具 | 工具集管理略复杂 |

---

## 5. 扩展指南

### 5.1 添加新工具

需要修改/新建：

1. 新建 `packages/<group>/tool-<name>/`，声明 `ToolDefinition`（name / description / parameters / output / execute / render）
2. 在目标 bundle 的 `cordis.patch.yml` 用 `id` 插入该包
3. 可选：注册 `presentation`（`generic` / `terminal` / `diff`）
4. 可选：注册到 `system-prompt.tools` provider 让 prompt 包含工具说明

骨架示例：

```ts
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';

export const myTool: ToolDefinition = {
  name: 'my_tool',
  description: '一句话描述',
  parameters: {
    type: 'object',
    properties: { arg1: { type: 'string' } },
    required: ['arg1'],
  },
  output: {
    schema: { type: 'object', properties: { result: { type: 'string' } } },
    render: (args, value) => [{ type: 'text', text: String(value.result) }],
  },
  async execute(args, exec) {
    return { result: `processed ${args.arg1}` };
  },
  presentCall: (args) => ({ kind: 'generic', title: 'My Tool', args }),
  presentResult: (args, value) => ({ kind: 'generic', title: 'My Tool Result', value }),
};
```

### 5.2 添加新 Provider

需要修改/新建：

1. 实现 `LlmAdapter`（`packages/llm/llm/src/index.ts:180`）— `providerInfo` / `stream` / `providerRetryPolicy` / `listModels` / `resolveModel`
2. 在 bundle 中注册：`ctx.llm.registerAdapter(['my-provider'], new MyAdapter())`
3. 实现 `serializeRequest` 把 `Message[]` 转 wire；`translate` 把 wire chunk 转 `StreamChunk`

参考：`packages/llm/llm-deepseek/src/adapter.ts`。

### 5.3 添加新 Sandbox 后端

需要修改/新建：

1. 实现 `SandboxProvider`（`packages/sandbox/sandbox/src/index.ts`）：`probe()`、`confine(policy)` 返回 `ConfinedArgv`
2. 必须 fail-closed：若 probe 失败或无法 enforce，返回 `SANDBOX_UNAVAILABLE` 错误，不允许"无沙箱回退"
3. 在目标 bundle 注册 `id: sandbox`，选择 `name: '@deepseek-ai/dsh-sandbox-<name>'`

### 5.4 添加新前端 UI 组件

需要修改/新建：

1. `packages/client/ui-<name>/`：浏览器端 UI 包（`/client` 入口）
2. 通过 `ctx.slots.register({ name, children, store?, inject? }, Component)` 注册
3. 严格遵守 `packages/client/AGENTS.md` 的 slot/store/inject 规则

---

## 6. 代码质量评估

| 维度 | 评分 | 说明 |
|------|------|------|
| **可维护性** | ★★★★★ | 一切皆插件，每能力三角色完整闭环 |
| **可扩展性** | ★★★★★ | 注册 = 效果；dispose 自然回滚 |
| **代码清晰度** | ★★★★☆ | 类型即契约；声明式事件；少量 defensive code 较密集 |
| **文档完整性** | ★★★★★ | architecture.md + 各子系统页 + Agent Notes 三层 |
| **测试覆盖** | ★★★★★ | per-file 100% coverage gate；snapshot 涵盖模型行为 |

> 注：评分基于"开源项目同等规模"的横向对比。

---

## 7. 推荐阅读顺序

| 角色 | 阅读顺序 | 重点关注 |
|------|----------|----------|
| 产品经理 | 1.1 → 1.2 → 3.2 → 3.3 | 能力边界 + 限制 |
| 测试工程师 | 2.1 → 各模块的契约节 → 7（snapshot 测试） | 模块依赖 + 测试策略 |
| 项目管理者 | 1.3 → 4 → 5 | 设计决策 + 扩展路径 |
| 新人入门 | 1.1 → 3.1 → docs/architecture.md → 各模块一句话总结 | 全局图 + 启动 |
| 内核开发 | 按 [agent_architecture_analysis/](./agent_architecture_analysis/) 顺序读全部 | 全部章节，重点代码路径与权衡 |

---

## 8. 子文档导航

更详细的逐模块拆解见 `agent_architecture_analysis/`：

| 文件 | 内容 |
|------|------|
| [00_index.md](./agent_architecture_analysis/00_index.md) | 总索引 + 快速检索 |
| [01_agent_loop.md](./agent_architecture_analysis/01_agent_loop.md) | Agent 循环机制 |
| [02_session_log.md](./agent_architecture_analysis/02_session_log.md) | 会话日志与可回放 |
| [03_tool_system.md](./agent_architecture_analysis/03_tool_system.md) | 工具系统与五步管线 |
| [04_system_prompt.md](./agent_architecture_analysis/04_system_prompt.md) | 系统提示词装配 |
| [05_llm_layer.md](./agent_architecture_analysis/05_llm_layer.md) | LLM 适配层 |
| [06_sandbox.md](./agent_architecture_analysis/06_sandbox.md) | 沙箱与跨平台执行隔离 |
| [07_plugin_composition.md](./agent_architecture_analysis/07_plugin_composition.md) | 插件组合（profiles/bundles/scopes） |
| [08_extensions.md](./agent_architecture_analysis/08_extensions.md) | 扩展系统（skill/MCP/hook/plugin） |
| [09_background_jobs.md](./agent_architecture_analysis/09_background_jobs.md) | 后台系统（jobs/schedule/subagent/workflow） |
| [10_interaction.md](./agent_architecture_analysis/10_interaction.md) | 交互（approval/ask-user/commands/permissions） |
| [11_safety_guard.md](./agent_architecture_analysis/11_safety_guard.md) | 安全与循环卫生 |
| [12_session_persistence.md](./agent_architecture_analysis/12_session_persistence.md) | 持久化（session/setting/credentials/identity） |
| [13_web_frontend.md](./agent_architecture_analysis/13_web_frontend.md) | Web 前端栈 |
| [14_cross_module_analysis.md](./agent_architecture_analysis/14_cross_module_analysis.md) | 跨模块时序 + 错误传播链 |
| [99_appendix.md](./agent_architecture_analysis/99_appendix.md) | 术语表 + 文件清单 |
