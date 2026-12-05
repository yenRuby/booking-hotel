const { withTransaction } = require('../config/db');
const { ORDER_STATUS, assertTransition } = require('../constants/orderStateMachine');
const { createAppError } = require('../utils/errors');
const { getOrderDetails } = require('./order.service');

/**
 * 櫃檯辦理入住：
 * - 驗證訂單必須處於 CONFIRMED 狀態
 * - 依訂單明細分配具體「CLEAN 且未入住 (is_occupied = 0)」的實體房間
 * - 支援指定 assignments，或未指定時由系統自動配房
 * - 更新房間為入住中、寫入 check_in_records 與訂單狀態日誌
 */
async function checkInOrder(
  orderId,
  { assignments = null, guest_name = null, guest_national_id = null, reason = null } = {}
) {
  return withTransaction(async (conn) => {
    const [orders] = await conn.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [Number(orderId)]);
    if (orders.length === 0) {
      throw createAppError(404, 'ORDER_NOT_FOUND', `找不到訂單 ID: ${orderId}`);
    }

    const order = orders[0];
    assertTransition(order.status, ORDER_STATUS.CHECKED_IN);

    const [guestRows] = await conn.query('SELECT full_name, national_id FROM guests WHERE id = ?', [
      order.guest_id,
    ]);
    const defaultGuestName = guest_name || (guestRows[0] ? guestRows[0].full_name : '住客');
    const defaultNationalId = guest_national_id ?? (guestRows[0] ? guestRows[0].national_id : null);

    const [orderItems] = await conn.query(
      'SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC',
      [order.id]
    );
    if (orderItems.length === 0) {
      throw createAppError(409, 'EMPTY_ORDER_ITEMS', '訂單無任何訂房明細，無法辦理入住');
    }

    const totalRequiredRooms = orderItems.reduce((sum, item) => sum + Number(item.quantity), 0);
    const resolvedAssignments = [];

    if (Array.isArray(assignments) && assignments.length > 0) {
      if (assignments.length !== totalRequiredRooms) {
        throw createAppError(
          400,
          'ASSIGNMENT_COUNT_MISMATCH',
          `指定房間數量 (${assignments.length}) 與訂單需求間數 (${totalRequiredRooms}) 不符`
        );
      }

      const requestedRoomIds = assignments.map((a) => Number(a.room_id));
      if (requestedRoomIds.some((id) => !Number.isInteger(id) || id < 1)) {
        throw createAppError(400, 'INVALID_ROOM_ID', 'assignments 中包含無效的 room_id');
      }
      if (new Set(requestedRoomIds).size !== requestedRoomIds.length) {
        throw createAppError(400, 'DUPLICATE_ROOM_ASSIGNMENT', '同一張訂單不可重複分配相同房間');
      }

      // 依 room_id 升冪鎖定房間資料
      const sortedRoomIds = [...requestedRoomIds].sort((a, b) => a - b);
      const [roomRows] = await conn.query(
        'SELECT * FROM rooms WHERE id IN (?) ORDER BY id ASC FOR UPDATE',
        [sortedRoomIds]
      );
      const roomMap = new Map(roomRows.map((r) => [r.id, r]));

      // 追蹤每個 order_item 剩餘尚未配對的間數
      const remainingByItem = new Map(orderItems.map((item) => [item.id, Number(item.quantity)]));
      const itemMap = new Map(orderItems.map((item) => [item.id, item]));

      for (const assign of assignments) {
        const room = roomMap.get(Number(assign.room_id));
        if (!room) {
          throw createAppError(404, 'ROOM_NOT_FOUND', `找不到房間 ID: ${assign.room_id}`);
        }
        if (room.is_occupied) {
          throw createAppError(409, 'ROOM_OCCUPIED', `房號 ${room.room_number} 目前正在入住中`);
        }
        if (room.housekeeping_status !== 'CLEAN') {
          throw createAppError(
            409,
            'ROOM_NOT_CLEAN',
            `房號 ${room.room_number} 房務狀態為 ${room.housekeeping_status}，須為 CLEAN 才可辦理入住`
          );
        }

        let targetItem = null;
        if (assign.order_item_id !== undefined && assign.order_item_id !== null) {
          targetItem = itemMap.get(Number(assign.order_item_id));
          if (!targetItem) {
            throw createAppError(
              400,
              'INVALID_ORDER_ITEM',
              `order_item_id ${assign.order_item_id} 不屬於此訂單`
            );
          }
          if ((remainingByItem.get(targetItem.id) || 0) <= 0) {
            throw createAppError(
              400,
              'ORDER_ITEM_OVER_ASSIGNED',
              `訂單明細 ${targetItem.id} 分配房間數超過訂購間數`
            );
          }
        } else {
          targetItem = orderItems.find(
            (item) =>
              item.room_type_id === room.room_type_id && (remainingByItem.get(item.id) || 0) > 0
          );
          if (!targetItem) {
            throw createAppError(
              400,
              'ROOM_TYPE_MISMATCH',
              `房號 ${room.room_number} 房型與訂單明細剩餘需求不符`
            );
          }
        }

        if (room.room_type_id !== targetItem.room_type_id) {
          throw createAppError(
            400,
            'ROOM_TYPE_MISMATCH',
            `房號 ${room.room_number} 屬於房型 ${room.room_type_id}，與明細需求房型 ${targetItem.room_type_id} 不符`
          );
        }

        remainingByItem.set(targetItem.id, remainingByItem.get(targetItem.id) - 1);
        resolvedAssignments.push({
          order_item_id: targetItem.id,
          room,
          guest_name: assign.guest_name || defaultGuestName,
          guest_national_id: assign.guest_national_id ?? defaultNationalId,
        });
      }
    } else {
      // 未指定具體房號時，自動依房型挑選 CLEAN 且未入住的空房
      const pickedRoomIds = new Set();
      for (const item of orderItems) {
        const needed = Number(item.quantity);
        const excludeClause = pickedRoomIds.size > 0 ? 'AND id NOT IN (?)' : '';
        const queryParams =
          pickedRoomIds.size > 0
            ? [item.room_type_id, [...pickedRoomIds], needed]
            : [item.room_type_id, needed];

        const [cleanRooms] = await conn.query(
          `SELECT *
           FROM rooms
           WHERE room_type_id = ?
             AND housekeeping_status = 'CLEAN'
             AND is_occupied = 0
             ${excludeClause}
           ORDER BY floor ASC, room_number ASC
           LIMIT ?
           FOR UPDATE`,
          queryParams
        );

        if (cleanRooms.length < needed) {
          throw createAppError(
            409,
            'NO_CLEAN_ROOM_AVAILABLE',
            `房型「${item.room_type_name_snapshot}」目前乾淨空房不足（需 ${needed} 間，僅 ${cleanRooms.length} 間 CLEAN 空房）`
          );
        }

        for (const room of cleanRooms) {
          pickedRoomIds.add(room.id);
          resolvedAssignments.push({
            order_item_id: item.id,
            room,
            guest_name: defaultGuestName,
            guest_national_id: defaultNationalId,
          });
        }
      }
    }

    const assignedRoomIds = resolvedAssignments.map((a) => a.room.id);
    const assignedRoomNumbers = resolvedAssignments.map((a) => a.room.room_number);

    await conn.query('UPDATE rooms SET is_occupied = 1 WHERE id IN (?)', [assignedRoomIds]);

    for (const entry of resolvedAssignments) {
      await conn.query(
        `INSERT INTO check_in_records
           (order_id, order_item_id, room_id, guest_name, guest_national_id, status)
         VALUES (?, ?, ?, ?, ?, 'ACTIVE')`,
        [order.id, entry.order_item_id, entry.room.id, entry.guest_name, entry.guest_national_id]
      );
    }

    await conn.query('UPDATE orders SET status = ? WHERE id = ?', [ORDER_STATUS.CHECKED_IN, order.id]);
    await conn.query(
      `INSERT INTO order_status_logs (order_id, from_status, to_status, reason)
       VALUES (?, ?, ?, ?)`,
      [
        order.id,
        order.status,
        ORDER_STATUS.CHECKED_IN,
        reason || `辦理入住 ${assignedRoomNumbers.join(', ')}`,
      ]
    );

    return getOrderDetails(conn, order.id);
  });
}

