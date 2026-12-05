const crypto = require('crypto');
const { pool, withTransaction } = require('../config/db');
const { ORDER_STATUS, assertTransition } = require('../constants/orderStateMachine');
const { createAppError } = require('../utils/errors');
const { validateStayDateRange, roundCurrency } = require('../utils/dateUtils');

/**
 * 產生唯一訂單編號，格式如 ORD20261202A1B2C3。
 */
function generateOrderNo(checkInDate) {
  const datePart = checkInDate.replace(/-/g, '');
  const randomPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `ORD${datePart}${randomPart}`;
}

/**
 * 讀取完整訂單明細（含旅客、價格快照明細、狀態日誌、付款紀錄與入住分房紀錄）。
 */
async function getOrderDetails(connOrPool, orderId) {
  const [orders] = await connOrPool.query(
    `SELECT
       o.*,
       g.full_name AS guest_name,
       g.phone AS guest_phone,
       g.email AS guest_email,
       g.national_id AS guest_national_id
     FROM orders o
     JOIN guests g ON g.id = o.guest_id
     WHERE o.id = ?`,
    [Number(orderId)]
  );

  if (orders.length === 0) {
    throw createAppError(404, 'ORDER_NOT_FOUND', `找不到訂單 ID: ${orderId}`);
  }

  const order = orders[0];
  const [items] = await connOrPool.query(
    'SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC',
    [order.id]
  );
  const [statusLogs] = await connOrPool.query(
    'SELECT * FROM order_status_logs WHERE order_id = ? ORDER BY changed_at ASC, id ASC',
    [order.id]
  );
  const [payments] = await connOrPool.query(
    'SELECT * FROM payments WHERE order_id = ? ORDER BY paid_at ASC, id ASC',
    [order.id]
  );
  const [checkInRecords] = await connOrPool.query(
    `SELECT
       cir.*,
       r.room_number,
       r.floor,
       r.housekeeping_status
     FROM check_in_records cir
     JOIN rooms r ON r.id = cir.room_id
     WHERE cir.order_id = ?
     ORDER BY cir.id ASC`,
    [order.id]
  );

  return {
    id: order.id,
    order_no: order.order_no,
    guest_id: order.guest_id,
    guest: {
      id: order.guest_id,
      full_name: order.guest_name,
      phone: order.guest_phone,
      email: order.guest_email,
      national_id: order.guest_national_id,
    },
    check_in_date: order.check_in_date,
    check_out_date: order.check_out_date,
    nights: Number(order.nights),
    status: order.status,
    total_amount: Number(order.total_amount),
    paid_amount: Number(order.paid_amount),
    notes: order.notes,
    cancelled_at: order.cancelled_at,
    cancel_reason: order.cancel_reason,
    created_at: order.created_at,
    updated_at: order.updated_at,
    items: items.map((item) => ({
      ...item,
      includes_breakfast_snapshot: Boolean(item.includes_breakfast_snapshot),
      unit_price_snapshot: Number(item.unit_price_snapshot),
      quantity: Number(item.quantity),
      nights: Number(item.nights),
      subtotal: Number(item.subtotal),
    })),
    status_logs: statusLogs,
    payments: payments.map((p) => ({
      ...p,
      amount: Number(p.amount),
    })),
    check_in_records: checkInRecords,
  };
}

/**
 * 查詢訂單清單，支援狀態、訂單編號、手機號碼、關鍵字與入住日期篩選。
 */
