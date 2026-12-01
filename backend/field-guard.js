// 写接口的字段守卫。
//
// 为什么要有它：每条写路由自己解构 body，解构里没写的字段被**静默丢掉** —— 不报错、不生效。
// 上一轮真踩了两次：新建单发 created_at（接口认 date）→ 36 张单全落到今天；
// 建账户发 balance（接口认 opening）→ 期初变 0，整本账的现金余额全错，账上还看不出错在哪。
//
// 三种模式，靠 c.env.STRICT_FIELDS 切：
//   不设 / '0'  —— 生产。只记不拦：把「谁在发不认识的字段」记进 field_drift 表，接口照常跑。
//                  （微信小程序老版本装在用户手机上，强更不了。生产一旦 400，
//                    用户看到的是「点了没反应」，而且不会告诉你 —— 所以生产永远不拦。）
//   '1'         —— 严格。CI 和本地测试用：不认识的字段直接 400，并说清这条接口认什么。
//   'shadow'    —— 强制记。本地想看线上那套统计时用（生产默认就是这个效果）。
//
// 成本控制：
//   - 只对契约里登记过的路由做检查，契约里标 * 的（整段收 body）直接放过
//   - content-length 超过 256KB 的（整库导入那种）不解析、不检查
//   - 同一个 isolate 里同一个「路径+字段组合」只写一次库（不然每次请求都写一行 D1，白烧钱）

const MAX_CHECK_BYTES = 256 * 1024
const seenOnce = new Set()

// 所有写接口通用的键：前端 post() 无条件带 client_id 做幂等，不算「不认识的字段」。
const UNIVERSAL = new Set(['client_id'])

export function installFieldGuard(app, contract) {
  const routes = (contract && contract.routes) || {}
  const known = new Map() // 'POST /orders' -> Set(fields) | null(*)
  for (const k of Object.keys(routes)) {
    const f = routes[k].fields || []
    if (!f.length || f[0] === '*') { known.set(k, null); continue }
    const s = new Set(f)
    if (routes[k].aliases) Object.keys(routes[k].aliases).forEach((a) => s.add(a))
    UNIVERSAL.forEach((x) => s.add(x))
    known.set(k, s)
  }

  const raw = { post: app.post.bind(app), patch: app.patch.bind(app), put: app.put.bind(app) }
  for (const method of ['post', 'patch', 'put']) {
    app[method] = (path, ...handlers) => {
      if (typeof path !== 'string') return raw[method](path, ...handlers)
      const key = method.toUpperCase() + ' ' + path
      if (!known.has(key)) return raw[method](path, ...handlers) // 契约里没有（GET 之类）就不管
      const fields = known.get(key)
      if (!fields) return raw[method](path, ...handlers) // 标了 * ：整段收 body
      const wrapped = handlers.map((h) =>
        typeof h === 'function' ? guardOne(h, key, fields) : h
      )
      return raw[method](path, ...wrapped)
    }
  }
  return app
}

function guardOne(handler, key, fields) {
  return async (c) => {
    const strict = String((c.env && c.env.STRICT_FIELDS) || '') === '1'
    const mode = String((c.env && c.env.STRICT_FIELDS) || '')
    // 大 body 不查：整库导入/恢复动辄几百 KB，多解析一遍不值当，而且那几条本来就是 * 或 data
    const len = Number(c.req.header('content-length') || 0)
    if (len > MAX_CHECK_BYTES) return handler(c)
    const ct = String(c.req.header('content-type') || '')
    if (ct && ct.indexOf('json') < 0) return handler(c)

    let body
    try { body = await c.req.json() } catch { return handler(c) } // 不是 JSON 就别拦，让路由自己报错
    if (!body || typeof body !== 'object' || Array.isArray(body)) return handler(c)

    const unknown = []
    for (const k of Object.keys(body)) if (!fields.has(k)) unknown.push(k)
    if (!unknown.length) return handler(c)

    if (strict) {
      // 严格模式：说清楚「你发的不认、我认的是哪些」，别只说「参数错误」
      return c.json({
        error: `这条接口不认 ${unknown.join('、')}。它认的是：${[...fields].filter((x) => x !== 'client_id').join('、')}`,
        code: 'unknown_field',
        unknown,
        accepts: [...fields].filter((x) => x !== 'client_id')
      }, 400)
    }

    // 宽松模式（生产）：记一笔，照常跑
    if (mode !== 'never') noteDrift(c, key, unknown)
    return handler(c)
  }
}

// 记「谁在发不认识的字段」。同一 isolate 同一组合只记一次 —— 一个页面刷 100 次不该写 100 行。
function noteDrift(c, key, unknown) {
  const sig = key + '|' + unknown.join(',')
  if (seenOnce.has(sig)) return
  seenOnce.add(sig)
  const db = c.env && c.env.DB
  if (!db) return
  const path = c.req.path
  // 不 await：这是旁路统计，不能因为它慢拖慢真实请求，也不能因为它失败把请求带挂
  const job = Promise.resolve()
    .then(() =>
      db.prepare(
        'INSERT INTO field_drift (route,fields,path,n,first_at,last_at) VALUES (?,?,?,1,?,?) ' +
        'ON CONFLICT(route,fields) DO UPDATE SET n = n + 1, last_at = excluded.last_at'
      ).bind(key, unknown.join(','), path, nowIso(), nowIso()).run()
    )
    .catch(() => {})
  // Worker 里响应一返回，没挂到 waitUntil 上的 Promise 可能被直接取消 —— 那样这一行就白记了。
  // 本地测试没有 executionCtx（取了会抛），所以套一层 try。
  try { c.executionCtx.waitUntil(job) } catch (e) { /* 本地 / 单元测试：就让它自己跑完 */ }
}

function nowIso() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19)
}
