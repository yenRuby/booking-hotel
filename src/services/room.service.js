const { pool, withTransaction } = require('../config/db');
const { createAppError } = require('../utils/errors');
const { validateStayDateRange, roundCurrency } = require('../utils/dateUtils');

const VALID_HOUSEKEEPING_STATUSES = ['CLEAN', 'DIRTY', 'MAINTENANCE'];

/**
 * 查詢房型列表，並附帶啟用中的房價方案與實體房間總數。
 */
async function listRoomTypes({ includeInactive = false } = {}) {
  const whereClause = includeInactive ? '' : 'WHERE rt.is_active = 1';
  const [roomTypes] = await pool.query(
    `SELECT
       rt.id,
       rt.code,
       rt.name,
       rt.max_occupancy,
       rt.base_price,
       rt.description,
       rt.is_active,
       COUNT(r.id) AS total_physical_rooms
     FROM room_types rt
     LEFT JOIN rooms r ON r.room_type_id = rt.id
     ${whereClause}
     GROUP BY rt.id
     ORDER BY rt.id ASC`
  );

  if (roomTypes.length === 0) {
    return [];
  }

  const [ratePlans] = await pool.query(
    `SELECT id, room_type_id, name, price_per_night, includes_breakfast, is_active
     FROM rate_plans
     ${includeInactive ? '' : 'WHERE is_active = 1'}
     ORDER BY room_type_id ASC, price_per_night ASC`
  );

  const [invStatsRows] = await pool.query(
    `SELECT
       room_type_id,
       MAX(total_rooms) AS total_rooms,
       MAX(booked_rooms) AS max_booked_rooms
     FROM room_type_daily_inventory
     GROUP BY room_type_id`
  );

  const invStatsByType = new Map(
    invStatsRows.map((row) => [
      row.room_type_id,
      {
        total_rooms: Number(row.total_rooms),
        max_booked_rooms: Number(row.max_booked_rooms),
      },
    ])
  );

  const plansByType = new Map();
  for (const plan of ratePlans) {
    if (!plansByType.has(plan.room_type_id)) {
      plansByType.set(plan.room_type_id, []);
    }
    plansByType.get(plan.room_type_id).push({
      ...plan,
      price_per_night: Number(plan.price_per_night),
      includes_breakfast: Boolean(plan.includes_breakfast),
      is_active: Boolean(plan.is_active),
    });
  }

  return roomTypes.map((rt) => {
    const physicalCount = Number(rt.total_physical_rooms);
    const invStats = invStatsByType.get(rt.id);
    return {
      ...rt,
      base_price: Number(rt.base_price),
      is_active: Boolean(rt.is_active),
      total_physical_rooms: physicalCount,
      total_rooms: invStats ? invStats.total_rooms : physicalCount,
      max_booked_rooms: invStats ? invStats.max_booked_rooms : 0,
      rate_plans: plansByType.get(rt.id) || [],
    };
  });
}

/**
 * 新增房型主檔。
 */
async function createRoomType({ code, name, max_occupancy, base_price, description = null }) {
  if (!code || !name) {
    throw createAppError(400, 'VALIDATION_ERROR', 'code 與 name 為必填欄位');
  }
  const maxOcc = Number(max_occupancy);
  const basePrice = Number(base_price);
  if (!Number.isInteger(maxOcc) || maxOcc < 1) {
    throw createAppError(400, 'VALIDATION_ERROR', 'max_occupancy 須為大於等於 1 的整數');
  }
  if (!Number.isFinite(basePrice) || basePrice < 0) {
    throw createAppError(400, 'VALIDATION_ERROR', 'base_price 須為大於等於 0 的數值');
  }

  const [result] = await pool.query(
    `INSERT INTO room_types (code, name, max_occupancy, base_price, description)
     VALUES (?, ?, ?, ?, ?)`,
    [String(code).trim().toUpperCase(), String(name).trim(), maxOcc, roundCurrency(basePrice), description]
  );

  const [rows] = await pool.query('SELECT * FROM room_types WHERE id = ?', [result.insertId]);
  return rows[0];
}

/**
 * 更新房型資訊（名稱、價格、可住人數、描述、每日總間數與其下屬房價方案）。
 * 不會影響既有歷史訂單的 order_items 價格快照。
 */
