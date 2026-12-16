// 金额输入解析的唯一入口。
//
// 为什么单独一个文件：这个仓里以前有**三套**解析器同时活着 ——
//   num()          静默版，认不出就返回 0（backend/index.js:181，被调用 2800+ 次）
//   numStrict()    严格版，认不出返回 null（只用在 17 处）
//   parseOpenAmt() 带「万/千」单位的版本（只在开账向导用了 2 处）
// 每次新写一个「用户填金额」的接口，作者顺手就用了最眼熟的 num()，
// 于是「3千」「1.2万」被解析成 NaN → 0，账上记一笔 0 元，界面还显示成功。
// 第 70 轮的开账余额 defect 就是这么来的（B1）。
//
// 现在收敛成这一个函数：用户输入的一切金额都走它。返回 number 或 null，
// **绝不返回 0 来冒充「解析失败」** —— 0 是合法金额（比如减免到 0），
// 用它当错误哨兵就是一切静默 bug 的源头。
//
// 认得的写法（都是实盘老板真的会打的）：
//   3000 / 3000.5 / '3,000' / '3,000.50'    普通数字、千分位
//   '￥1200' / '1200元' / '1200 块' / '1200块钱'  带币种/单位后缀
//   '1.2万' / '1.2万元' / '3万5'             中文「万」（'3万5' = 35000）
//   '3千' / '2.5千'                          中文「千」
//   '-500'                                    负数（退款、冲红）
// 认不出的一律 null：'五万'（中文数字暂不支持）、'abc'、''、'1.2万3千'（混合写法）。

const MAX_ABS = 1e12 // 一万亿，超过基本是误输入（Excel 的 1E+13 之类）

// 去掉币种符号、结尾的「元/块钱/块」以及全部空白
const stripMoney = (raw) =>
  String(raw == null ? '' : raw)
    .trim()
    .replace(/[¥￥]/g, '')
    .replace(/(元|块钱|块)$/g, '')
    .trim()

// 四舍五入到分，且「远离零」舍入（-1.005 → -1.01，而不是 -1.00）。
// 和 index.js 里的 round2 保持同一套语义，避免「这一处算 -1.00、那一处 -1.01」。
export const round2Money = (x) => {
  const v = Number(x)
  if (!Number.isFinite(v)) return 0
  const neg = v < 0
  const cents = Math.round(Math.abs(v) * 100 + Number.EPSILON * Math.abs(v) * 100)
  const r = (neg ? -cents : cents) / 100
  return r === 0 ? 0 : r
}

// 核心：字符串/数字 → number | null
export function parseMoneyInput(raw) {
  const t = stripMoney(raw)
  if (!t) return null

  // 「1.2万」「3万5」= 35000、「3万55」= 35500。
  // 末尾跟着的位数按「千/百/十/个」左对齐补零（口头的「三万五」就是三万五**千**），
  // 不是直接相加 —— 直接相加会算成 30005，差了三万五千里。
  const wan = t.match(/^(-?\d+(?:\.\d+)?)\s*万\s*(\d{0,4})$/)
  if (wan) {
    const neg = wan[1].startsWith('-')
    const head = Math.abs(Number(wan[1])) * 10000
    const tail = wan[2] ? Number(wan[2]) * Math.pow(10, 4 - wan[2].length) : 0
    const v = (neg ? -1 : 1) * (head + tail)
    return Number.isFinite(v) && Math.abs(v) <= MAX_ABS ? round2Money(v) : null
  }
  // 「3千」「2.5千」
  const qian = t.match(/^(-?\d+(?:\.\d+)?)\s*千$/)
  if (qian) {
    const v = Number(qian[1]) * 1000
    return Number.isFinite(v) && Math.abs(v) <= MAX_ABS ? round2Money(v) : null
  }
  // 「8百」「1.5百」—— 第 71 轮补上。以前只认「万/千」，老板说「核销 8 百」直接 400，
  // 界面上看就是「金额填错了」，但他填的没错。
  const bai = t.match(/^(-?\d+(?:\.\d+)?)\s*百$/)
  if (bai) {
    const v = Number(bai[1]) * 100
    return Number.isFinite(v) && Math.abs(v) <= MAX_ABS ? round2Money(v) : null
  }
  // 口语的「3万5千」「3万5百」这种混写不认（只认单一单位），直接落到下面 null。
  // 千分位逗号：只有「逗号后面正好三位数字」才当分隔符，其余逗号（中文全角）直接删
  const s2 = t.replace(/(\d),(?=\d{3}(?!\d))/g, '$1').replace(/[,，\s]/g, '')
  if (!/^-?\d+(?:\.\d+)?$/.test(s2)) return null
  const v = Number(s2)
  return Number.isFinite(v) && Math.abs(v) <= MAX_ABS ? round2Money(v) : null
}

// 便捷别名：语义上就是「这是用户填的金额，解析一下」
export const moneyIn = parseMoneyInput
