const { pool } = require('../config/db');
const { createAppError } = require('../utils/errors');
const { parseIsoDateUtc } = require('../utils/dateUtils');

const MONTH_REGEX = /^\d{4}-\d{2}$/;

/**
 * 查詢每日住房率報表（預設為當月 1 日至月底）。
 */
async function getDailyOccupancyReport({ start_date, end_date } = {}) {
  let startDate = start_date;
  let endDate = end_date;

  if (!startDate || !endDate) {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const mm = String(month).padStart(2, '0');
    startDate = startDate || `${year}-${mm}-01`;
    endDate = endDate || `${year}-${mm}-${String(lastDay).padStart(2, '0')}`;
  }

  const startMs = parseIsoDateUtc(startDate, 'start_date');
  const endMs = parseIsoDateUtc(endDate, 'end_date');
  if (endMs < startMs) {
    throw createAppError(400, 'INVALID_DATE_RANGE', 'end_date 不可早於 start_date');
  }

  const [dailyRows] = await pool.query(
    `SELECT
       inventory_date AS date,
       SUM(total_rooms) AS total_rooms,
       SUM(booked_rooms) AS booked_rooms,
       SUM(available_rooms) AS available_rooms,
       CASE
         WHEN SUM(total_rooms) = 0 THEN 0
         ELSE ROUND((SUM(booked_rooms) / SUM(total_rooms)) * 100, 2)
       END AS occupancy_rate
     FROM room_type_daily_inventory
     WHERE inventory_date >= ? AND inventory_date <= ?
     GROUP BY inventory_date
     ORDER BY inventory_date ASC`,
    [startDate, endDate]
  );

  const [byRoomTypeRows] = await pool.query(
    `SELECT
       rt.id AS room_type_id,
       rt.code AS room_type_code,
       rt.name AS room_type_name,
       SUM(inv.total_rooms) AS total_room_nights,
       SUM(inv.booked_rooms) AS booked_room_nights,
       CASE
         WHEN SUM(inv.total_rooms) = 0 THEN 0
         ELSE ROUND((SUM(inv.booked_rooms) / SUM(inv.total_rooms)) * 100, 2)
       END AS occupancy_rate
     FROM room_type_daily_inventory inv
     JOIN room_types rt ON rt.id = inv.room_type_id
     WHERE inv.inventory_date >= ? AND inv.inventory_date <= ?
     GROUP BY rt.id, rt.code, rt.name
     ORDER BY rt.id ASC`,
    [startDate, endDate]
  );

  const totalRoomNights = dailyRows.reduce((sum, r) => sum + Number(r.total_rooms), 0);
  const bookedRoomNights = dailyRows.reduce((sum, r) => sum + Number(r.booked_rooms), 0);
  const averageOccupancyRate =
    totalRoomNights > 0 ? Math.round((bookedRoomNights / totalRoomNights) * 10000) / 100 : 0;

  return {
    start_date: startDate,
    end_date: endDate,
    summary: {
      days: dailyRows.length,
      total_room_nights: totalRoomNights,
      booked_room_nights: bookedRoomNights,
      average_occupancy_rate: averageOccupancyRate,
    },
    daily: dailyRows.map((r) => ({
      date: r.date,
      total_rooms: Number(r.total_rooms),
      booked_rooms: Number(r.booked_rooms),
      available_rooms: Number(r.available_rooms),
      occupancy_rate: Number(r.occupancy_rate),
    })),
    by_room_type: byRoomTypeRows.map((r) => ({
      room_type_id: r.room_type_id,
      room_type_code: r.room_type_code,
      room_type_name: r.room_type_name,
      total_room_nights: Number(r.total_room_nights),
      booked_room_nights: Number(r.booked_room_nights),
      occupancy_rate: Number(r.occupancy_rate),
    })),
  };
}

/**
 * 查詢每月營業額報表：
 * - payments_revenue：依實際付款/退款交易日 (paid_at) 統計之淨實收營業額
 * - orders_revenue：依入住日月份統計之有效訂單（非 CANCELLED）應收總額
 */
