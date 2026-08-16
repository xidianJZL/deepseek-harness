# @deepseek-ai/dsh-client-ui-self-evolve

[English](README.md) | 中文

反馈驱动自进化的浏览器半侧：经 `conversation.input.dock` 槽位停靠在消息输入框上方的 `FeedbackBar`。一轮对话完成后，它提供三种非阻塞选择——写反馈、不反馈、不再提醒（会话级）。提交一条意见经生成的 `selfEvolve` Remote；跳过与静音仅为浏览器本地，因此未答复的提示绝不会启动进化流程。

反馈条从 owner share（`session.running`、`session.turnEnds`）读取已完成轮次事实，并调用在注册时绑定会话 id 的注入动词 `onSubmit`。轮次号、运行状态与意见文本绝不进入模型请求。

## Model Experience

### 反馈条状态

#### 模型看到什么

无。反馈条是浏览器本地 chrome；提交的意见经 `selfEvolve.submitFeedback` Remote 走宿主机，宿主追加的 log-only `evolve/feedback` 事件不在 `deriveMessages()` 中。

#### Token 影响

零。本包的任何反馈文本、轮次号或 id 都不会进入模型请求。

#### KV Cache 影响

独立。显示或提交反馈条不触碰模型请求前缀，也不会使原本可复用的 provider 缓存条目失效。

## Known Limitations and Deferred Work

- **静音与跳过状态为浏览器本地** — 会话级「不再提醒」与已处理轮次状态存于组件 state，刷新后重置；M1 里程碑将其移入持久化的会话级 slot store。
- **暂无 issue 面板** — M1 里程碑新增待办 issue 决策界面；当前仅交付反馈采集条。
