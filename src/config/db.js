const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'hotel_booking_mvp',
  ssl: process.env.DB_HOST && process.env.DB_HOST !== '127.0.0.1'
  ? { rejectUnauthorized: true }
  : undefined,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  dateStrings: true,
});

/**
 * 在單一資料庫交易中執行回呼，發生錯誤自動 ROLLBACK。
 * 供訂房鎖定庫存、付款、入住分房、退房與取消等原子操作使用。
 */
async function withTransaction(callback) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await callback(connection);
    await connection.commit();
    return result;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

module.exports = {
  pool,
  withTransaction,
};