async function updateRoomType(roomTypeId, payload = {}) {
  const id = Number(roomTypeId);
  if (!Number.isInteger(id) || id < 1) {
    throw createAppError(400, 'VALIDATION_ERROR', '無效的房型 ID');
  }

  const {
    name,
    base_price,
    price,
    max_occupancy,
    description,
    total_rooms,
    is_active,
    rate_plans,
  } = payload;

  const effectiveBasePrice = base_price !== undefined ? base_price : price;

  if (name !== undefined && !String(name).trim()) {
    throw createAppError(400, 'VALIDATION_ERROR', '房型名稱不可為空');
  }
  if (effectiveBasePrice !== undefined) {
    const parsedPrice = Number(effectiveBasePrice);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      throw createAppError(400, 'VALIDATION_ERROR', '價格須為大於等於 0 的數值');
    }
  }
  if (max_occupancy !== undefined) {
    const parsedOcc = Number(max_occupancy);
    if (!Number.isInteger(parsedOcc) || parsedOcc < 1) {
      throw createAppError(400, 'VALIDATION_ERROR', 'max_occupancy 須為大於等於 1 的整數');
    }
  }
  if (total_rooms !== undefined) {
    const parsedRooms = Number(total_rooms);
    if (!Number.isInteger(parsedRooms) || parsedRooms < 0) {
      throw createAppError(400, 'VALIDATION_ERROR', 'total_rooms 須為大於等於 0 的整數');
    }
  }

  await withTransaction(async (conn) => {
    const [existingRows] = await conn.query('SELECT * FROM room_types WHERE id = ? FOR UPDATE', [id]);
    if (existingRows.length === 0) {
      throw createAppError(404, 'ROOM_TYPE_NOT_FOUND', `找不到房型 ID: ${roomTypeId}`);
    }
    const existing = existingRows[0];

    const nextName = name !== undefined ? String(name).trim() : existing.name;
    const nextBasePrice =
      effectiveBasePrice !== undefined
        ? roundCurrency(Number(effectiveBasePrice))
        : roundCurrency(existing.base_price);
    const nextOccupancy =
      max_occupancy !== undefined ? Number(max_occupancy) : Number(existing.max_occupancy);
    const nextDescription =
      description !== undefined
        ? description === null
          ? null
          : String(description).trim()
        : existing.description;
    const nextActive =
      is_active !== undefined ? (is_active ? 1 : 0) : Number(existing.is_active);

    await conn.query(
      `UPDATE room_types
       SET name = ?, base_price = ?, max_occupancy = ?, description = ?, is_active = ?
       WHERE id = ?`,
      [nextName, nextBasePrice, nextOccupancy, nextDescription, nextActive, id]
    );

    // 若提供 total_rooms，同步調整每日庫存表之總間數（並檢查不可低於已有訂房數）
    if (total_rooms !== undefined) {
      const nextTotalRooms = Number(total_rooms);
      const [invRows] = await conn.query(
        `SELECT id, inventory_date, booked_rooms
         FROM room_type_daily_inventory
         WHERE room_type_id = ?
         ORDER BY inventory_date ASC
         FOR UPDATE`,
        [id]
      );

      const conflictRow = invRows.find((r) => Number(r.booked_rooms) > nextTotalRooms);
      if (conflictRow) {
        throw createAppError(
          409,
          'INVENTORY_CONFLICT',
          `無法將總間數調整為 ${nextTotalRooms}，因 ${conflictRow.inventory_date} 已有 ${conflictRow.booked_rooms} 間已訂房訂單`
        );
      }

      if (invRows.length > 0) {
        await conn.query(
          'UPDATE room_type_daily_inventory SET total_rooms = ? WHERE room_type_id = ?',
          [nextTotalRooms, id]
        );
      }
    }

    // 若同時傳入方案價格列表，一併在交易內更新 rate_plans
    if (Array.isArray(rate_plans)) {
      for (const planInput of rate_plans) {
        const planId = Number(planInput.id);
        if (!Number.isInteger(planId) || planId < 1) {
          throw createAppError(400, 'VALIDATION_ERROR', 'rate_plans 中的方案 id 無效');
        }

        const [planRows] = await conn.query(
          'SELECT * FROM rate_plans WHERE id = ? AND room_type_id = ? FOR UPDATE',
          [planId, id]
        );
        if (planRows.length === 0) {
          throw createAppError(
            404,
            'RATE_PLAN_NOT_FOUND',
            `找不到屬於房型 ID ${id} 的房價方案 ID: ${planId}`
          );
        }
        const currentPlan = planRows[0];

        const nextPlanName =
          planInput.name !== undefined ? String(planInput.name).trim() : currentPlan.name;
        if (!nextPlanName) {
          throw createAppError(400, 'VALIDATION_ERROR', '方案名稱不可為空');
        }

        const nextPlanPrice =
          planInput.price_per_night !== undefined
            ? roundCurrency(Number(planInput.price_per_night))
            : roundCurrency(currentPlan.price_per_night);
        if (!Number.isFinite(nextPlanPrice) || nextPlanPrice < 0) {
          throw createAppError(400, 'VALIDATION_ERROR', '方案每晚價格須為大於等於 0 的數值');
        }

        const nextBreakfast =
          planInput.includes_breakfast !== undefined
            ? planInput.includes_breakfast
              ? 1
              : 0
            : Number(currentPlan.includes_breakfast);
        const nextPlanActive =
          planInput.is_active !== undefined
            ? planInput.is_active
              ? 1
              : 0
            : Number(currentPlan.is_active);

        await conn.query(
          `UPDATE rate_plans
           SET name = ?, price_per_night = ?, includes_breakfast = ?, is_active = ?
           WHERE id = ?`,
          [nextPlanName, nextPlanPrice, nextBreakfast, nextPlanActive, planId]
        );
      }
    }
  });

  const allTypes = await listRoomTypes({ includeInactive: true });
  return allTypes.find((rt) => rt.id === id);
}

