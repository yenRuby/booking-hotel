-- =============================================================================
-- 單一飯店訂房與入住管理系統 (MVP) - 專題展示專用測試資料 (Seed Data)
-- 執行前會安全清空既有資料並重置 AUTO_INCREMENT ID
-- =============================================================================

USE hotel_booking_mvp;
SET NAMES utf8mb4;

SET FOREIGN_KEY_CHECKS = 0;
TRUNCATE TABLE housekeeping_logs;
TRUNCATE TABLE check_in_records;
TRUNCATE TABLE payments;
TRUNCATE TABLE order_status_logs;
TRUNCATE TABLE order_items;
TRUNCATE TABLE orders;
TRUNCATE TABLE room_type_daily_inventory;
TRUNCATE TABLE rate_plans;
TRUNCATE TABLE rooms;
TRUNCATE TABLE room_types;
TRUNCATE TABLE guests;
SET FOREIGN_KEY_CHECKS = 1;

-- 1. 房型 (4 種)
INSERT INTO room_types (id, code, name, max_occupancy, base_price, description) VALUES
  (1, 'SINGLE', '單人房',     1, 2200.00, '舒適單人床配置，適合商務或獨行旅客，含高速 WiFi 與乾濕分離衛浴'),
  (2, 'DOUBLE', '精緻雙人房', 2, 3200.00, '標準一大床或兩小床，採光良好，適合情侶或雙人出遊'),
  (3, 'QUAD',   '豪華四人房', 4, 4800.00, '寬敞兩大床空間，適合家庭旅遊或好友同行'),
  (4, 'SUITE',  '景觀套房',   2, 6500.00, '高樓層獨立客廳與景觀浴缸，提供尊榮休憩體驗');

-- 2. 實體房間 (共 10 間，涵蓋 2F~4F 與 CLEAN / DIRTY / MAINTENANCE 狀態)
INSERT INTO rooms (id, room_number, floor, room_type_id, housekeeping_status, is_occupied) VALUES
  (1,  '201', 2, 1, 'CLEAN',       0),
  (2,  '202', 2, 1, 'CLEAN',       1), -- ORD202612040002 入住中
  (3,  '203', 2, 2, 'CLEAN',       1), -- ORD202612040001 入住中
  (4,  '204', 2, 2, 'CLEAN',       0),
  (5,  '301', 3, 2, 'DIRTY',       0), -- 退房待清潔
  (6,  '302', 3, 2, 'MAINTENANCE', 0), -- 冷氣檢修中
  (7,  '303', 3, 3, 'DIRTY',       0), -- ORD202612040005 退房待清潔
  (8,  '304', 3, 3, 'CLEAN',       0),
  (9,  '401', 4, 4, 'CLEAN',       0),
  (10, '402', 4, 4, 'CLEAN',       0);

-- 3. 房價方案 (涵蓋平日／假日與含早／純住)
INSERT INTO rate_plans (id, room_type_id, name, price_per_night, includes_breakfast) VALUES
  (1,  1, '平日標準純住',   2200.00, 0),
  (2,  1, '平日活力含早',   2500.00, 1),
  (3,  1, '假日標準含早',   2800.00, 1),
  (4,  2, '平日超值純住',   3200.00, 0),
  (5,  2, '平日精緻含早',   3600.00, 1),
  (6,  2, '假日雙人含早',   4200.00, 1),
  (7,  3, '平日家庭純住',   4800.00, 0),
  (8,  3, '平日溫馨含早',   5400.00, 1),
  (9,  3, '假日家庭含早',   6200.00, 1),
  (10, 4, '平日尊榮純住',   6500.00, 0),
  (11, 4, '假日景觀含雙早', 7800.00, 1);

-- 4. 房型每日庫存（建立 2026-12-01 ~ 2026-12-31 完整庫存，涵蓋近期與未來 14 天以上）
INSERT INTO room_type_daily_inventory (room_type_id, inventory_date, total_rooms, booked_rooms)
WITH RECURSIVE date_series AS (
  SELECT DATE('2026-12-01') AS dt
  UNION ALL
  SELECT DATE_ADD(dt, INTERVAL 1 DAY)
  FROM date_series
  WHERE dt < '2026-12-31'
),
room_counts AS (
  SELECT room_type_id, COUNT(*) AS total_rooms
  FROM rooms
  GROUP BY room_type_id
)
SELECT rc.room_type_id, ds.dt, rc.total_rooms, 0
FROM room_counts rc
CROSS JOIN date_series ds;

