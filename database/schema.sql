-- =============================================================================
-- 單一飯店訂房與入住管理系統 (MVP) - MySQL 資料庫結構與種子資料
-- 適用版本：MySQL 8.0+
-- 核心設計：
--   1. 房型每日庫存控管（訂房鎖定 room_type_daily_inventory，入住時才分配具體房號）
--   2. 訂單明細價格快照（order_items 儲存當下房型名稱、方案名稱與每晚單價快照）
--   3. 嚴格訂單狀態機（BEFORE UPDATE Trigger + order_status_logs 稽核軌跡）
-- =============================================================================

CREATE DATABASE IF NOT EXISTS hotel_booking_mvp
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_unicode_ci;

USE hotel_booking_mvp;
SET NAMES utf8mb4;

-- 清除既有資料表（依外鍵相依順序反向刪除）
DROP TABLE IF EXISTS housekeeping_logs;
DROP TABLE IF EXISTS check_in_records;
DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS order_status_logs;
DROP TABLE IF EXISTS order_items;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS room_type_daily_inventory;
DROP TABLE IF EXISTS rate_plans;
DROP TABLE IF EXISTS rooms;
DROP TABLE IF EXISTS room_types;
DROP TABLE IF EXISTS guests;

-- -----------------------------------------------------------------------------
-- 1. 旅客 (guests)
-- -----------------------------------------------------------------------------
CREATE TABLE guests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  full_name VARCHAR(100) NOT NULL COMMENT '旅客姓名',
  phone VARCHAR(30) NOT NULL COMMENT '聯絡電話',
  email VARCHAR(150) NOT NULL COMMENT '電子郵件',
  national_id VARCHAR(30) NULL COMMENT '身分證字號或護照號碼',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_guests_phone (phone),
  INDEX idx_guests_email (email)
) ENGINE=InnoDB COMMENT='旅客基本資料';

-- -----------------------------------------------------------------------------
-- 2. 房型 (room_types)
-- -----------------------------------------------------------------------------
CREATE TABLE room_types (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(30) NOT NULL COMMENT '房型代碼',
  name VARCHAR(100) NOT NULL COMMENT '房型名稱',
  max_occupancy TINYINT UNSIGNED NOT NULL COMMENT '最大可住人數',
  base_price DECIMAL(10, 2) NOT NULL COMMENT '基準牌價（僅作預設參考，實際售價以方案與明細快照為準）',
  description TEXT NULL COMMENT '房型描述',
  is_active TINYINT(1) NOT NULL DEFAULT 1 COMMENT '是否啟用',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_room_types_code (code),
  CONSTRAINT chk_room_types_occupancy CHECK (max_occupancy >= 1),
  CONSTRAINT chk_room_types_base_price CHECK (base_price >= 0)
) ENGINE=InnoDB COMMENT='房型主檔';

