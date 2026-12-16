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
