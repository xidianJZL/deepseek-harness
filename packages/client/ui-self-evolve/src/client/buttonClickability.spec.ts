import { describe, expect, it } from 'vitest'
import { getButtonClickability } from './buttonClickability'

// 覆盖本轮改动涉及的全部分支：pass / needs-review / fail / 无报告 / 无草稿
describe('getButtonClickability 挂载/完成按钮禁用矩阵', () => {
  const SESSION = 's1'
  const draft = { sessionId: SESSION }
  const withReport = result => ({ result })

  it('result=pass：挂载与完成均可点', () => {
    const r = getButtonClickability(null, withReport('pass'), draft, SESSION)
    expect(r.mount).toBe(true)
    expect(r.complete).toBe(true)
  })

  it('result=needs-review：挂载与完成均可点（本轮改动核心）', () => {
    const r = getButtonClickability(null, withReport('needs-review'), draft, SESSION)
    expect(r.mount).toBe(true)
    expect(r.complete).toBe(true)
  })

  it('result=fail：挂载与完成均禁用', () => {
    const r = getButtonClickability(null, withReport('fail'), draft, SESSION)
    expect(r.mount).toBe(false)
    expect(r.complete).toBe(false)
  })

  it('无报告：挂载与完成均禁用', () => {
    const r = getButtonClickability(null, null, draft, SESSION)
    expect(r.mount).toBe(false)
    expect(r.complete).toBe(false)
  })

  it('无草稿：完成禁用，挂载不受影响', () => {
    const r = getButtonClickability(null, withReport('pass'), null, SESSION)
    expect(r.mount).toBe(true)
    expect(r.complete).toBe(false)
  })
})