/**
 * 櫃檯辦理退房：
 * - 驗證訂單必須處於 CHECKED_IN 狀態
 * - 結束 ACTIVE 的 check_in_records 並寫入實際退房時間
 * - 釋放房間 (is_occupied = 0) 並將房務狀態改為待清潔 (DIRTY)，同步寫入 housekeeping_logs
 */
async function checkOutOrder(orderId, { reason = '辦理退房' } = {}) {
  return withTransaction(async (conn) => {
    const [orders] = await conn.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [Number(orderId)]);
    if (orders.length === 0) {
      throw createAppError(404, 'ORDER_NOT_FOUND', `找不到訂單 ID: ${orderId}`);
    }

    const order = orders[0];
    assertTransition(order.status, ORDER_STATUS.CHECKED_OUT);

    const [activeRecords] = await conn.query(
      `SELECT * FROM check_in_records
       WHERE order_id = ? AND status = 'ACTIVE'
       FOR UPDATE`,
      [order.id]
    );

    if (activeRecords.length > 0) {
      const roomIds = [...new Set(activeRecords.map((r) => r.room_id))].sort((a, b) => a - b);
      const [roomRows] = await conn.query(
        'SELECT * FROM rooms WHERE id IN (?) ORDER BY id ASC FOR UPDATE',
        [roomIds]
      );

      await conn.query(
        `UPDATE check_in_records
         SET status = 'CHECKED_OUT', checked_out_at = NOW()
         WHERE order_id = ? AND status = 'ACTIVE'`,
        [order.id]
      );

      for (const room of roomRows) {
        await conn.query(
          "UPDATE rooms SET is_occupied = 0, housekeeping_status = 'DIRTY' WHERE id = ?",
          [room.id]
        );
        await conn.query(
          `INSERT INTO housekeeping_logs (room_id, previous_status, new_status, note)
           VALUES (?, ?, 'DIRTY', ?)`,
          [room.id, room.housekeeping_status, `${order.order_no} 退房待清潔`]
        );
      }
    }

    await conn.query('UPDATE orders SET status = ? WHERE id = ?', [ORDER_STATUS.CHECKED_OUT, order.id]);
    await conn.query(
      `INSERT INTO order_status_logs (order_id, from_status, to_status, reason)
       VALUES (?, ?, ?, ?)`,
      [order.id, order.status, ORDER_STATUS.CHECKED_OUT, reason]
    );

    return getOrderDetails(conn, order.id);
  });
}

module.exports = {
  checkInOrder,
  checkOutOrder,
};
