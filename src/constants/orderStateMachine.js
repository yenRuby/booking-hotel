const ORDER_STATUS = Object.freeze({
  PENDING_PAYMENT: 'PENDING_PAYMENT',
  PAID: 'PAID',
  CONFIRMED: 'CONFIRMED',
  CHECKED_IN: 'CHECKED_IN',
  CHECKED_OUT: 'CHECKED_OUT',
  CANCELLED: 'CANCELLED',
});

/**
 * 嚴格訂單狀態機合法流轉表（須與 database/schema.sql Trigger 保持一致）
 */
const ALLOWED_TRANSITIONS = Object.freeze({
  [ORDER_STATUS.PENDING_PAYMENT]: [ORDER_STATUS.PAID, ORDER_STATUS.CANCELLED],
  [ORDER_STATUS.PAID]: [ORDER_STATUS.CONFIRMED, ORDER_STATUS.CANCELLED],
  [ORDER_STATUS.CONFIRMED]: [ORDER_STATUS.CHECKED_IN, ORDER_STATUS.CANCELLED],
  [ORDER_STATUS.CHECKED_IN]: [ORDER_STATUS.CHECKED_OUT],
  [ORDER_STATUS.CHECKED_OUT]: [],
  [ORDER_STATUS.CANCELLED]: [],
});

function canTransition(fromStatus, toStatus) {
  const allowed = ALLOWED_TRANSITIONS[fromStatus];
  return Array.isArray(allowed) && allowed.includes(toStatus);
}

function assertTransition(fromStatus, toStatus) {
  if (!canTransition(fromStatus, toStatus)) {
    const err = new Error(`不合法的訂單狀態流轉：${fromStatus} -> ${toStatus}`);
    err.statusCode = 409;
    err.code = 'INVALID_STATUS_TRANSITION';
    throw err;
  }
}

module.exports = {
  ORDER_STATUS,
  ALLOWED_TRANSITIONS,
  canTransition,
  assertTransition,
};