/**
 * 更新單一房價方案（方案名稱、每晚價格、含早、啟用狀態）。
 */
async function updateRatePlan(ratePlanId, payload = {}) {
  const id = Number(ratePlanId);
  if (!Number.isInteger(id) || id < 1) {
    throw createAppError(400, 'VALIDATION_ERROR', '無效的房價方案 ID');
  }

  return withTransaction(async (conn) => {
    const [rows] = await conn.query('SELECT * FROM rate_plans WHERE id = ? FOR UPDATE', [id]);
    if (rows.length === 0) {
      throw createAppError(404, 'RATE_PLAN_NOT_FOUND', `找不到房價方案 ID: ${ratePlanId}`);
    }
    const existing = rows[0];

    const nextName = payload.name !== undefined ? String(payload.name).trim() : existing.name;
    if (!nextName) {
      throw createAppError(400, 'VALIDATION_ERROR', '方案名稱不可為空');
    }

    const rawPrice =
      payload.price_per_night !== undefined ? payload.price_per_night : payload.price;
    const nextPrice =
      rawPrice !== undefined
        ? roundCurrency(Number(rawPrice))
        : roundCurrency(existing.price_per_night);
    if (!Number.isFinite(nextPrice) || nextPrice < 0) {
      throw createAppError(400, 'VALIDATION_ERROR', '方案價格須為大於等於 0 的數值');
    }

    const nextBreakfast =
      payload.includes_breakfast !== undefined
        ? payload.includes_breakfast
          ? 1
          : 0
        : Number(existing.includes_breakfast);
    const nextActive =
      payload.is_active !== undefined
        ? payload.is_active
          ? 1
          : 0
        : Number(existing.is_active);

    await conn.query(
      `UPDATE rate_plans
       SET name = ?, price_per_night = ?, includes_breakfast = ?, is_active = ?
       WHERE id = ?`,
      [nextName, nextPrice, nextBreakfast, nextActive, id]
    );

    const [updated] = await conn.query('SELECT * FROM rate_plans WHERE id = ?', [id]);
    return {
      ...updated[0],
      price_per_night: Number(updated[0].price_per_night),
      includes_breakfast: Boolean(updated[0].includes_breakfast),
      is_active: Boolean(updated[0].is_active),
    };
  });
}

/**
 * 查詢實體房間清單，可依房型、房務狀態或入住狀態篩選。
 */
