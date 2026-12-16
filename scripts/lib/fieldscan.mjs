// 静态扫描「写接口认哪些字段」和「调用方发了哪些字段」，给 gen-field-contract / check-fields 共用。
//
// 为什么不用正则一路撸到底：后端取 body 有三种写法，漏一种就全是假阳性（第一版扫出 95 处可疑，
// 补齐后只剩 15 处，人工核完真问题 5 处）。三种写法都要认：
//   1) const { a, b } = body                       （先 const body = await c.req.json()）
//   2) const { a, b } = await c.req.json()          （单行直接解构，最常见）
//   3) const q = await c.req.json(); ... q.a ...    （起个别名再用）
// 还有一种：整段 body 传进 helper（arBatchConds(c, q, b)），字段在 helper 里取 —— 要跟着进 helper 看。

import fs from 'node:fs'

// 去掉 // 与 /* */ 注释，字符串 / 模板串 / 正则里的内容原样保留。
// 为什么非去不可：路由切片只以「下一条写路由」为边界，夹在中间的注释和 GET 处理函数都会被算进
// 上一条写路由里。于是注释里随手写的 `body.xxx` 就成了这条路由「认」的字段 ——
// POST /wx-test 本来一个字都不读，契约里却被塞进一个 "xxx"，gen --check 也是这么红的。
export function stripComments(src) {
  const n = src.length
  let out = ''
  let i = 0
  const prevMeaningful = () => {
    for (let k = out.length - 1; k >= 0; k--) {
      if (!/\s/.test(out[k])) return out[k]
    }
    return ''
  }
  while (i < n) {
    const ch = src[i]
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch
      out += ch; i++
      while (i < n) {
        const c2 = src[i]
        if (c2 === '\\') { out += c2; i++; if (i < n) { out += src[i]; i++ } continue }
        out += c2; i++
        if (c2 === q) break
        if (c2 === '\n' && q !== '`') break // 没闭合的引号，别把后面整段都当字符串
      }
      continue
    }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++
      continue
    }
    if (ch === '/' && src[i + 1] === '*') {
      i += 2
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') out += '\n'; i++ }
      i += 2
      continue
    }
    // 正则字面量：上一处有效字符是 ( , = : [ ! & | ? { } ; 或开头时，/ 开的是正则不是除号
    if (ch === '/' && /[([{,=:;!&|?{}]|^$/.test(prevMeaningful())) {
      out += ch; i++
      let inClass = false
      while (i < n) {
        const c2 = src[i]
        if (c2 === '\\') { out += c2; i++; if (i < n) { out += src[i]; i++ } continue }
        if (c2 === '[') inClass = true
        else if (c2 === ']') inClass = false
        out += c2; i++
        if (c2 === '/' && !inClass) break
        if (c2 === '\n') break // 没闭合，当普通字符算了
      }
      continue
    }
    out += ch; i++
  }
  return out
}

// 路由片段：从 app.post('/x' 切到下一条 app.xxx 之前。
// 只按顶层 app. 切会漏掉 app.route() 里挂的子路由，本仓没用 app.route，先不管。
export function scanRoutes(src) {
  const re = /app\.(post|patch|put)\(\s*'([^']+)'/g
  const marks = []
  let m
  while ((m = re.exec(src))) marks.push({ i: m.index, method: m[1].toUpperCase(), path: m[2] })
  return marks.map((x, k) => ({
    method: x.method,
    path: x.path,
    code: src.slice(x.i, k + 1 < marks.length ? marks[k + 1].i : src.length)
  }))
}

// 找出这段代码里「装 body 的变量」有哪些
function bodyVars(code) {
  const vars = new Set(['body'])
  let m
  const a = /const\s+([A-Za-z_$][\w$]*)\s*=\s*await\s+c\.req\.json\(\)/g
  while ((m = a.exec(code))) vars.add(m[1])
  // 第 73 轮补：第 72 轮把全仓 c.req.json() 统一换成了 readBody(c)（149 处），
  // 这个扫描器没跟上 —— 结果所有路由都被标成 *（整段收 body 不校验），
  // field-contract.js 跟代码对不上、gen --check 一直红。两种写法都要认。
  const b = /const\s+([A-Za-z_$][\w$]*)\s*=\s*await\s+readBody\(c\)/g
  while ((m = b.exec(code))) vars.add(m[1])
  return vars
}

// 单个函数体里「某个参数被当成 body 用」时，收集它取过哪些字段
function fieldsOfParam(fnCode, param) {
  const out = new Set()
  let m
  const d = new RegExp('const\\s*\\{([^}]+)\\}\\s*=\\s*' + esc(param) + '\\b', 'g')
  while ((m = d.exec(fnCode))) destructured(m[1], out)
  const b = new RegExp('\\b' + esc(param) + '\\.([A-Za-z_$][\\w$]*)', 'g')
  while ((m = b.exec(fnCode))) out.add(m[1])
  if (new RegExp('\\.\\.\\.' + esc(param) + '\\b').test(fnCode)) out.add('*')
  return out
}

const esc = (s) => s.replace(/\$/g, '\\$')

function destructured(list, out) {
  list.split(',').forEach((s) => {
    const k = s.split(':')[0].split('=')[0].trim()
    if (/^[A-Za-z_$][\w$]*$/.test(k)) out.add(k)
  })
}