async function listOrders({ status, orderNo, phone, keyword, checkInDate } = {}) {
  const conditions = [];
  const params = [];

  if (status) {
    if (!Object.values(ORDER_STATUS).includes(status)) {
      throw createAppError(400, 'INVALID_STATUS', `無效的訂單狀態：${status}`);
    }
    conditions.push('o.status = ?');
    params.push(status);
  }
  if (orderNo) {
    conditions.push('o.order_no = ?');
    params.push(String(orderNo).trim());
  }
  if (phone) {
    conditions.push('REPLACE(g.phone, "-", "") = REPLACE(?, "-", "")');
    params.push(String(phone).trim());
  }
  if (keyword) {
    const kw = String(keyword).trim();
    conditions.push('(o.order_no = ? OR REPLACE(g.phone, "-", "") = REPLACE(?, "-", ""))');
    params.push(kw, kw);
  }
  if (checkInDate) {
    conditions.push('o.check_in_date = ?');
    params.push(checkInDate);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT
       o.*,
       g.full_name AS guest_name,
       g.phone AS guest_phone,
       g.email AS guest_email
     FROM orders o
     JOIN guests g ON g.id = o.guest_id
     ${whereClause}
     ORDER BY o.created_at DESC, o.id DESC`,
    params
  );

  if (rows.length === 0) {
    return [];
  }

  const orderIds = rows.map((r) => r.id);
  const [itemRows] = await pool.query(
    `SELECT order_id, id, room_type_id, room_type_name_snapshot, rate_plan_name_snapshot,
            unit_price_snapshot, quantity, nights, subtotal
     FROM order_items
     WHERE order_id IN (?)
     ORDER BY id ASC`,
    [orderIds]
  );

  const [checkinRows] = await pool.query(
    `SELECT cir.order_id, r.id AS room_id, r.room_number, cir.status
     FROM check_in_records cir
     JOIN rooms r ON r.id = cir.room_id
     WHERE cir.order_id IN (?)
     ORDER BY cir.id ASC`,
    [orderIds]
  );

  const itemsByOrder = new Map();
  for (const item of itemRows) {
    if (!itemsByOrder.has(item.order_id)) {
      itemsByOrder.set(item.order_id, []);
    }
    itemsByOrder.get(item.order_id).push({
      ...item,
      unit_price_snapshot: Number(item.unit_price_snapshot),
      quantity: Number(item.quantity),
      nights: Number(item.nights),
      subtotal: Number(item.subtotal),
    });
  }

  const roomsByOrder = new Map();
  for (const cir of checkinRows) {
    if (!roomsByOrder.has(cir.order_id)) {
      roomsByOrder.set(cir.order_id, []);
    }
    roomsByOrder.get(cir.order_id).push({
      room_id: cir.room_id,
      room_number: cir.room_number,
      status: cir.status,
    });
  }

  return rows.map((row) => ({
    ...row,
    nights: Number(row.nights),
    total_amount: Number(row.total_amount),
    paid_amount: Number(row.paid_amount),
    items: itemsByOrder.get(row.id) || [],
    assigned_rooms: roomsByOrder.get(row.id) || [],
  }));
}

async function getOrderById(orderId) {
  return getOrderDetails(pool, orderId);
}

/**
 * 建立訂單（Transaction 內鎖定庫存並寫入價格快照，初始狀態為 PENDING_PAYMENT）。
 */
async function createOrder({ guest_id, guest, check_in_date, check_out_date, items, notes = null }) {
  const { nights } = validateStayDateRange(check_in_date, check_out_date);

  if (!Array.isArray(items) || items.length === 0) {
    throw createAppError(400, 'VALIDATION_ERROR', 'items 不可為空，至少須包含一筆訂房明細');
  }

  const normalizedItems = items.map((item, idx) => {
    const roomTypeId = Number(item.room_type_id);
    const ratePlanId = Number(item.rate_plan_id);
    const quantity = Number(item.quantity);
    if (!Number.isInteger(roomTypeId) || roomTypeId < 1) {
      throw createAppError(400, 'VALIDATION_ERROR', `items[${idx}].room_type_id 無效`);
    }
    if (!Number.isInteger(ratePlanId) || ratePlanId < 1) {
      throw createAppError(400, 'VALIDATION_ERROR', `items[${idx}].rate_plan_id 無效`);
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw createAppError(400, 'VALIDATION_ERROR', `items[${idx}].quantity 須為正整數`);
    }
    return { room_type_id: roomTypeId, rate_plan_id: ratePlanId, quantity };
  });

  return withTransaction(async (conn) => {
    // 1. 確認或建立旅客資料
    let resolvedGuestId;
    if (guest_id !== undefined && guest_id !== null) {
      const [guestRows] = await conn.query('SELECT id FROM guests WHERE id = ?', [Number(guest_id)]);
      if (guestRows.length === 0) {
        throw createAppError(404, 'GUEST_NOT_FOUND', `找不到旅客 ID: ${guest_id}`);
      }
      resolvedGuestId = guestRows[0].id;
    } else if (guest && typeof guest === 'object') {
      if (!guest.full_name || !guest.phone || !guest.email) {
        throw createAppError(
          400,
          'VALIDATION_ERROR',
          '建立新旅客時，guest.full_name、guest.phone、guest.email 為必填'
        );
      }
      const [guestInsert] = await conn.query(
        'INSERT INTO guests (full_name, phone, email, national_id) VALUES (?, ?, ?, ?)',
        [
          String(guest.full_name).trim(),
          String(guest.phone).trim(),
          String(guest.email).trim(),
          guest.national_id ? String(guest.national_id).trim() : null,
        ]
      );
      resolvedGuestId = guestInsert.insertId;
    } else {
      throw createAppError(400, 'GUEST_REQUIRED', '必須提供 guest_id 或 guest 資料');
    }

    // 2. 驗證房型與房價方案，並建立價格快照準備資料
    const roomTypeIds = [...new Set(normalizedItems.map((i) => i.room_type_id))];
    const ratePlanIds = [...new Set(normalizedItems.map((i) => i.rate_plan_id))];

    const [roomTypeRows] = await conn.query(
      'SELECT id, name, is_active FROM room_types WHERE id IN (?)',
      [roomTypeIds]
    );
    const [ratePlanRows] = await conn.query(
      'SELECT id, room_type_id, name, price_per_night, includes_breakfast, is_active FROM rate_plans WHERE id IN (?)',
      [ratePlanIds]
    );

    const roomTypeMap = new Map(roomTypeRows.map((r) => [r.id, r]));
    const ratePlanMap = new Map(ratePlanRows.map((p) => [p.id, p]));

    const qtyByRoomType = new Map();
    const snapshotItems = [];
    let totalAmount = 0;

    for (const item of normalizedItems) {
      const rt = roomTypeMap.get(item.room_type_id);
      if (!rt || !rt.is_active) {
        throw createAppError(400, 'INVALID_ROOM_TYPE', `房型 ID ${item.room_type_id} 不存在或未啟用`);
      }

      const rp = ratePlanMap.get(item.rate_plan_id);
      if (!rp || !rp.is_active) {
        throw createAppError(400, 'INVALID_RATE_PLAN', `房價方案 ID ${item.rate_plan_id} 不存在或未啟用`);
      }
      if (rp.room_type_id !== rt.id) {
        throw createAppError(
          400,
          'RATE_PLAN_MISMATCH',
          `房價方案 ID ${rp.id} 不適用於房型 ID ${rt.id}`
        );
      }

      qtyByRoomType.set(rt.id, (qtyByRoomType.get(rt.id) || 0) + item.quantity);

      const unitPriceSnapshot = roundCurrency(rp.price_per_night);
      const subtotal = roundCurrency(unitPriceSnapshot * item.quantity * nights);
      totalAmount = roundCurrency(totalAmount + subtotal);

      snapshotItems.push({
        room_type_id: rt.id,
        rate_plan_id: rp.id,
        room_type_name_snapshot: rt.name,
        rate_plan_name_snapshot: rp.name,
        includes_breakfast_snapshot: rp.includes_breakfast ? 1 : 0,
        unit_price_snapshot: unitPriceSnapshot,
        quantity: item.quantity,
        nights,
        subtotal,
      });
    }

    // 3. 依 room_type_id 升冪順序鎖定每日庫存列 (FOR UPDATE)，避免並發死鎖與超賣
    const sortedRoomTypeIds = [...qtyByRoomType.keys()].sort((a, b) => a - b);
    for (const rtId of sortedRoomTypeIds) {
      const requiredQty = qtyByRoomType.get(rtId);
      const [invRows] = await conn.query(
        `SELECT id, inventory_date, total_rooms, booked_rooms, available_rooms
         FROM room_type_daily_inventory
         WHERE room_type_id = ?
           AND inventory_date >= ?
           AND inventory_date < ?
         ORDER BY inventory_date ASC
         FOR UPDATE`,
        [rtId, check_in_date, check_out_date]
      );

      if (invRows.length !== nights) {
        throw createAppError(
          409,
          'INVENTORY_NOT_INITIALIZED',
          `房型 ID ${rtId} 在 ${check_in_date} 至 ${check_out_date} 期間缺少每日庫存設定`,
          { room_type_id: rtId, expected_nights: nights, found_days: invRows.length }
        );
      }

      const insufficientRow = invRows.find((row) => Number(row.available_rooms) < requiredQty);
      if (insufficientRow) {
        throw createAppError(
          409,
          'INSUFFICIENT_INVENTORY',
          `房型 ID ${rtId} 於 ${insufficientRow.inventory_date} 庫存不足（剩餘 ${insufficientRow.available_rooms} 間，需求 ${requiredQty} 間）`,
          {
            room_type_id: rtId,
            date: insufficientRow.inventory_date,
            available_rooms: Number(insufficientRow.available_rooms),
            requested_quantity: requiredQty,
          }
        );
      }

      await conn.query(
        `UPDATE room_type_daily_inventory
         SET booked_rooms = booked_rooms + ?
         WHERE room_type_id = ?
           AND inventory_date >= ?
           AND inventory_date < ?`,
        [requiredQty, rtId, check_in_date, check_out_date]
      );
    }

    // 4. 建立訂單主檔（初始狀態 PENDING_PAYMENT）
    const orderNo = generateOrderNo(check_in_date);
    const [orderInsert] = await conn.query(
      `INSERT INTO orders
         (order_no, guest_id, check_in_date, check_out_date, nights, status, total_amount, paid_amount, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0.00, ?)`,
      [
        orderNo,
        resolvedGuestId,
        check_in_date,
        check_out_date,
        nights,
        ORDER_STATUS.PENDING_PAYMENT,
        totalAmount,
        notes,
      ]
    );
    const orderId = orderInsert.insertId;

    // 5. 寫入訂單明細（含價格快照）
    for (const snap of snapshotItems) {
      await conn.query(
        `INSERT INTO order_items
           (order_id, room_type_id, rate_plan_id, room_type_name_snapshot, rate_plan_name_snapshot,
            includes_breakfast_snapshot, unit_price_snapshot, quantity, nights, subtotal)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          snap.room_type_id,
          snap.rate_plan_id,
          snap.room_type_name_snapshot,
          snap.rate_plan_name_snapshot,
          snap.includes_breakfast_snapshot,
          snap.unit_price_snapshot,
          snap.quantity,
          snap.nights,
          snap.subtotal,
        ]
      );
    }

    // 6. 寫入訂單狀態日誌
    await conn.query(
      `INSERT INTO order_status_logs (order_id, from_status, to_status, reason)
       VALUES (?, NULL, ?, ?)`,
      [orderId, ORDER_STATUS.PENDING_PAYMENT, '建立訂單']
    );

    return getOrderDetails(conn, orderId);
  });
}