async function listRooms({ roomTypeId, housekeepingStatus, isOccupied } = {}) {
  const conditions = [];
  const params = [];

  if (roomTypeId !== undefined) {
    conditions.push('r.room_type_id = ?');
    params.push(Number(roomTypeId));
  }
  if (housekeepingStatus !== undefined) {
    if (!VALID_HOUSEKEEPING_STATUSES.includes(housekeepingStatus)) {
      throw createAppError(
        400,
        'INVALID_HOUSEKEEPING_STATUS',
        `housekeeping_status 必須為 ${VALID_HOUSEKEEPING_STATUSES.join(', ')}`
      );
    }
    conditions.push('r.housekeeping_status = ?');
    params.push(housekeepingStatus);
  }
  if (isOccupied !== undefined) {
    conditions.push('r.is_occupied = ?');
    params.push(isOccupied === 'true' || isOccupied === '1' || isOccupied === 1 || isOccupied === true ? 1 : 0);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT
       r.id,
       r.room_number,
       r.floor,
       r.room_type_id,
       rt.code AS room_type_code,
       rt.name AS room_type_name,
       r.housekeeping_status,
       r.is_occupied,
       r.updated_at
     FROM rooms r
     JOIN room_types rt ON rt.id = r.room_type_id
     ${whereClause}
     ORDER BY r.floor ASC, r.room_number ASC`,
    params
  );

  return rows.map((row) => ({
    ...row,
    is_occupied: Boolean(row.is_occupied),
  }));
}

/**
 * 更新房間房務狀態（例如：待清潔 DIRTY -> 乾淨 CLEAN），並寫入房務紀錄。
 */
async function updateRoomHousekeeping(roomId, { housekeeping_status, note = null }) {
  if (!VALID_HOUSEKEEPING_STATUSES.includes(housekeeping_status)) {
    throw createAppError(
      400,
      'INVALID_HOUSEKEEPING_STATUS',
      `housekeeping_status 必須為 ${VALID_HOUSEKEEPING_STATUSES.join(', ')}`
    );
  }

  return withTransaction(async (conn) => {
    const [rooms] = await conn.query('SELECT * FROM rooms WHERE id = ? FOR UPDATE', [Number(roomId)]);
    if (rooms.length === 0) {
      throw createAppError(404, 'ROOM_NOT_FOUND', `找不到房間 ID: ${roomId}`);
    }

    const room = rooms[0];
    if (housekeeping_status === 'MAINTENANCE' && room.is_occupied) {
      throw createAppError(409, 'ROOM_OCCUPIED', `房號 ${room.room_number} 目前入住中，無法設為維修中`);
    }

    await conn.query('UPDATE rooms SET housekeeping_status = ? WHERE id = ?', [
      housekeeping_status,
      room.id,
    ]);

    await conn.query(
      `INSERT INTO housekeeping_logs (room_id, previous_status, new_status, note)
       VALUES (?, ?, ?, ?)`,
      [room.id, room.housekeeping_status, housekeeping_status, note]
    );

    const [updatedRows] = await conn.query(
      `SELECT r.*, rt.code AS room_type_code, rt.name AS room_type_name
       FROM rooms r
       JOIN room_types rt ON rt.id = r.room_type_id
       WHERE r.id = ?`,
      [room.id]
    );

    return {
      ...updatedRows[0],
      is_occupied: Boolean(updatedRows[0].is_occupied),
    };
  });
}

/**
 * 查詢日期區間空房：
 * 1. 驗證入住日與退房日區間 [check_in_date, check_out_date)
 * 2. 篩選 max_occupancy >= guests 的啟用房型
 * 3. 檢查區間內每日 room_type_daily_inventory 是否完整且每天 available_rooms >= quantity
 * 4. 結合日期重疊條件（o.check_in_date < check_out_date AND o.check_out_date > check_in_date）統計重疊有效訂單
 */
async function checkAvailability({ checkInDate, checkOutDate, guests = 1, quantity = 1 }) {
  const { nights } = validateStayDateRange(checkInDate, checkOutDate);

  const guestCount = Number(guests);
  const requestedQty = Number(quantity);

  if (!Number.isInteger(guestCount) || guestCount < 1) {
    throw createAppError(400, 'VALIDATION_ERROR', 'guests 須為大於等於 1 的整數');
  }
  if (!Number.isInteger(requestedQty) || requestedQty < 1) {
    throw createAppError(400, 'VALIDATION_ERROR', 'quantity 須為大於等於 1 的整數');
  }

  const [roomTypes] = await pool.query(
    `SELECT id, code, name, max_occupancy, base_price, description
     FROM room_types
     WHERE is_active = 1 AND max_occupancy >= ?
     ORDER BY max_occupancy ASC, base_price ASC`,
    [guestCount]
  );

  if (roomTypes.length === 0) {
    return {
      check_in_date: checkInDate,
      check_out_date: checkOutDate,
      nights,
      guests: guestCount,
      quantity: requestedQty,
      available_room_types: [],
    };
  }

  const roomTypeIds = roomTypes.map((rt) => rt.id);

  // 查詢住宿期間每一晚的每日庫存
  const [inventoryRows] = await pool.query(
    `SELECT room_type_id, inventory_date, total_rooms, booked_rooms, available_rooms
     FROM room_type_daily_inventory
     WHERE room_type_id IN (?)
       AND inventory_date >= ?
       AND inventory_date < ?
     ORDER BY room_type_id ASC, inventory_date ASC`,
    [roomTypeIds, checkInDate, checkOutDate]
  );

  // 查詢與目標日期區間重疊的非取消訂單（入住日 < 查詢退房日 AND 退房日 > 查詢入住日）
  const [overlapRows] = await pool.query(
    `SELECT
       oi.room_type_id,
       COUNT(DISTINCT o.id) AS overlapping_orders_count,
       COALESCE(SUM(oi.quantity), 0) AS overlapping_order_rooms
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     WHERE o.status <> 'CANCELLED'
       AND o.check_in_date < ?
       AND o.check_out_date > ?
       AND oi.room_type_id IN (?)
     GROUP BY oi.room_type_id`,
    [checkOutDate, checkInDate, roomTypeIds]
  );

  const [ratePlans] = await pool.query(
    `SELECT id, room_type_id, name, price_per_night, includes_breakfast
     FROM rate_plans
     WHERE is_active = 1 AND room_type_id IN (?)
     ORDER BY room_type_id ASC, price_per_night ASC`,
    [roomTypeIds]
  );

  const invByType = new Map();
  for (const row of inventoryRows) {
    if (!invByType.has(row.room_type_id)) {
      invByType.set(row.room_type_id, []);
    }
    invByType.get(row.room_type_id).push({
      date: row.inventory_date,
      total_rooms: Number(row.total_rooms),
      booked_rooms: Number(row.booked_rooms),
      available_rooms: Number(row.available_rooms),
    });
  }

  const overlapByType = new Map();
  for (const row of overlapRows) {
    overlapByType.set(row.room_type_id, {
      overlapping_orders_count: Number(row.overlapping_orders_count),
      overlapping_order_rooms: Number(row.overlapping_order_rooms),
    });
  }

  const plansByType = new Map();
  for (const plan of ratePlans) {
    if (!plansByType.has(plan.room_type_id)) {
      plansByType.set(plan.room_type_id, []);
    }
    const pricePerNight = Number(plan.price_per_night);
    plansByType.get(plan.room_type_id).push({
      id: plan.id,
      name: plan.name,
      price_per_night: pricePerNight,
      includes_breakfast: Boolean(plan.includes_breakfast),
      estimated_total: roundCurrency(pricePerNight * nights * requestedQty),
    });
  }

  const availableRoomTypes = [];
  for (const rt of roomTypes) {
    const daily = invByType.get(rt.id) || [];
    // 區間內每一晚都必須有庫存資料，才能計算最小可訂房數
    const hasFullDateCoverage = daily.length === nights;
    const minAvailable = hasFullDateCoverage
      ? Math.min(...daily.map((d) => d.available_rooms))
      : 0;

    if (minAvailable >= requestedQty) {
      const overlap = overlapByType.get(rt.id) || {
        overlapping_orders_count: 0,
        overlapping_order_rooms: 0,
      };
      availableRoomTypes.push({
        room_type_id: rt.id,
        code: rt.code,
        name: rt.name,
        max_occupancy: Number(rt.max_occupancy),
        base_price: Number(rt.base_price),
        description: rt.description,
        available_rooms: minAvailable,
        overlapping_orders_count: overlap.overlapping_orders_count,
        rate_plans: plansByType.get(rt.id) || [],
        daily_inventory: daily,
      });
    }
  }

  return {
    check_in_date: checkInDate,
    check_out_date: checkOutDate,
    nights,
    guests: guestCount,
    quantity: requestedQty,
    available_room_types: availableRoomTypes,
  };
}

module.exports = {
  listRoomTypes,
  createRoomType,
  updateRoomType,
  updateRatePlan,
  listRooms,
  updateRoomHousekeeping,
  checkAvailability,
};
