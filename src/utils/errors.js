/**
 * 建立帶有 HTTP 狀態碼與錯誤代碼的業務邏輯錯誤物件。
 */
function createAppError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details !== null) {
    err.details = details;
  }
  return err;
}

/**
 * 將 Express 非同步路由包裝為自動轉交給 errorHandler 的 handler。
 */
function asyncHandler(fn) {
  return function wrappedHandler(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

module.exports = {
  createAppError,
  asyncHandler,
};
