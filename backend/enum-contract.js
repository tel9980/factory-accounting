// 第 73 轮 P1-2：枚举字段的「白名单单一真源」。
//
// 起因：全仓有 22 处「不是 A 就当 B」的写法 —— `b.type === 'ap' ? 'ap' : 'ar'`、
// `RW_KIND[body.kind] ? body.kind : 'rework'`、`b.kind === 'principal' ? 'principal' : 'interest'`。
// 拼错一个字（'apx'、'rwork'、'principle'）不会报错，直接按默认值记进账 ——
// 应付记成应收、付息记成还本、返工记成别的类型，而且接口回 ok，事后查不出来。
//
// 这里的规矩：**调用方不传 = 用默认值（合法）；传了但不认识 = 400，绝不静默归一。**
// 白名单只在这里维护一份，路由和静态门禁都从这读，改一处全仓跟着变。

export const ENUMS = {
  // 收 / 付、进 / 出 这类二元方向
  flow: ['in', 'out'],
  // 应收 / 应付
  party_kind: ['ar', 'ap'],
  // 发票 / 分类的进项销项
  inv_type: ['in', 'out'],
  // 借款种类
  debt_kind: ['bank', 'person', 'other'],
  // 还款方式
  pay_kind: ['interest', 'equal', 'end'],
  // 还的是本金还是利息
  repay_kind: ['principal', 'interest'],
  // 借款状态
  debt_status: ['open', 'closed'],
  // 返工类型
  rw_kind: ['rework', 'scrap', 'complaint'],
  // 返工责任方
  rw_fault: ['self', 'material', 'customer', 'design', 'other'],
  // 缴税税种
  tax_kind: ['vat', 'cit', 'stamp', 'surtax', 'personal', 'other'],
  // 导入行的类型（/import-rows）。'parties' 是「只导单位名、不记账」那一档，
  // 小程序导入页的 types 数组里就有它，漏了它这条通道会直接 400。
  import_type: ['ar', 'ar_init', 'ar_recon', 'ap', 'ap_init', 'ap_recon', 'prepaid', 'expense', 'reimb', 'loan', 'other_in', 'other_out', 'parties'],
  // 对账差异的处理方式（/recon-fix）：补一张单 / 冲减 / 只标记处理完
  rw_fix_mode: ['add', 'cut', 'ignore'],
  // 账期建议一键应用的范围（/term-advice/apply）：只收紧 / 全部偏离的
  term_mode: ['tighten', 'all'],
  // 客户对账单回执的态度（/statement-ack、/track-ack）：确认 / 有话说 / 有异议
  ack_kind: ['ok', 'note', 'doubt'],
  // 银行流水认领到哪类账（/bank-flows/:id/match）
  bank_target: ['order', 'payable', 'expense']
}

// 统一的 400 响应。和现有 /accounts、/advances、/material-moves 的写法保持一致：
// code='bad_enum' + accepts 数组，前端能照着 accepts 给下拉，不用猜。
export const badEnumRes = (c, label, accepts, got) =>
  c.json({
    error: `${label}只认：${accepts.join(' / ')}（收到的是 ${got === undefined || got === null || got === '' ? '空' : JSON.stringify(got)}）`,
    code: 'bad_enum',
    accepts
  }, 400)

// 取一个「可选枚举」字段：
//  - 不传 / null / 空串          → 返回 def（默认值，合法）
//  - 传了且在白名单里            → 返回规范化后的值（trim）
//  - 传了但不在白名单里          → 返回 { bad: true, got }
// 用法：
//   const k = pickEnum(body.kind, ENUMS.rw_kind, 'rework')
//   if (k && k.bad) return badEnumRes(c, '返工类型', ENUMS.rw_kind, k.got)
//   const kind = k
export const pickEnum = (v, accepts, def) => {
  if (v === undefined || v === null) return def
  const s = String(v).trim()
  if (s === '') return def
  if (accepts.includes(s)) return s
  return { bad: true, got: v }
}
