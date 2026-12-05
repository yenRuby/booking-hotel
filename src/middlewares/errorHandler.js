function errorHandler(err, req, res, _next) {
  // Express JSON body parse error
  if (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400)) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_JSON',
      message: '請求內容不是有效的 JSON 格式',
    });
  }

  // MySQL trigger error (e.g., trg_orders_status_transition SIGNAL SQLSTATE '45000')
  if (err.sqlState === '45000' || err.code === 'ER_SIGNAL_EXCEPTION') {
    return res.status(409).json({
      success: false,
      code: 'INVALID_STATUS_TRANSITION',
      message: err.sqlMessage || err.message || '資料庫拒絕不合法的狀態流轉',
    });
  }

  if (err.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({
      success: false,
      code: 'DUPLICATE_ENTRY',
      message: '資料重複，違反唯一性限制',
    });
  }

  const statusCode = err.statusCode || 500;
  const payload = {
    success: false,
    code: err.code || 'INTERNAL_ERROR',
    message: err.message || '系統發生未預期錯誤',
  };

  if (err.details) {
    payload.details = err.details;
  }

  return res.status(statusCode).json(payload);
}

module.exports = errorHandler;