/**
 * 取消訂單並同步釋放對應住宿日期的房型庫存。
 */
async function cancelOrder(orderId, { reason = '旅客或櫃檯取消訂單' } = {}) {
  return withTransaction(async (conn) => {
    const [orders] = await conn.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [Number(orderId)]);
    if (orders.length === 0) {
      throw createAppError(404, 'ORDER_NOT_FOUND', `找不到訂單 ID: ${orderId}`);
    }

    const order = orders[0];
    assertTransition(order.status, ORDER_STATUS.CANCELLED);

    const [items] = await conn.query('SELECT room_type_id, quantity FROM order_items WHERE order_id = ?', [
      order.id,
    ]);

    const qtyByRoomType = new Map();
    for (const item of items) {
      qtyByRoomType.set(
        item.room_type_id,
        (qtyByRoomType.get(item.room_type_id) || 0) + Number(item.quantity)
      );
    }

    const sortedRoomTypeIds = [...qtyByRoomType.keys()].sort((a, b) => a - b);
    for (const rtId of sortedRoomTypeIds) {
      const releaseQty = qtyByRoomType.get(rtId);
      const [invRows] = await conn.query(
        `SELECT id, booked_rooms
         FROM room_type_daily_inventory
         WHERE room_type_id = ?
           AND inventory_date >= ?
           AND inventory_date < ?
         ORDER BY inventory_date ASC
         FOR UPDATE`,
        [rtId, order.check_in_date, order.check_out_date]
      );

      for (const row of invRows) {
        if (Number(row.booked_rooms) < releaseQty) {
          throw createAppError(
            409,
            'INVENTORY_RELEASE_CONFLICT',
            `房型 ID ${rtId} 庫存已訂房數異常，無法釋放 ${releaseQty} 間`
          );
        }
      }

      await conn.query(
        `UPDATE room_type_daily_inventory
         SET booked_rooms = booked_rooms - ?
         WHERE room_type_id = ?
           AND inventory_date >= ?
           AND inventory_date < ?`,
        [releaseQty, rtId, order.check_in_date, order.check_out_date]
      );
    }

    await conn.query(
      `UPDATE orders
       SET status = ?, cancelled_at = NOW(), cancel_reason = ?
       WHERE id = ?`,
      [ORDER_STATUS.CANCELLED, reason, order.id]
    );

    await conn.query(
      `INSERT INTO order_status_logs (order_id, from_status, to_status, reason)
       VALUES (?, ?, ?, ?)`,
      [order.id, order.status, ORDER_STATUS.CANCELLED, reason]
    );

    return getOrderDetails(conn, order.id);
  });
}

