// 静态扫描：有没有「用户填的金额被宽松 num() 解析」的写接口。
//
// 为什么单独一个模块：第 71 轮在干净库跑完整闭环时发现，用户填「3千」，
// num() 解析成 NaN → 0，接口回 ok、账上记 0 元、界面还显示成功。
// 这类错不报错、不崩，只是数字悄悄变 0 —— 最贵也最难查。
// 规则：凡是把 body/b/q 上的金额字段交给 num() 的写接口，一律算问题。
// 正确写法是 parseMoneyInput()（backend/money.js），认不出就 400 + code:'bad_amount'。
//
// 单独抽出来的第二个原因：check.mjs 要用它当门禁，test-money-input.mjs 要证明它
// 真能抓到问题（把一段故意写错的代码喂进来，看扫不扫得出来）。逻辑只能有一份。

// 用户填的、语义上是钱的那些字段名
export const MONEY_FIELDS = new Set([
  'amount', 'amt', 'price', 'cost', 'total', 'principal', 'paid',
  'opening', 'balance', 'limit_amount', 'expect_amount', 'cut_amount',
  'tax', 'tax_amt', 'tax_extra', 'receive', 'written_off', 'left_amt'
])

// 从源码里切出每个写路由（到下一个 app.xxx( 之前），返回 { method, path, code }
export function writeRoutes(src) {
  // 所有 app.xxx( 都是边界：只用「下一条写路由」当边界会切进读路由，
  // 把读路由里 `num(r.amount)` 这种汇总计算误当成用户输入（第 71 轮踩过）。
  const anyRoute = /app\.(get|post|patch|put|delete|all|use|route)\(\s*['"]/g
  const bounds = []
  let b
  while ((b = anyRoute.exec(src))) bounds.push(b.index)
  const nextBound = (i) => {
    for (const x of bounds) if (x > i) return x
    return src.length
  }
  const out = []
  const wr = /app\.(post|patch|put)\(\s*'([^']+)'/g
  let m
  while ((m = wr.exec(src))) {
    out.push({
      method: m[1].toUpperCase(),
      path: m[2],
      code: src.slice(m.index, nextBound(m.index))
    })
  }
  return out
}

// 一段代码里「装 body 的变量」有哪些（body 常量 + 各种别名）
function bodyVarsOf(code) {
  const vars = new Set(['body'])
  for (const x of code.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*await\s+c\.req\.json\(\)/g)) vars.add(x[1])
  return vars
}

// 返回违规列表：[{ method, path, fields: string[] }]
export function scanLenientMoney(src) {
  const bad = []
  for (const r of writeRoutes(src)) {
    const bvars = bodyVarsOf(r.code)
    const hits = new Set()
    for (const x of r.code.matchAll(/\bnum\(\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*[,)]/g)) {
      const [, v, f] = x
      if (!bvars.has(v) || !MONEY_FIELDS.has(f)) continue
      // 服务器自己回写的（b.cut_amount = 累计值）不是用户输入
      if (new RegExp('\\b' + v + '\\.' + f + '\\s*=(?!=)').test(r.code)) continue
      // 已经先走 parseMoneyInput 的，num() 只是复核，不算
      if (r.code.includes('parseMoneyInput(' + v + '.' + f)) continue
      hits.add(f)
    }
    if (hits.size) bad.push({ method: r.method, path: r.path, fields: [...hits] })
  }
  return bad
}

