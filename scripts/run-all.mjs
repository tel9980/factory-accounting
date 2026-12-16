// 一把跑完全套回归（和 .github/workflows/deploy.yml 里的顺序一致）。
//
// 用法：
//   node scripts/run-all.mjs --base http://127.0.0.1:8791 --key 8888
//
// 离线五件套（不联网、不依赖后端）照跑；联网件套逐个打后端，失败不中断，
// 最后列一张「失败 N 项」的清单并 exit 1。这样本地/CI 都能一键复用同一个顺序。
//
// 这两份清单是「全套回归有哪些测试」的**单一事实源**：`scripts/check-manifest.mjs` 会拿它去
// 比对 `.github/workflows/deploy.yml` / `release.yml` 里写死的步骤，谁少跑一个就红。
// 所以：**新加一个测试脚本，先在这里登记，再在 deploy.yml（联网件）里加一步**，release.yml
// 只跑离线五件套，不用动。别在 workflow 里加、这里忘了登记——那样 check-manifest 会报「多了」。

import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export const OFFLINE = [
  'test-batch',
  'test-key-queue',
  'test-firstscreen',
  'test-list',
  'test-offline',
  // 这个不是「离线」——它自己起一个本机版服务（9 本账）验第 4 本账不写死三本；
  // 放这里只是因为它不依赖 --base 那个 wrangler 服务、自包含。
  'test-book4',
  // 定时任务（worker 的 scheduled()）离线回归：进程内 import backend/index.js，
  // 用 node:sqlite 造 D1 兼容环境，把 4 条 cron 各跑一遍。自包含、不联网、不依赖 --base。
  'test-cron',
  // 数据库往返波数（waves）回归：自己起本机版，量每个接口「排了几趟队列」。
  // 线上 D1 一趟 80~100ms、本机 sqlite 一趟 0.3ms —— 排队问题在本地完全看不出来，
  // 只能靠在响应头里把波数量出来（x-db-waves，只有本机版加）。第 64 轮把 70 趟压到 27 趟。
  'test-query-waves',
  // 备份口径自检：读 backend/index.js 里真实的 BACKUP_SKIP / BACKUP_SETTINGS_SKIP，
  // 确认口令类的东西不会混进备份包。只用内置模块，不联网、不依赖服务。
  'check-backup',
  // 演示账套（给新手照着做的那份）自检：docs/演示账套/*.json 与
  // docs/新手照着做-完整账套演练.md 里那张月度表、全年结论必须逐个对得上。
  // 纯读文件，不联网 —— 谁重新生成演示账套而忘了改文档，这里立刻红。
  'check-demo-pack',
  // 上限常量与截断回报自检：抓「又写回裸的 Math.min(200/300/5000)」和
  // 「slice(0, CAP.list) 截断了却不回 rows_total/truncated」——第 68 轮统一了 8 处上限，
  // 不守门的话下一次改动又会散开。纯读文件。
  'check-caps',
  // 三套金额解析器（后端 parseMoneyInput / 手机 numOf / 电脑 pcNum）必须给出同一张真值表。
  // 第 71 轮踩过：同一个「1.2万」，手机上被判「看不懂」、后端却认 —— 老板以为软件坏了。
  // 三份实现分处三个文件，谁改一份都容易忘另两份，所以拿同一张表对拍。纯读文件。
  'test-money-parse',
]