/**
 * 訂單狀態流轉（嚴格檢查狀態機；入住/退房須透過專屬 API 以處理實體房間）。
 */
async function transitionOrderStatus(orderId, { status: targetStatus, reason = null }) {
  if (!Object.values(ORDER_STATUS).includes(targetStatus)) {
    throw createAppError(400, 'INVALID_STATUS', `無效的目標訂單狀態：${targetStatus}`);
  }

  if (targetStatus === ORDER_STATUS.CANCELLED) {
    return cancelOrder(orderId, { reason: reason || '狀態流轉取消訂單' });
  }

  return withTransaction(async (conn) => {
    const [orders] = await conn.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [Number(orderId)]);
    if (orders.length === 0) {
      throw createAppError(404, 'ORDER_NOT_FOUND', `找不到訂單 ID: ${orderId}`);
    }

    const order = orders[0];
    assertTransition(order.status, targetStatus);

    if (targetStatus === ORDER_STATUS.CHECKED_IN) {
      throw createAppError(
        400,
        'USE_CHECKIN_ENDPOINT',
        '辦理入住須分配實體房號，請改呼叫 POST /api/orders/:id/check-in'
      );
    }
    if (targetStatus === ORDER_STATUS.CHECKED_OUT) {
      throw createAppError(
        400,
        'USE_CHECKOUT_ENDPOINT',
        '辦理退房須釋放實體房間並更新房務狀態，請改呼叫 POST /api/orders/:id/check-out'
      );
    }

    await conn.query('UPDATE orders SET status = ? WHERE id = ?', [targetStatus, order.id]);
    await conn.query(
      `INSERT INTO order_status_logs (order_id, from_status, to_status, reason)
       VALUES (?, ?, ?, ?)`,
      [order.id, order.status, targetStatus, reason || `狀態變更為 ${targetStatus}`]
    );

    return getOrderDetails(conn, order.id);
  });
}

module.exports = {
  getOrderDetails,
  listOrders,
  getOrderById,
  createOrder,
  cancelOrder,
  transitionOrderStatus,
};
