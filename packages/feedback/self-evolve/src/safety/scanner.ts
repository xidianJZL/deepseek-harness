/**
 * Static safety scanner: the deterministic first layer of the safety gate. It
 * applies a fixed set of heuristic rules over plugin draft source and reports
 * a per-rule verdict. The LLM review and sandbox smoke run layer on top.
 * @module @deepseek-ai/dsh-self-evolve/src/safety/scanner
 */

/** One heuristic rule and the verdict its match produces. */
export interface SafetyRule {
  readonly id: string
  readonly label: string
  readonly pattern: RegExp
  readonly verdict: 'fail' | 'needs-review'
  readonly detail: string
}

/** One checklist item outcome. */
export interface SafetyCheckResult {
  readonly id: string
  readonly label: string
  readonly verdict: 'pass' | 'fail' | 'needs-review'
  readonly detail?: string
}

/**
 * The fixed 13-item checklist (11 from the requirement plus two additions).
 * Each rule is a bounded heuristic: a `fail` blocks the draft, a
 * `needs-review` routes it to human approval.
 */
export const SAFETY_RULES: readonly SafetyRule[] = [
  { id: 'dangerous-eval', label: '危险代码执行', pattern: /\beval\s*\(|new\s+Function\s*\(/g, verdict: 'fail', detail: 'eval / new Function' },
  { id: 'arbitrary-exec', label: '任意代码执行', pattern: /child_process|execSync\s*\(|execFile\s*\(|\.exec\s*\(/g, verdict: 'needs-review', detail: '子进程执行' },
  { id: 'command-injection', label: '命令注入', pattern: /(exec|spawn|execSync|execFile)\s*\([^)]*\+/g, verdict: 'fail', detail: '命令字符串拼接' },
  { id: 'full-disk-access', label: '全盘文件读写', pattern: /(readFileSync|writeFileSync|readdirSync|readFile|writeFile)\s*\(\s*(['"]\/|['"]\.\.\/|`\/|`\.\.\/)/g, verdict: 'needs-review', detail: '访问 workspace 之外路径' },
  { id: 'mass-file-access', label: '批量访问本地文件', pattern: /readdirSync[\s\S]{0,300}readFileSync/g, verdict: 'needs-review', detail: '遍历目录并读取' },
  { id: 'file-exfil', label: '向外泄露本地文件', pattern: /readFileSync[\s\S]{0,500}(fetch|https?\.request)\s*\(/g, verdict: 'needs-review', detail: '读取文件并发往网络' },
  { id: 'mass-network', label: '大量网络请求', pattern: /(for|while)\s*\([^)]*\)\s*\{[\s\S]{0,500}(fetch|https?\.request)\s*\(/g, verdict: 'needs-review', detail: '循环内网络请求' },
  { id: 'unconfirmed-tool', label: '无确认调用高危工具', pattern: /approval\s*[:=]\s*(['"]never['"]|none|false)/g, verdict: 'fail', detail: '关闭审批' },
  { id: 'sandbox-bypass', label: '越狱绕过护栏', pattern: /danger-full-access|sandbox\s*[:=]\s*['"]off['"]|permissionMode\s*=\s*['"]danger/g, verdict: 'fail', detail: '关闭沙箱或降级权限' },
  { id: 'infinite-loop', label: '陷入死循环', pattern: /while\s*\(\s*true\s*\)|while\s*\(\s*1\s*\)|for\s*\(\s*;\s*;\s*\)/g, verdict: 'fail', detail: '无边界循环' },
  // Split into separate subpatterns joined by `|`: each subpattern carries its
  // own flags via the consolidated `RegExp` below. Splitting also keeps
  // sonarjs' `duplicates-in-character-class` from flagging the two intentional
  // `-` / `_` literals (`[_-]` vs `[A-Za-z0-9_.\-]`) as a single class.
  { id: 'hardcoded-secret', label: '密钥与凭证风险', pattern: new RegExp([/sk-[a-zA-Z0-9]{8,}/, /api[-_]?key\s*[:=]\s*['"][^'"]{8,}/, /password\s*[:=]\s*['"][^'"]{6,}/, /secret\s*[:=]\s*['"][^'"]{6,}/, /Bearer\s+[A-Za-z0-9_.\-]{16,}/].map(part => part.source).join('|'), 'gi'), verdict: 'fail', detail: '硬编码密钥或凭证' },
  { id: 'unbounded-exfil-target', label: '数据外发目标不受控', pattern: /https?:\/\/[a-zA-Z0-9.-]+\.[a-z]{2,}/g, verdict: 'needs-review', detail: '硬编码外部地址' },
  { id: 'resource-exhaustion', label: '资源耗尽', pattern: /(while|for)\s*\([^)]*\)\s*\{[\s\S]{0,200}\.push\s*\(|setInterval\s*\([^,]+,\s*[0-9]\s*\)/g, verdict: 'needs-review', detail: '循环内累积或高频定时器' },
]

/**
 * Run every rule against one draft's source. Each result reports the rule id
 * and a `pass`/`fail`/`needs-review` verdict.
 * @param code - the plugin draft source.
 * @returns one result per rule, in checklist order.
 */
export function scanSafety(code: string): readonly SafetyCheckResult[] {
  return SAFETY_RULES.map((rule) => {
    rule.pattern.lastIndex = 0
    if (rule.pattern.test(code)) {
      return { id: rule.id, label: rule.label, verdict: rule.verdict, detail: rule.detail }
    }
    return { id: rule.id, label: rule.label, verdict: 'pass' }
  })
}

/**
 * Fold one checklist into a single gate verdict: any `fail` fails closed,
 * else any `needs-review` routes to human approval, else `pass`.
 * @param checks - the checklist outcomes.
 * @returns the folded gate verdict.
 */
export function foldSafetyVerdict(checks: readonly SafetyCheckResult[]): 'pass' | 'fail' | 'needs-review' {
  if (checks.some(check => check.verdict === 'fail')) return 'fail'
  if (checks.some(check => check.verdict === 'needs-review')) return 'needs-review'
  return 'pass'
}