async function getMonthlyRevenueReport({ year, start_month, end_month } = {}) {
  const paymentConditions = [];
  const paymentParams = [];
  const orderConditions = ["status <> 'CANCELLED'"];
  const orderParams = [];

  if (year !== undefined) {
    const parsedYear = Number(year);
    if (!Number.isInteger(parsedYear) || parsedYear < 2000 || parsedYear > 2100) {
      throw createAppError(400, 'INVALID_YEAR', 'year 須為有效的四位數年份');
    }
    paymentConditions.push('YEAR(paid_at) = ?');
    paymentParams.push(parsedYear);
    orderConditions.push('YEAR(check_in_date) = ?');
    orderParams.push(parsedYear);
  }

  if (start_month !== undefined) {
    if (!MONTH_REGEX.test(start_month)) {
      throw createAppError(400, 'INVALID_MONTH_FORMAT', 'start_month 須為 YYYY-MM 格式');
    }
    paymentConditions.push("DATE_FORMAT(paid_at, '%Y-%m') >= ?");
    paymentParams.push(start_month);
    orderConditions.push("DATE_FORMAT(check_in_date, '%Y-%m') >= ?");
    orderParams.push(start_month);
  }

  if (end_month !== undefined) {
    if (!MONTH_REGEX.test(end_month)) {
      throw createAppError(400, 'INVALID_MONTH_FORMAT', 'end_month 須為 YYYY-MM 格式');
    }
    paymentConditions.push("DATE_FORMAT(paid_at, '%Y-%m') <= ?");
    paymentParams.push(end_month);
    orderConditions.push("DATE_FORMAT(check_in_date, '%Y-%m') <= ?");
    orderParams.push(end_month);
  }

  const paymentWhere = paymentConditions.length > 0 ? `WHERE ${paymentConditions.join(' AND ')}` : '';
  const orderWhere = `WHERE ${orderConditions.join(' AND ')}`;

  const [paymentRows] = await pool.query(
    `SELECT
       DATE_FORMAT(paid_at, '%Y-%m') AS month,
       COALESCE(SUM(CASE WHEN payment_type <> 'REFUND' AND status = 'COMPLETED' THEN amount ELSE 0 END), 0) AS gross_collected,
       COALESCE(SUM(CASE WHEN payment_type = 'REFUND' AND status IN ('COMPLETED', 'REFUNDED') THEN amount ELSE 0 END), 0) AS total_refunded,
       COUNT(*) AS transaction_count
     FROM payments
     ${paymentWhere}
     GROUP BY DATE_FORMAT(paid_at, '%Y-%m')
     ORDER BY month ASC`,
    paymentParams
  );

  const [orderRows] = await pool.query(
    `SELECT
       DATE_FORMAT(check_in_date, '%Y-%m') AS month,
       COUNT(*) AS order_count,
       COALESCE(SUM(total_amount), 0) AS total_order_amount,
       COALESCE(SUM(paid_amount), 0) AS total_paid_amount
     FROM orders
     ${orderWhere}
     GROUP BY DATE_FORMAT(check_in_date, '%Y-%m')
     ORDER BY month ASC`,
    orderParams
  );

  const monthMap = new Map();
  for (const row of paymentRows) {
    const gross = Number(row.gross_collected);
    const refunded = Number(row.total_refunded);
    monthMap.set(row.month, {
      month: row.month,
      gross_collected: gross,
      total_refunded: refunded,
      net_cash_revenue: Math.round((gross - refunded) * 100) / 100,
      payment_transaction_count: Number(row.transaction_count),
      active_order_count: 0,
      recognized_order_amount: 0,
    });
  }

  for (const row of orderRows) {
    const existing = monthMap.get(row.month) || {
      month: row.month,
      gross_collected: 0,
      total_refunded: 0,
      net_cash_revenue: 0,
      payment_transaction_count: 0,
      active_order_count: 0,
      recognized_order_amount: 0,
    };
    existing.active_order_count = Number(row.order_count);
    existing.recognized_order_amount = Number(row.total_order_amount);
    monthMap.set(row.month, existing);
  }

  const months = [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month));

  return {
    filters: {
      year: year ? Number(year) : null,
      start_month: start_month || null,
      end_month: end_month || null,
    },
    months,
  };
}

module.exports = {
  getDailyOccupancyReport,
  getMonthlyRevenueReport,
};