// 本文件里定义的所有具名函数（粗略切分：从 function NAME( 到下一个顶格 } ）
export function namedFunctions(src) {
  const out = new Map()
  const re = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/gm
  const marks = []
  let m
  while ((m = re.exec(src))) marks.push({ i: m.index, name: m[1], params: m[2] })
  marks.forEach((x, k) => {
    out.set(x.name, {
      params: x.params.split(',').map((s) => s.trim()).filter(Boolean),
      code: src.slice(x.i, k + 1 < marks.length ? marks[k + 1].i : src.length)
    })
  })
  return out
}

// 一条路由认的字段
export function routeFields(route, fns) {
  const out = new Set()
  let m
  // 最常见的写法：const { a, b } = await c.req.json().catch(() => ({})) —— 没有中间变量
  const inline = /const\s*\{([^}]+)\}\s*=\s*await\s+c\.req\.json\(\)/g
  while ((m = inline.exec(route.code))) destructured(m[1], out)
  // 第 73 轮补：同上，内联解构也有 readBody 版 `const { x, y } = await readBody(c)`
  const inlineRb = /const\s*\{([^}]+)\}\s*=\s*await\s+readBody\(c\)/g
  while ((m = inlineRb.exec(route.code))) destructured(m[1], out)
  for (const v of bodyVars(route.code)) {
    const d = new RegExp('const\\s*\\{([^}]+)\\}\\s*=\\s*' + esc(v) + '\\b', 'g')
    while ((m = d.exec(route.code))) destructured(m[1], out)
    const b = new RegExp('\\b' + esc(v) + '\\.([A-Za-z_$][\\w$]*)', 'g')
    while ((m = b.exec(route.code))) out.add(m[1])
    // 注意别把 bind(...b) 当成「整段 body 摊开」—— b 在那里是个数组，不是 body。
    // 只认对象字面量里的 {...body}（前面紧跟 { 或 ,）。
    if (new RegExp('[\\{,][ \\t]*\\.\\.\\.' + esc(v) + '\\s*[,}]').test(route.code)) out.add('*')
    if (new RegExp('JSON\\.stringify\\(' + esc(v) + '\\)').test(route.code)) out.add('*')
    // 整段 body 直接当数据用（restore 里 `data = raw`、`data = body` 这种）——
    // 字段在 body 里面，静态看不出来，标 * 表示这条不校验。
    if (new RegExp('(?:[A-Za-z_$][\\w$]*)\\s*=\\s*' + esc(v) + '\\s*(?:$|[;\\n])', 'm').test(route.code)) out.add('*')
    // 整段 body 传进 helper：跟着进 helper 看它取了哪些字段（arBatchConds(c, q, b) 这种）
    for (const [name, fn] of fns) {
      const call = new RegExp('\\b' + esc(name) + '\\s*\\(([^)]*)\\)', 'g')
      let cm
      while ((cm = call.exec(route.code))) {
        const args = cm[1].split(',').map((s) => s.trim())
        const idx = args.indexOf(v)
        if (idx >= 0 && fn.params[idx]) {
          for (const f of fieldsOfParam(fn.code, fn.params[idx])) out.add(f)
        }
      }
    }
  }
  return out
}

// 调用点：post('/x', { a: 1, b }) / W.patch('/x', {...})
// 只认字面量对象。`post('/x', body)` 这种变量传参跳过（解不出来，宁可漏报不误报）。
export function scanCalls(files) {
  const calls = []
  for (const f of files) {
    let t
    try { t = fs.readFileSync(f, 'utf8') } catch { continue }
    const re = /(?:W\.)?(?:post|patch|put)\(\s*'([^']+)'\s*,\s*\{/g
    let m
    while ((m = re.exec(t))) {
      let i = re.lastIndex - 1
      let depth = 0
      let j = i
      for (; j < t.length; j++) {
        if (t[j] === '{') depth++
        else if (t[j] === '}') { depth--; if (!depth) break }
      }
      const obj = t.slice(i + 1, j)
      const parts = []
      let cur = ''
      let d2 = 0
      for (const ch of obj) {
        if ('{[('.includes(ch)) d2++
        else if ('}])'.includes(ch)) d2--
        if (ch === ',' && d2 === 0) { parts.push(cur); cur = '' } else cur += ch
      }
      if (cur.trim()) parts.push(cur)
      const keys = parts
        .map((s) => s.split(':')[0].trim())
        .filter((s) => /^[A-Za-z_$][\w$]*$/.test(s))
      if (keys.length) calls.push({ file: f, path: m[1], keys })
    }
  }
  return calls
}

// '/orders/:id/x' 与 '/orders/7/x' 归一成 '/orders/:x/x'，用来把调用点和路由对上
export const normPath = (p) => String(p).replace(/\/:[^/]+/g, '/:x').replace(/\?.*$/, '')

export function buildIndex(src) {
  // 先去注释再切路由：切片的边界只看写方法，注释和夹在中间的 GET 都会被算进上一条写路由，
  // 不去注释就会出现「注释里的 body.xxx 变成路由字段」这种假阳性。
  // 行号会变，但这里只用它做字段判断，不报行号。
  const clean = stripComments(src)
  const fns = namedFunctions(clean)
  const routes = scanRoutes(clean)
  const map = new Map()
  for (const r of routes) {
    // 契约的键用**源码里的真实路径**（/orders/:id），守卫在运行时拿 c.req.routePath 直接查，
    // 不用做任何归一化。归一化只在「把调用点和路由对上」时用（调用点写的是 /orders/7/status）。
    const k = r.method + ' ' + r.path
    if (!map.has(k)) map.set(k, { method: r.method, path: r.path, fields: new Set() })
    const t = map.get(k)
    for (const f of routeFields(r, fns)) t.fields.add(f)
  }
  return { routes, map }
}
