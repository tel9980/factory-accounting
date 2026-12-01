#!/usr/bin/env python3
# 模拟数据生成器：造一个「一年、70 家客户、一人财务」的真实账本，用来压测和找问题。
#
# 刻意造出来的几类难缠情况（这些才是真实账本的样子）：
#   1) 帕累托：5 家大客户占七成金额，其余 65 家都是几千到几万的小单；
#   2) 中途新增 / 中途流失：有客户只做下半年，有客户做完 3 月就不做了；
#   3) 拖款：老客户拖 60-120 天，新客户按时；有 3 家拖过 200 天；
#   4) 坏账核销：2 家核销过一部分，金额要能从欠款里扣掉；
#   5) 抹零：几笔收整数，paid 比 price 多几毛（真实里常见）；
#   6) 预收/抵扣：cash=0 的流水，不该算进现金；
#   7) 空值：少数单没填 due_date（老系统导过来的），少数单 a 客户名带空格。
import sqlite3, random, sys, datetime as dt

DB = sys.argv[1] if len(sys.argv) > 1 else '/tmp/fa_mock/book1.db'
random.seed(20261201)

c = sqlite3.connect(DB)
c.execute('PRAGMA journal_mode=WAL')

# 期间：2025-12 ~ 2026-11
months = []
y, m = 2025, 12
for _ in range(12):
    months.append(f'{y:04d}-{m:02d}')
    m += 1
    if m > 12: m, y = 1, y + 1
END = '2026-11-30'

surn = '赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜'
given = ['记五金', '记塑胶', '记电子', '记机械', '记模具', '记包装', '记精工', '记实业', '记科技', '记制品']

big = ['恒达五金制品', '永盛塑胶电子', '中鑫机械制造', '华远模具科技', '立信精工实业']
small = []
for i in range(65):
    small.append(random.choice(surn) + random.choice(given) + ('' if random.random() > 0.3 else str(random.randint(2, 9)) + '厂'))
custs = big + small

# 每家客户的画像
prof = {}
for i, name in enumerate(custs):
    if i < 5:
        prof[name] = dict(size=random.randint(180000, 420000), n=3, pay=random.choice([0.85, 0.7, 0.55]), lag=random.randint(45, 110), start=0, stop=12)
    else:
        prof[name] = dict(size=random.randint(2000, 26000), n=random.choice([1, 1, 2]), pay=random.choice([0.95, 0.9, 0.75, 0.4]), lag=random.randint(15, 90), start=random.choice([0, 0, 0, 3, 6]), stop=random.choice([12, 12, 12, 9]))
# 两家有坏账核销（要能验证「核销的不算欠款」）
WO_CUSTS = (small[3], small[17])
# 三家拖过 200 天
for nm in ['恒达五金制品', small[0], small[1]]:
    if nm in prof: prof[nm]['lag'] = random.randint(200, 320); prof[nm]['pay'] = 0.25

def day(mo, d):
    yy, mm = int(mo[:4]), int(mo[5:])
    last = (dt.date(yy + (mm == 12), (mm % 12) + 1, 1) - dt.timedelta(days=1)).day
    return f'{mo}-{min(d, last):02d}'

orders = []
oid = 0
for mi, mo in enumerate(months):
    for name in custs:
        p = prof[name]
        if mi < p['start'] or mi >= p['stop']: continue
        for k in range(p['n']):
            oid += 1
            amt = round(p['size'] / p['n'] * random.uniform(0.7, 1.3), 2)
            created = day(mo, random.randint(1, 26)) + ' 10:%02d:00' % random.randint(0, 59)
            due = None if random.random() < 0.06 else day(mo, random.randint(10, 28))
            # 已收：真实账本里绝大多数单是收齐的，只有一部分挂着。
            # p['pay'] 在这里当「收齐概率」用（不是按比例收），否则会造出「971 笔未结清」这种假象。
            full = random.random() < p['pay']
            if mi == len(months) - 1 and random.random() < 0.45: full = False   # 当月的钱还没回来
            paid = round(amt, 2) if full else round(amt * random.uniform(0.0, 0.55), 2)
            if full and random.random() < 0.05: paid = round(amt + 0.3, 2)     # 抹零多收几毛
            wo = round(amt * random.uniform(0.05, 0.3), 2) if name in WO_CUSTS and random.random() < 0.3 else 0
            if paid + wo > amt: paid = round(amt - wo, 2)
            orders.append((name, random.choice(['月度对账', '五金件加工', '塑胶外壳', '模具维修', '包装代垫']), amt,
                           2 if full else random.choice([0, 1, 2]), paid, due, created, mo, wo, None))

