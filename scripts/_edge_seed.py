#!/usr/bin/env python3
# 第二轮压测：极端输入动物园（edge-case zoo）
#
# 第一轮用的是「像真的」账本，查出来的是口径问题。
# 这一轮反过来：专挑「用户手一抖 / 老系统导进来 / 有人恶意填」的值，
# 看系统会不会 500、会不会算错、会不会把内容原样吐回页面（XSS）。
#
# 用法：python3 scripts/_edge_seed.py /tmp/fa_edge/book1.db
import sqlite3, sys, os, datetime as dt

DB = sys.argv[1] if len(sys.argv) > 1 else '/tmp/fa_edge/book1.db'
SCHEMA = os.path.join(os.path.dirname(__file__), '..', 'backend', 'schema.sql')
os.makedirs(os.path.dirname(DB), exist_ok=True)
if os.path.exists(DB):
    os.remove(DB)

c = sqlite3.connect(DB)
c.execute('PRAGMA journal_mode=WAL')
with open(SCHEMA, encoding='utf-8') as f:
    c.executescript(f.read())

NASTY_NAMES = [
    "O'Brien五金",                 # 单引号：SQL 拼接没参数化就炸
    '张"记"模具',                   # 双引号：Excel/CSV/HTML 属性
    '李\\记精工',                   # 反斜杠
    '50%_off客户',                  # LIKE 通配符
    '😀表情客户',                   # emoji（4 字节 UTF-8）
    "' OR '1'='1",                 # 注入尝试
    '<script>alert(1)</script>',   # XSS：打印页/对账单页原样输出就会中
    '长' * 200,                    # 超长名字
    '   ',                         # 纯空格
    'null',                        # 字面量 null
    'undefined',
    'DROP TABLE orders;--',
    '　全角空格客户　',              # U+3000 包裹
    'a\u00a0b',                    # 不间断空格
]

rows = []
def add(customer, price, paid=0, wo=0, created='2026-03-15 10:00:00', due='2026-04-15', item='加工费', **kw):
    rows.append(dict(customer=customer, price=price, paid=paid, wo=wo,
                     created=created, due=due, item=item, **kw))

# 1) 怪名字 × 正常金额
for i, nm in enumerate(NASTY_NAMES):
    add(nm, 10000 + i * 137, paid=0)

# 2) 怪金额
add('正常客户A', 0)                       # 0 元单
add('正常客户A', 0.01)                     # 一分钱
add('正常客户B', -500, paid=0)             # 负数（退货/红冲）
add('正常客户B', 99999999.99)              # 一亿
add('正常客户C', 1e15)                     # 超过 JS 安全整数（2^53≈9e15）
add('正常客户C', 1234567890123456)         # 整数溢出试探
add('正常客户D', 10000, paid=12000)        # 多收（预付）
add('正常客户D', 10000, paid=9999.995)     # 差半分
add('正常客户E', 10000, wo=15000)          # 核销超过单额
add('正常客户E', 10000, paid=5000, wo=5000)  # 刚好结清（边界）

# 3) 怪日期
add('日期客户A', 1000, created='1970-01-01 00:00:00', due='')
add('日期客户A', 1000, created='2999-12-31 23:59:59', due='2999-12-31')
add('日期客户B', 1000, created='2026-02-30 10:00:00', due='2026-02-30')  # 不存在的日子
add('日期客户B', 1000, created='', due='')                                # 空日期
add('日期客户C', 1000, created='2026-02-29 10:00:00', due='2026-03-31')  # 2026 不是闰年
add('日期客户C', 1000, created='2026-12-31 23:59:59', due='2027-01-31')  # 跨年

# 4) 超长文本
add('长文本客户', 20000, item='材料' * 1500)   # 6000 字摘要

# 5) 同一天同客户同金额两张（判重逻辑）
add('重复客户', 8888, created='2026-05-06 09:00:00', due='2026-06-06')
add('重复客户', 8888, created='2026-05-06 15:00:00', due='2026-06-06')

for r in rows:
    c.execute('''INSERT INTO orders (customer, item_name, price, status, paid, due_date,
                 created_at, written_off, tax_kind, tax_rate, tax_amt, ar_cat)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?)''',
              (r['customer'], r['item'], r['price'], 2, r['paid'], r['due'],
               r['created'], r['wo'], '', 0, 0, '加工费'))

# 6) 应付 + 流水 + 设置
c.execute("INSERT INTO payables (supplier, amount, paid, due_date, created_at) VALUES (?,?,?,?,?)",
          ("供应商'甲", 50000, 0, '2026-04-01', '2026-03-01 10:00:00'))
c.execute("INSERT INTO payables (supplier, amount, paid, due_date, created_at) VALUES (?,?,?,?,?)",
          ("<b>供应商乙</b>", 30000, 30000, '2026-04-01', '2026-03-01 10:00:00'))
c.execute("INSERT INTO ledger (direction, ref_type, amount, remark, created_at) VALUES (?,?,?,?,?)",
          ('in', 'order', 10000, "收款'O'Brien", '2026-03-20 10:00:00'))
c.execute("INSERT INTO ledger (direction, ref_type, amount, remark, created_at) VALUES (?,?,?,?,?)",
          ('out', 'expense', 3000, '<script>x</script>', '2026-03-21 10:00:00'))
c.execute("INSERT INTO settings (key, value) VALUES ('demo_mode','0')")

c.commit()
n = c.execute('SELECT COUNT(*) FROM orders').fetchone()[0]
print(f'edge seed ok: {DB}  orders={n}')