export const ONLINE = [
  'smoke',
  'test-modules',
  'smoke-write',
  'test-crossmonth',
  'test-apcat',
  'test-arcat',
  'test-import-xlsx',
  'test-import-all',
  'test-incomes',
  'test-basis',
  'test-onboarding',
  'test-safety',
  'test-demo',
  'test-archive',
  'test-book',
  'test-restore',
  'test-backup-enc',
  'test-super',
  'test-staff',
  'test-perm',
  'test-pack',
  'test-template-fill',
  'test-exports',
  'test-preview',
  'test-undo',
  'test-impact',
  'test-upload',
  'test-fixes1',
  'test-fixes2',
  'test-fixes3',
  'test-fixes4',
  'test-cash-bridge',
  'test-tax',
  'test-numbers',
  'test-bookiso',
  'test-concurrency',
  'test-write-coverage',
  'test-write-methods',
  'test-profit-consistency',
  'test-a123',
  'test-audit-matrix',
  'test-bulk',
  'test-capital',
  'test-boss',
  // 账套口径核验：同一个「净利」在 /kpi /trend /month-brief /cash-bridge /year-summary
  // /year-book /year-customers 七处必须是同一个数，外加桥接 18 行覆盖与打印页不缺格。
  // 第 21 轮拿模拟数据跑完整账套才发现的：这四个问题（报销不进成本、核销漏算、
  // 年度汇总用错常量、客户排行公式反了）都不报错，只是数字各说一套。
  'test-ledger',
  // 改单乐观锁：10 个 PATCH 里原来只有 3 个带 rev，其余 7 个两人同时改就互相覆盖、
  // 两边都提示「保存成功」。这条守「旧 rev 必须 409」「不传 rev 仍能改」两端。
  'test-rev',
  // 分位精度：金额列是 REAL，只要有一条「两个 SUM 相减」没 ROUND，分位就漂。
  // 这条真记 300 笔 0.07 + 10 笔 0.01，再扫 23 个报数接口有没有 3 位以上小数。
  'test-money-precision',
  // 入口幂等闸门：182 条原本没有 opClaim 的写路由，靠入口按 client_id 占坑防重发。
  // 重点守「失败那次必须放坑」—— 不放的话「填错→改对再点」会被判重复，这笔永远记不上。
  'test-idempotency',
  'test-oldbackup',
  // 网页端（打印页 / 客户对账页 / 电脑看账台）：纯 fetch 断言，不需要浏览器。
  // 第 19 轮加的 —— 这些页面以前没有任何自动化，「刚修好又被改坏」反复发生。
  'test-web-pages',
  // 写接口字段守卫：发一个「这条接口不认识的字段」，看它拦不拦（严格模式）、记不记（影子模式）。
  // 前面那条 check-fields.mjs 是静态扫调用点，这条是真发请求，两者互补。
  'test-fields'
  // 最后跑：它会往库里造一整年的数据（36 单 + 12 个月结账 + 次年开账），
  // 放在中间会把后面所有断言的环境搅乱。
  // 金额输入不许静默变 0：「3千」「1.2万」「8,000」要么按填的数记，要么 400 bad_amount。
  // 第 71 轮干净库跑闭环发现的真实问题（num('3千') → 0，接口回 ok、账上记 0 元）。
  // 它会真的建单建账户，所以放最后 —— 只在 test-yearflow 前面（yearflow 自己会清场重建年数据）。
  ,'test-money-input'
  // 输入健壮性：body=null 不能 500、account_id 不存在要 400（不留孤儿流水）、
  // 枚举/数值写错要 400 不许静默归一。第 72 轮「能不能稳定准确使用」验收实测出来的三类。
  // 它也会真的建单建账户，跟 test-money-input 一样放最后。
  ,'test-robust'
  ,'test-yearflow',
]

export const CASES = [...OFFLINE, ...ONLINE]

// 被 check-manifest.mjs import 时只取上面两份清单，别真跑；只有 `node scripts/run-all.mjs` 才跑。
// 第 17 轮 D4：`import.meta.main` 是 Node ≥24.2 才有的属性。
// 在 Node 22（backend/package.json 的 engines 下限）上它是 undefined → 下面的 main() 整段不执行，
// 退出码还是 0：迁移「跑完了」其实一条没跑、回归「全过」其实一个测试没跑。
// 用 argv[1] 与 import.meta.url 比较，Node 18+ 都可靠。
const IS_MAIN = !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (IS_MAIN) {
  const argv = process.argv.slice(2)
  const opt = (n, d) => {
    const i = argv.indexOf('--' + n)
    return i >= 0 && argv[i + 1] ? argv[i + 1] : d
  }
  const BASE = opt('base', 'http://127.0.0.1:8791').replace(/\/+$/, '')
  const KEY = opt('key', '8888')
  // --offline：只跑离线件套（不联网、不依赖 --base 那个服务）。
  // release.yml 的自检 job 用它 —— 那里没有 wrangler dev 起的服务。
  const onlyOffline = argv.includes('--offline')

  const failed = []
  let passN = 0
  const t0 = Date.now()

  for (const name of OFFLINE) {
    const r = spawnSync('node', [`scripts/${name}.mjs`], { stdio: 'inherit' })
    if (r.status === 0) passN++
    else failed.push(name + '（离线，退出码 ' + r.status + '）')
  }

  if (!onlyOffline) {
    for (const name of ONLINE) {
      const r = spawnSync('node', [`scripts/${name}.mjs`, '--base', BASE, '--key', KEY], { stdio: 'inherit' })
      if (r.status === 0) passN++
      else failed.push(name)
    }
  }

  const total = onlyOffline ? OFFLINE.length : OFFLINE.length + ONLINE.length
  const sec = Math.round((Date.now() - t0) / 1000)
  console.log('\n──────────────────────────────────────────────')
  console.log(`跑完 ${total} 件，通过 ${passN}，失败 ${failed.length}，用时 ${sec}s`)
  if (failed.length) {
    console.log('失败清单：')
    for (const f of failed) console.log('  ❌ ' + f)
    process.exit(1)
  } else {
    console.log('✅ 全套全绿')
  }
}