-- 5. 旅客資料
INSERT INTO guests (id, full_name, phone, email, national_id) VALUES
  (1, '王小明', '0912-345-678', 'ming.wang@example.com',    'A123456789'),
  (2, '陳怡君', '0923-456-789', 'yijun.chen@example.com',   'B223456789'),
  (3, '林志豪', '0934-567-890', 'zhihao.lin@example.com',   'C123456789'),
  (4, '張雅婷', '0945-678-901', 'yating.chang@example.com', 'D223456789'),
  (5, '黃美玲', '0955-111-222', 'meiling.huang@example.com','E223456789'),
  (6, '吳宗憲', '0966-333-444', 'jacky.wu@example.com',     'F123456789');

-- 6. 專題展示範例訂單（7 筆，涵蓋全部 6 種訂單狀態與近期／未來日期）
INSERT INTO orders (id, order_no, guest_id, check_in_date, check_out_date, nights, status, total_amount, paid_amount, notes, cancelled_at, cancel_reason) VALUES
  (1, 'ORD202612040001', 1, '2026-12-03', '2026-12-05', 2, 'CHECKED_IN',      7200.00,  7200.00, '需要高樓層安靜房間（已入住 203）', NULL, NULL),
  (2, 'ORD202612040002', 5, '2026-12-04', '2026-12-06', 2, 'CHECKED_IN',      5000.00,  5000.00, '商務出差入住（已入住 202）', NULL, NULL),
  (3, 'ORD202612040003', 2, '2026-12-04', '2026-12-06', 2, 'CONFIRMED',      22000.00, 22000.00, '周年紀念雙房預訂，今日待入住', NULL, NULL),
  (4, 'ORD202612040004', 3, '2026-12-05', '2026-12-07', 2, 'PENDING_PAYMENT',12400.00,  4000.00, '已匯款訂金 4,000，尚欠尾款 8,400', NULL, NULL),
  (5, 'ORD202612040005', 4, '2026-12-01', '2026-12-03', 2, 'CHECKED_OUT',    10800.00, 10800.00, '親子出遊已退房（原 303 房）', NULL, NULL),
  (6, 'ORD202612040006', 6, '2026-12-07', '2026-12-09', 2, 'PAID',           13000.00, 13000.00, '已刷卡付清全額，待櫃檯確認訂單', NULL, NULL),
  (7, 'ORD202612040007', 1, '2026-12-10', '2026-12-12', 2, 'CANCELLED',       4400.00,     0.00, NULL, '2026-12-03 18:30:00', '旅客行程變更');

-- 7. 訂單明細（價格快照）
INSERT INTO order_items (id, order_id, room_type_id, rate_plan_id, room_type_name_snapshot, rate_plan_name_snapshot, includes_breakfast_snapshot, unit_price_snapshot, quantity, nights, subtotal) VALUES
  (1, 1, 2,  5, '精緻雙人房', '平日精緻含早',   1, 3600.00, 1, 2,  7200.00),
  (2, 2, 1,  2, '單人房',     '平日活力含早',   1, 2500.00, 1, 2,  5000.00),
  (3, 3, 2,  4, '精緻雙人房', '平日超值純住',   0, 3200.00, 1, 2,  6400.00),
  (4, 3, 4, 11, '景觀套房',   '假日景觀含雙早', 1, 7800.00, 1, 2, 15600.00),
  (5, 4, 3,  9, '豪華四人房', '假日家庭含早',   1, 6200.00, 1, 2, 12400.00),
  (6, 5, 3,  8, '豪華四人房', '平日溫馨含早',   1, 5400.00, 1, 2, 10800.00),
  (7, 6, 4, 10, '景觀套房',   '平日尊榮純住',   0, 6500.00, 1, 2, 13000.00),
  (8, 7, 1,  1, '單人房',     '平日標準純住',   0, 2200.00, 1, 2,  4400.00);

-- 8. 同步每日庫存 booked_rooms（已取消訂單不佔用庫存）
UPDATE room_type_daily_inventory inv
JOIN (
  SELECT
    oi.room_type_id,
    d.inventory_date,
    SUM(oi.quantity) AS booked_qty
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
  JOIN room_type_daily_inventory d
    ON d.room_type_id = oi.room_type_id
   AND d.inventory_date >= o.check_in_date
   AND d.inventory_date < o.check_out_date
  WHERE o.status <> 'CANCELLED'
  GROUP BY oi.room_type_id, d.inventory_date
) agg
  ON inv.room_type_id = agg.room_type_id
 AND inv.inventory_date = agg.inventory_date
SET inv.booked_rooms = agg.booked_qty;

