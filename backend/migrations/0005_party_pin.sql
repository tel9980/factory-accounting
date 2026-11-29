-- A3：客户置顶 / 拼音别名（2026-11 一人财务 70 客户那一轮）
-- 老库靠这三列支持「常用的钉最上面」和「打首字母找客户」。都是加列，不动已有数据。
ALTER TABLE party_profiles ADD COLUMN pin INTEGER DEFAULT 0;
ALTER TABLE party_profiles ADD COLUMN sort INTEGER DEFAULT 0;
ALTER TABLE party_profiles ADD COLUMN alias TEXT;
