const { createAppError } = require('./errors');

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 解析並驗證 YYYY-MM-DD 日期字串，回傳對應的 UTC 午夜毫秒時間戳。
 */
function parseIsoDateUtc(dateStr, fieldName = 'date') {
  if (typeof dateStr !== 'string' || !DATE_REGEX.test(dateStr)) {
    throw createAppError(400, 'INVALID_DATE_FORMAT', `${fieldName} 須為 YYYY-MM-DD 格式`);
  }

  const [year, month, day] = dateStr.split('-').map(Number);
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);

  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw createAppError(400, 'INVALID_DATE', `${fieldName} 不是有效的日期：${dateStr}`);
  }

  return utcMs;
}

/**
 * 驗證入住日與退房日，並回傳住宿晚數與每日住宿日期陣列 [checkIn, checkOut)。
 */
function validateStayDateRange(checkInDate, checkOutDate) {
  const startMs = parseIsoDateUtc(checkInDate, 'check_in_date');
  const endMs = parseIsoDateUtc(checkOutDate, 'check_out_date');

  if (endMs <= startMs) {
    throw createAppError(
      400,
      'INVALID_DATE_RANGE',
      '退房日 (check_out_date) 必須晚於入住日 (check_in_date)'
    );
  }

  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const nights = Math.round((endMs - startMs) / MS_PER_DAY);

  const stayDates = [];
  for (let i = 0; i < nights; i += 1) {
    stayDates.push(new Date(startMs + i * MS_PER_DAY).toISOString().slice(0, 10));
  }

  return { nights, stayDates };
}

/**
 * 將金額四捨五入至小數點後兩位，避免浮點數誤差。
 */
function roundCurrency(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

module.exports = {
  parseIsoDateUtc,
  validateStayDateRange,
  roundCurrency,
};