-- 9. 訂單狀態流轉日誌
INSERT INTO order_status_logs (order_id, from_status, to_status, reason, changed_at) VALUES
  (1, NULL,              'PENDING_PAYMENT', '建立訂單',       '2026-12-01 14:00:00'),
  (1, 'PENDING_PAYMENT', 'PAID',            '信用卡付清',     '2026-12-01 14:05:00'),
  (1, 'PAID',            'CONFIRMED',       '櫃檯確認訂單',   '2026-12-01 14:10:00'),
  (1, 'CONFIRMED',       'CHECKED_IN',      '辦理入住 203',   '2026-12-03 15:20:00'),

  (2, NULL,              'PENDING_PAYMENT', '建立訂單',       '2026-12-02 10:00:00'),
  (2, 'PENDING_PAYMENT', 'PAID',            '線上刷卡付清',   '2026-12-02 10:06:00'),
  (2, 'PAID',            'CONFIRMED',       '櫃檯確認訂單',   '2026-12-02 10:15:00'),
  (2, 'CONFIRMED',       'CHECKED_IN',      '辦理入住 202',   '2026-12-04 14:10:00'),

  (3, NULL,              'PENDING_PAYMENT', '建立訂單',       '2026-12-02 09:30:00'),
  (3, 'PENDING_PAYMENT', 'PAID',            '尾款付清',       '2026-12-03 18:00:00'),
  (3, 'PAID',            'CONFIRMED',       '櫃檯確認訂單',   '2026-12-03 18:05:00'),

  (4, NULL,              'PENDING_PAYMENT', '建立訂單',       '2026-12-03 11:00:00'),

  (5, NULL,              'PENDING_PAYMENT', '建立訂單',       '2026-11-29 11:00:00'),
  (5, 'PENDING_PAYMENT', 'PAID',            '現場現金付清',   '2026-12-01 15:00:00'),
  (5, 'PAID',            'CONFIRMED',       '現場確認',       '2026-12-01 15:01:00'),
  (5, 'CONFIRMED',       'CHECKED_IN',      '辦理入住 303',   '2026-12-01 15:05:00'),
  (5, 'CHECKED_IN',      'CHECKED_OUT',     '辦理退房',       '2026-12-03 10:30:00'),

  (6, NULL,              'PENDING_PAYMENT', '建立訂單',       '2026-12-03 16:00:00'),
  (6, 'PENDING_PAYMENT', 'PAID',            '信用卡付清全額', '2026-12-03 16:05:00'),

  (7, NULL,              'PENDING_PAYMENT', '建立訂單',       '2026-12-02 20:00:00'),
  (7, 'PENDING_PAYMENT', 'CANCELLED',       '旅客行程變更',   '2026-12-03 18:30:00');

-- 10. 付款紀錄
INSERT INTO payments (order_id, payment_type, payment_method, amount, status, paid_at, note) VALUES
  (1, 'FULL',    'CREDIT_CARD',   7200.00,  'COMPLETED', '2026-12-01 14:05:00', '線上刷卡全額'),
  (2, 'FULL',    'CREDIT_CARD',   5000.00,  'COMPLETED', '2026-12-02 10:06:00', '商務卡全額付款'),
  (3, 'DEPOSIT', 'BANK_TRANSFER', 6000.00,  'COMPLETED', '2026-12-02 10:00:00', '匯款訂金'),
  (3, 'BALANCE', 'CREDIT_CARD',  16000.00,  'COMPLETED', '2026-12-03 18:00:00', '刷卡補齊尾款'),
  (4, 'DEPOSIT', 'BANK_TRANSFER', 4000.00,  'COMPLETED', '2026-12-03 11:30:00', '轉帳預付訂金'),
  (5, 'FULL',    'CASH',         10800.00,  'COMPLETED', '2026-12-01 15:00:00', '櫃檯現金收訖'),
  (6, 'FULL',    'CREDIT_CARD',  13000.00,  'COMPLETED', '2026-12-03 16:05:00', '線上刷卡全額');

-- 11. 入住分配房號紀錄
INSERT INTO check_in_records (order_id, order_item_id, room_id, guest_name, guest_national_id, checked_in_at, checked_out_at, status) VALUES
  (1, 1, 3, '王小明', 'A123456789', '2026-12-03 15:20:00', NULL,                  'ACTIVE'),
  (2, 2, 2, '黃美玲', 'E223456789', '2026-12-04 14:10:00', NULL,                  'ACTIVE'),
  (5, 6, 7, '張雅婷', 'D223456789', '2026-12-01 15:05:00', '2026-12-03 10:30:00', 'CHECKED_OUT');

-- 12. 房務狀態異動紀錄
INSERT INTO housekeeping_logs (room_id, previous_status, new_status, note, updated_at) VALUES
  (7, 'CLEAN', 'DIRTY',       'ORD202612040005 退房待清潔', '2026-12-03 10:30:00'),
  (5, 'CLEAN', 'DIRTY',       '前次退房待清潔',            '2026-12-04 09:30:00'),
  (6, 'CLEAN', 'MAINTENANCE', '冷氣壓縮機檢修中',          '2026-12-04 08:45:00');
