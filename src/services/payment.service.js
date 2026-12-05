const { pool, withTransaction } = require('../config/db');
const { ORDER_STATUS, assertTransition } = require('../constants/orderStateMachine');
const { createAppError } = require('../utils/errors');
const { roundCurrency } = require('../utils/dateUtils');
const { getOrderDetails } = require('./order.service');

const VALID_PAYMENT_TYPES = ['DEPOSIT', 'BALANCE', 'FULL', 'REFUND'];
const VALID_PAYMENT_METHODS = ['CASH', 'CREDIT_CARD', 'BANK_TRANSFER'];

/**
 * 查詢訂單的付款與退款紀錄。
 */
async function listOrderPayments(orderId) {
  const [orders] = await pool.query('SELECT id, order_no, total_amount, paid_amount, status FROM orders WHERE id = ?', [
    Number(orderId),
  ]);
  if (orders.length === 0) {
    throw createAppError(404, 'ORDER_NOT_FOUND', `找不到訂單 ID: ${orderId}`);
  }

  const [payments] = await pool.query(
    'SELECT * FROM payments WHERE order_id = ? ORDER BY paid_at ASC, id ASC',
    [Number(orderId)]
  );

  return {
    order: {
      ...orders[0],
      total_amount: Number(orders[0].total_amount),
      paid_amount: Number(orders[0].paid_amount),
    },
    payments: payments.map((p) => ({
      ...p,
      amount: Number(p.amount),
    })),
  };
}

/**
 * 記錄付款或退款：
 * - 收款 (DEPOSIT / BALANCE / FULL)：累計至 paid_amount；若待付款訂單已付清全額，依狀態機自動流轉為 PAID。
 * - 退款 (REFUND)：扣減 paid_amount（不可超過已付金額）。
 */
async function recordPayment(orderId, { payment_type = 'FULL', payment_method, amount, note = null }) {
  if (!VALID_PAYMENT_TYPES.includes(payment_type)) {
    throw createAppError(
      400,
      'INVALID_PAYMENT_TYPE',
      `payment_type 必須為 ${VALID_PAYMENT_TYPES.join(', ')}`
    );
  }
  if (!VALID_PAYMENT_METHODS.includes(payment_method)) {
    throw createAppError(
      400,
      'INVALID_PAYMENT_METHOD',
      `payment_method 必須為 ${VALID_PAYMENT_METHODS.join(', ')}`
    );
  }

  const parsedAmount = roundCurrency(amount);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    throw createAppError(400, 'INVALID_AMOUNT', '付款金額 (amount) 必須大於 0');
  }

  return withTransaction(async (conn) => {
    const [orders] = await conn.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [Number(orderId)]);
    if (orders.length === 0) {
      throw createAppError(404, 'ORDER_NOT_FOUND', `找不到訂單 ID: ${orderId}`);
    }

    const order = orders[0];
    const currentPaid = roundCurrency(order.paid_amount);
    const totalAmount = roundCurrency(order.total_amount);

    let paymentStatus = 'COMPLETED';
    let nextPaidAmount;

    if (payment_type === 'REFUND') {
      if (parsedAmount > currentPaid) {
        throw createAppError(
          409,
          'REFUND_EXCEEDS_PAID',
          `退款金額 (${parsedAmount}) 不可超過已付金額 (${currentPaid})`
        );
      }
      paymentStatus = 'REFUNDED';
      nextPaidAmount = roundCurrency(currentPaid - parsedAmount);
      await conn.query('UPDATE orders SET paid_amount = ? WHERE id = ?', [nextPaidAmount, order.id]);
    } else {
      if (order.status === ORDER_STATUS.CANCELLED || order.status === ORDER_STATUS.CHECKED_OUT) {
        throw createAppError(
          409,
          'ORDER_NOT_PAYABLE',
          `訂單目前狀態為 ${order.status}，不可再新增收款`
        );
      }

      nextPaidAmount = roundCurrency(currentPaid + parsedAmount);
      if (nextPaidAmount > totalAmount) {
        throw createAppError(
          400,
          'OVERPAYMENT',
          `累計付款金額 (${nextPaidAmount}) 不可超過訂單總金額 (${totalAmount})`
        );
      }

      // 待付款訂單付清全額時，自動依狀態機流轉至 PAID
      if (order.status === ORDER_STATUS.PENDING_PAYMENT && nextPaidAmount >= totalAmount) {
        assertTransition(order.status, ORDER_STATUS.PAID);
        await conn.query('UPDATE orders SET paid_amount = ?, status = ? WHERE id = ?', [
          nextPaidAmount,
          ORDER_STATUS.PAID,
          order.id,
        ]);
        await conn.query(
          `INSERT INTO order_status_logs (order_id, from_status, to_status, reason)
           VALUES (?, ?, ?, ?)`,
          [order.id, order.status, ORDER_STATUS.PAID, note || '款項已付清']
        );
      } else {
        await conn.query('UPDATE orders SET paid_amount = ? WHERE id = ?', [nextPaidAmount, order.id]);
      }
    }

    const [paymentInsert] = await conn.query(
      `INSERT INTO payments (order_id, payment_type, payment_method, amount, status, note)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [order.id, payment_type, payment_method, parsedAmount, paymentStatus, note]
    );

    const [paymentRows] = await conn.query('SELECT * FROM payments WHERE id = ?', [paymentInsert.insertId]);
    const updatedOrder = await getOrderDetails(conn, order.id);

    return {
      payment: {
        ...paymentRows[0],
        amount: Number(paymentRows[0].amount),
      },
      order: updatedOrder,
    };
  });
}

module.exports = {
  listOrderPayments,
  recordPayment,
};