c.executemany('INSERT INTO orders (customer,item_name,price,status,paid,due_date,created_at,month,written_off,deliver_date) VALUES (?,?,?,?,?,?,?,?,?,?)', orders)
# 第 52 轮：流水要带上 ref_id。以前这里是 None，于是「这笔钱收的是哪张单」全丢了 ——
# 年底应收只能按「开单总额 − 流水」算，算出 8.02 亿（实际 5.55 亿），年度结转期初跟着虚高。
# 真实记账（/orders/:id/receive）是写 ref_id 的，模拟数据也得像真账。
_oids = [r[0] for r in c.execute('SELECT id FROM orders ORDER BY id')]
if len(_oids) != len(orders):
    sys.exit('订单 id 数量对不上：%d vs %d' % (len(_oids), len(orders)))

# 供应商应付
sup = ['宏发钢材', '长江塑胶原料', '顺达标准件', '明辉表面处理', '通达物流', '粤海包装', '金鹰刀具', '中电元器件', '利民劳保', '安泰电镀']
rows = []
for mo in months:
    for s in random.sample(sup, k=6):
        amt = round(random.uniform(3000, 90000), 2)
        paid = round(amt * random.choice([0, 0.3, 0.6, 1.0, 1.0]), 2)
        rows.append((s, amt, paid, '材料', day(mo, random.randint(1, 25)) + ' 09:00:00', mo, day(mo, random.randint(20, 28))))
c.executemany('INSERT INTO payables (supplier,amount,paid,category,created_at,month,due_date) VALUES (?,?,?,?,?,?,?)', rows)
_pids = [r[0] for r in c.execute('SELECT id FROM payables ORDER BY id')]
if len(_pids) != len(rows):
    sys.exit('应付 id 数量对不上：%d vs %d' % (len(_pids), len(rows)))

# 现金流水：收客户 / 付供应商 / 日常支出
led = []
for (o, oid) in zip(orders, _oids):
    name, item, amt, st, paid, due, created, mo, wo, _x = o
    if paid > 0:
        led.append(('in', 'order', oid, paid, '货款', name, day(mo, random.randint(5, 28)) + ' 15:00:00', mo, 1))
for (r, pid) in zip(rows, _pids):
    s_, amt, paid, cat, created, mo, due = r
    if paid > 0:
        led.append(('out', 'payable', pid, paid, '材料', s_, day(mo, random.randint(5, 28)) + ' 16:00:00', mo, 1))
for mo in months:
    for cat, lo, hi in [('工资', 42000, 46000), ('电费', 3000, 9000), ('房租', 12000, 12000), ('运费', 1500, 6000), ('办公', 300, 2500)]:
        led.append(('out', 'expense', None, round(random.uniform(lo, hi), 2), cat, '', day(mo, random.randint(3, 27)) + ' 11:00:00', mo, 1))
# 预收抵扣：不动现金
# 预收抵扣：真账里走 /orders/:id/apply-advance，它同时做三件事 —— 改 orders.paid、
# 扣预收、记一条 cash=0 的流水。这里要跟它一致，否则「流水说收了」和「单据说没收」
# 又对不上（差多少取决于抵了多少）。
_adv_target = None
for (o, oid) in zip(orders, _oids):
    if o[0] == '恒达五金制品' and o[7] == '2026-06' and (o[2] - o[4] - o[8]) >= 20000:
        _adv_target = oid
        break
if _adv_target:
    c.execute('UPDATE orders SET paid = paid + 20000 WHERE id=?', (_adv_target,))
    led.append(('in', 'order', _adv_target, 20000, '预收抵扣', '恒达五金制品', '2026-06-10 10:00:00', '2026-06', 0))
c.executemany('INSERT INTO ledger (direction,ref_type,ref_id,amount,category,remark,created_at,month,cash) VALUES (?,?,?,?,?,?,?,?,?)', led)

c.commit()
n = lambda q: c.execute(q).fetchone()[0]
print('客户', n('SELECT COUNT(DISTINCT customer) FROM orders'), '家')
print('单据', n('SELECT COUNT(*) FROM orders'), '笔，合计', round(n('SELECT SUM(price) FROM orders')), '元')
print('未结清', n('SELECT COUNT(*) FROM orders WHERE COALESCE(paid,0)+COALESCE(written_off,0) < price'), '笔，欠', round(n('SELECT SUM(price-COALESCE(paid,0)-COALESCE(written_off,0)) FROM orders WHERE COALESCE(paid,0)+COALESCE(written_off,0) < price')), '元')
print('核销合计', round(n('SELECT SUM(written_off) FROM orders')), '元')
print('应付', n('SELECT COUNT(*) FROM payables'), '笔，欠', round(n('SELECT SUM(amount-paid) FROM payables')), '元')
print('流水', n('SELECT COUNT(*) FROM ledger'), '笔')
c.close()