// ── 第 71 轮 P1-1：按「字段契约」查，而不是靠变量名猜 ──
// 上面 scanLenientMoney 只能抓 `num(body.amount)` 这种「变量名正好是 body」的写法；
// 一旦作者写成 `const { amount } = await c.req.json()` 再 `num(amount)`，就漏了。
// 契约层检查不看变量名，只看「这条路由收了个金额字段，代码里到底有没有走严格解析」。
// 判据：路由代码里出现 parseMoneyInput / parseOpenAmt 任何一个即算合格。
// 第 71 轮 P1-3 起 **不再把 numStrict 算合格**：它虽然不会静默变 0（认不出返 null），
// 但**不认「5万」「3千」这种写法** —— 而它自己配的错误提示恰恰写着「比如 5000 或 5万」，
// 老板照着提示填反而 400。金额入口只留 parseMoneyInput。（numStrict 现在只用于
// 税率、年限这类非金额数字。）
// 字段全是 '*' 的（导入 / 恢复 / 迁移这类整段 body 交给通用函数的）跳过，它们不逐字段解析。
export function scanContractMoney(src, routes) {
  const seg = new Map()
  for (const r of writeRoutes(src)) seg.set(r.method + ' ' + r.path, r.code)
  const bad = []
  for (const [key, v] of Object.entries(routes || {})) {
    const fields = v && v.fields ? v.fields : []
    if (!fields.length || fields.includes('*')) continue
    if (!fields.some((f) => MONEY_FIELDS.has(String(f).toLowerCase()))) continue
    const code = seg.get(key)
    if (code == null) { bad.push({ route: key, why: '字段契约里有这条路由，源码里没找到（契约过期？跑 gen-field-contract.mjs）' }); continue }
    if (/parseMoneyInput|parseOpenAmt/.test(code)) continue
    // 契约的字段清单是按「下一条写路由」切段生成的，会把紧跟其后的模块级 helper 代码算进来，
    // 于是 /import-all 这种路由身上挂着别人用过的 total/unpaid。这里再收一道：
    // 金额字段必须真的在**这段路由代码**里出现过，否则是契约污染，不算问题。
    const used = fields.filter((f) => MONEY_FIELDS.has(String(f).toLowerCase()) &&
      new RegExp('(\\.|[{,\\s])' + f + '\\b').test(code))
    if (!used.length) continue
    bad.push({ route: key, why: '收了金额字段 ' + used.join('/') + ' 但没用 parseMoneyInput，认不出会静默变 0 或被拒' })
  }
  return bad
}

// ── 第 71 轮 P1-5：小程序端的「静默给 0」入口 ──
// 后端和网页端都有门禁了，但小程序 frontend/pages/index/index.js 里还有一套：
// `this.amtOf(值, 0)` 认不出就返回默认值 0 —— 和 backend 的 num() 是同一个毛病，
// 只是换了个名字藏在 3 万行的 Page 对象里。它不在 backend/index.js 里，
// 所以上面两个扫描器一个都扫不到。
//
// 判据：amtOf 的入参变量名里带钱味儿（amount/amt/price/cost/principal/total/
// balance/receive/opening/limit/tax/fee/money），就算「用户填的金额被静默兜底」。
// 数量（qty）、天数（days / min_days）、月数这类不该命中 —— 它们认不出给 0 是对的。
// 正解是 amountOrToast(值, '标签', 默认)：认不出弹「XX格式不对」并中断提交。
const MINI_MONEYISH = /(amount|amt|price|cost|principal|total|balance|receive|opening|limit|tax|fee|money|salary|wage)/i

export function scanMiniprogramMoney(src) {
  const bad = []
  const re = /this\.amtOf\(\s*(this\.data\.([A-Za-z0-9_]+)|[A-Za-z_$][\w$]*(?:\.[A-Za-z0-9_]+)?)/g
  let m
  while ((m = re.exec(src))) {
    const name = m[2] || m[1]
    const leaf = String(name).split('.').pop()
    if (!MINI_MONEYISH.test(leaf)) continue
    // 取所在行做去重描述
    const line = src.slice(0, m.index).split('\n').length
    bad.push({ line, expr: m[1].replace(/\s+/g, '') })
  }
  // 同一变量在多个地方用，只报一次（按变量名去重），但给出第一个行号
  const seen = new Map()
  for (const b of bad) if (!seen.has(b.expr)) seen.set(b.expr, b)
  return [...seen.values()]
}