-- -----------------------------------------------------------------------------
-- 3. 實體房間 (rooms) — 入住時才分配具體房號
-- -----------------------------------------------------------------------------
CREATE TABLE rooms (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_number VARCHAR(20) NOT NULL COMMENT '房號',
  floor TINYINT UNSIGNED NOT NULL COMMENT '樓層',
  room_type_id BIGINT UNSIGNED NOT NULL COMMENT '所屬房型',
  housekeeping_status ENUM('CLEAN', 'DIRTY', 'MAINTENANCE') NOT NULL DEFAULT 'CLEAN' COMMENT '房務狀態：乾淨/待清潔/維修中',
  is_occupied TINYINT(1) NOT NULL DEFAULT 0 COMMENT '目前是否入住中',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_rooms_room_number (room_number),
  INDEX idx_rooms_type_status (room_type_id, housekeeping_status, is_occupied),
  CONSTRAINT fk_rooms_room_type FOREIGN KEY (room_type_id) REFERENCES room_types (id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB COMMENT='實體房間明細';

-- -----------------------------------------------------------------------------
-- 4. 房價方案 (rate_plans)
-- -----------------------------------------------------------------------------
CREATE TABLE rate_plans (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_type_id BIGINT UNSIGNED NOT NULL COMMENT '適用房型',
  name VARCHAR(100) NOT NULL COMMENT '方案名稱',
  price_per_night DECIMAL(10, 2) NOT NULL COMMENT '現行每晚價格',
  includes_breakfast TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否含早餐',
  is_active TINYINT(1) NOT NULL DEFAULT 1 COMMENT '是否啟用',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_rate_plans_room_type (room_type_id, is_active),
  CONSTRAINT chk_rate_plans_price CHECK (price_per_night >= 0),
  CONSTRAINT fk_rate_plans_room_type FOREIGN KEY (room_type_id) REFERENCES room_types (id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB COMMENT='房價方案';

-- -----------------------------------------------------------------------------
-- 5. 房型每日庫存 (room_type_daily_inventory) — 防止超賣之交易鎖定核心表
-- -----------------------------------------------------------------------------
CREATE TABLE room_type_daily_inventory (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_type_id BIGINT UNSIGNED NOT NULL COMMENT '房型編號',
  inventory_date DATE NOT NULL COMMENT '庫存日期（代表當晚住宿）',
  total_rooms INT NOT NULL COMMENT '該日總房數',
  booked_rooms INT NOT NULL DEFAULT 0 COMMENT '該日已訂房數',
  available_rooms INT GENERATED ALWAYS AS (total_rooms - booked_rooms) STORED COMMENT '可訂房數（計算欄位）',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_inventory_type_date (room_type_id, inventory_date),
  INDEX idx_inventory_date (inventory_date),
  CONSTRAINT chk_inventory_counts CHECK (total_rooms >= 0 AND booked_rooms >= 0 AND booked_rooms <= total_rooms),
  CONSTRAINT fk_inventory_room_type FOREIGN KEY (room_type_id) REFERENCES room_types (id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB COMMENT='房型每日庫存控管';

-- -----------------------------------------------------------------------------
-- 6. 訂單主檔 (orders)
-- -----------------------------------------------------------------------------
CREATE TABLE orders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_no VARCHAR(32) NOT NULL COMMENT '訂單編號',
  guest_id BIGINT UNSIGNED NOT NULL COMMENT '訂房旅客',
  check_in_date DATE NOT NULL COMMENT '預計入住日',
  check_out_date DATE NOT NULL COMMENT '預計退房日',
  nights SMALLINT UNSIGNED NOT NULL COMMENT '入住晚數',
  status ENUM('PENDING_PAYMENT', 'PAID', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED')
    NOT NULL DEFAULT 'PENDING_PAYMENT' COMMENT '訂單狀態',
  total_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00 COMMENT '訂單總金額',
  paid_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00 COMMENT '累計淨已付金額',
  notes VARCHAR(500) NULL COMMENT '訂單備註',
  cancelled_at DATETIME NULL COMMENT '取消時間',
  cancel_reason VARCHAR(255) NULL COMMENT '取消原因',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_orders_order_no (order_no),
  INDEX idx_orders_dates (check_in_date, check_out_date),
  INDEX idx_orders_status (status),
  INDEX idx_orders_guest (guest_id),
  CONSTRAINT chk_orders_dates CHECK (check_out_date > check_in_date),
  CONSTRAINT chk_orders_nights CHECK (nights >= 1),
  CONSTRAINT chk_orders_amounts CHECK (total_amount >= 0 AND paid_amount >= 0),
  CONSTRAINT fk_orders_guest FOREIGN KEY (guest_id) REFERENCES guests (id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB COMMENT='訂房訂單主檔';

-- -----------------------------------------------------------------------------
-- 7. 訂單明細 (order_items) — 價格快照，不受後續改價影響
-- -----------------------------------------------------------------------------
CREATE TABLE order_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id BIGINT UNSIGNED NOT NULL COMMENT '所屬訂單',
  room_type_id BIGINT UNSIGNED NOT NULL COMMENT '房型編號',
  rate_plan_id BIGINT UNSIGNED NOT NULL COMMENT '房價方案編號',
  room_type_name_snapshot VARCHAR(100) NOT NULL COMMENT '下訂時房型名稱快照',
  rate_plan_name_snapshot VARCHAR(100) NOT NULL COMMENT '下訂時方案名稱快照',
  includes_breakfast_snapshot TINYINT(1) NOT NULL DEFAULT 0 COMMENT '下訂時含早快照',
  unit_price_snapshot DECIMAL(10, 2) NOT NULL COMMENT '下訂時每晚單價快照',
  quantity SMALLINT UNSIGNED NOT NULL COMMENT '訂購間數',
  nights SMALLINT UNSIGNED NOT NULL COMMENT '住宿晚數',
  subtotal DECIMAL(12, 2) NOT NULL COMMENT '明細小計 (unit_price_snapshot * quantity * nights)',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_order_items_order (order_id),
  INDEX idx_order_items_room_type (room_type_id),
  CONSTRAINT chk_order_items_qty CHECK (quantity >= 1 AND nights >= 1),
  CONSTRAINT chk_order_items_price CHECK (unit_price_snapshot >= 0 AND subtotal >= 0),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders (id)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_order_items_room_type FOREIGN KEY (room_type_id) REFERENCES room_types (id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_order_items_rate_plan FOREIGN KEY (rate_plan_id) REFERENCES rate_plans (id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB COMMENT='訂單明細（含價格快照）';

-- -----------------------------------------------------------------------------
-- 8. 訂單狀態流轉紀錄 (order_status_logs)
-- -----------------------------------------------------------------------------
CREATE TABLE order_status_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id BIGINT UNSIGNED NOT NULL COMMENT '所屬訂單',
  from_status ENUM('PENDING_PAYMENT', 'PAID', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED') NULL COMMENT '原狀態（新建時為 NULL）',
  to_status ENUM('PENDING_PAYMENT', 'PAID', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED') NOT NULL COMMENT '目標狀態',
  reason VARCHAR(255) NULL COMMENT '流轉原因或備註',
  changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_status_logs_order (order_id, changed_at),
  CONSTRAINT fk_status_logs_order FOREIGN KEY (order_id) REFERENCES orders (id)
    ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='訂單狀態機流轉日誌';

-- -----------------------------------------------------------------------------
-- 9. 付款與退款紀錄 (payments)
-- -----------------------------------------------------------------------------
CREATE TABLE payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id BIGINT UNSIGNED NOT NULL COMMENT '所屬訂單',
  payment_type ENUM('DEPOSIT', 'BALANCE', 'FULL', 'REFUND') NOT NULL DEFAULT 'FULL' COMMENT '款項類型：訂金/尾款/全額/退款',
  payment_method ENUM('CASH', 'CREDIT_CARD', 'BANK_TRANSFER') NOT NULL COMMENT '付款方式：現金/信用卡/轉帳',
  amount DECIMAL(12, 2) NOT NULL COMMENT '金額（恆為正數，退款以 payment_type=REFUND 區分）',
  status ENUM('COMPLETED', 'FAILED', 'REFUNDED') NOT NULL DEFAULT 'COMPLETED' COMMENT '交易狀態',
  paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '交易時間',
  note VARCHAR(255) NULL COMMENT '付款備註',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_payments_order (order_id, paid_at),
  CONSTRAINT chk_payments_amount CHECK (amount > 0),
  CONSTRAINT fk_payments_order FOREIGN KEY (order_id) REFERENCES orders (id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB COMMENT='付款與退款紀錄';

-- -----------------------------------------------------------------------------
-- 10. 入住與退房紀錄 (check_in_records) — 入住時才分配具體實體房號
-- -----------------------------------------------------------------------------
CREATE TABLE check_in_records (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id BIGINT UNSIGNED NOT NULL COMMENT '所屬訂單',
  order_item_id BIGINT UNSIGNED NOT NULL COMMENT '對應訂單明細',
  room_id BIGINT UNSIGNED NOT NULL COMMENT '實際分配之實體房間',
  guest_name VARCHAR(100) NOT NULL COMMENT '實際入住人姓名',
  guest_national_id VARCHAR(30) NULL COMMENT '實際入住人證件號',
  checked_in_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '實際入住時間',
  checked_out_at DATETIME NULL COMMENT '實際退房時間',
  status ENUM('ACTIVE', 'CHECKED_OUT') NOT NULL DEFAULT 'ACTIVE' COMMENT '住宿紀錄狀態',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_checkin_order (order_id),
  INDEX idx_checkin_room (room_id, status),
  CONSTRAINT fk_checkin_order FOREIGN KEY (order_id) REFERENCES orders (id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_checkin_order_item FOREIGN KEY (order_item_id) REFERENCES order_items (id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_checkin_room FOREIGN KEY (room_id) REFERENCES rooms (id)
    ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB COMMENT='櫃檯入住與退房分配房號紀錄';

-- -----------------------------------------------------------------------------
-- 11. 房務狀態異動紀錄 (housekeeping_logs)
-- -----------------------------------------------------------------------------
CREATE TABLE housekeeping_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_id BIGINT UNSIGNED NOT NULL COMMENT '房間編號',
  previous_status ENUM('CLEAN', 'DIRTY', 'MAINTENANCE') NULL COMMENT '異動前狀態',
  new_status ENUM('CLEAN', 'DIRTY', 'MAINTENANCE') NOT NULL COMMENT '異動後狀態',
  note VARCHAR(255) NULL COMMENT '異動說明',
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_housekeeping_room (room_id, updated_at),
  CONSTRAINT fk_housekeeping_room FOREIGN KEY (room_id) REFERENCES rooms (id)
    ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='房務清潔與維修狀態紀錄';

-- =============================================================================
-- 資料庫層級訂單狀態機防呆 Trigger
-- 允許流轉路徑：
--   PENDING_PAYMENT -> PAID | CANCELLED
--   PAID            -> CONFIRMED | CANCELLED
--   CONFIRMED       -> CHECKED_IN | CANCELLED
--   CHECKED_IN      -> CHECKED_OUT
--   CHECKED_OUT / CANCELLED -> 不可再流轉
-- =============================================================================
DELIMITER $$

CREATE TRIGGER trg_orders_status_transition
BEFORE UPDATE ON orders
FOR EACH ROW
BEGIN
  IF NEW.status <> OLD.status THEN
    IF NOT (
      (OLD.status = 'PENDING_PAYMENT' AND NEW.status IN ('PAID', 'CANCELLED')) OR
      (OLD.status = 'PAID'            AND NEW.status IN ('CONFIRMED', 'CANCELLED')) OR
      (OLD.status = 'CONFIRMED'       AND NEW.status IN ('CHECKED_IN', 'CANCELLED')) OR
      (OLD.status = 'CHECKED_IN'      AND NEW.status = 'CHECKED_OUT')
    ) THEN
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Invalid order status transition';
    END IF;
  END IF;
END$$

DELIMITER ;

-- =============================================================================
-- 專題展示專用測試資料 (Demo Seed Data)
-- =============================================================================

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

-- 8. 依據有效訂單同步每日庫存之 booked_rooms（已取消訂單不佔用庫存）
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
