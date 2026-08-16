/**
 * 挂载/完成按钮禁用决策（纯函数）。
 *
 * 背景：本轮把 disabled 条件由 result !== 'pass' 收紧为 result === 'fail'，
 * 即仅评审结果为 fail 时禁用按钮，pass / needs-review / 未评审均视为可点。
 * 该逻辑原内联在 SelfEvolveSection.tsx 且 ui-self-evolve 无任何 .spec.*，
 * 回归风险高，故抽成纯函数并补 vitest 单测。
 */

export type ReviewResult = 'pass' | 'needs-review' | 'fail'

export interface ReportLike {
  result?: ReviewResult | string | null
}

export interface DraftLike {
  sessionId?: string
}

export interface ButtonClickability {
  /** 挂载按钮可点：需 report 且 result !== 'fail' */
  mount: boolean
  /** 完成按钮可点：需 processing + report + result !== 'fail' */
  complete: boolean
}

export function getButtonClickability(
  issue: unknown,
  report: ReportLike | null | undefined,
  draft: DraftLike | null | undefined,
  currentSessionId: string | null | undefined,
): ButtonClickability {
  // issue / currentSessionId 为预留参数：当前决策不依赖它们，
  // 保留是为了对齐组件作用域已有的四个变量，避免未来扩展时改签名。
  void issue
  void currentSessionId

  const hasReport = report != null
  // 本轮核心改动：仅 result === 'fail' 判不可点
  const resultOk = hasReport && report?.result !== 'fail'
  // processing：存在处理中草稿即视为处理中（对应单测分支「无草稿 → 完成禁用」）
  const processing = draft != null

  return {
    mount: hasReport && resultOk,
    complete: processing && hasReport && resultOk,
  }
}
