require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

async function runSeed() {
  const dbName = process.env.DB_NAME || 'hotel_booking_mvp';
  const seedSql = fs.readFileSync(path.join(__dirname, 'seed.sql'), 'utf8');

  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: dbName,
    ssl: process.env.DB_HOST && process.env.DB_HOST !== '127.0.0.1'
    ? { rejectUnauthorized: true }
    : undefined,
    multipleStatements: true,
  });

  try {
    console.log(`正在清空並重置資料庫 [${dbName}] 的專題展示測試資料...`);
    await conn.query(seedSql);

    const [orders] = await conn.query(
      'SELECT id, order_no, status, check_in_date, check_out_date, total_amount, paid_amount FROM orders ORDER BY id ASC'
    );
    const [rooms] = await conn.query(
      'SELECT room_number, housekeeping_status, is_occupied FROM rooms ORDER BY id ASC'
    );

    console.log('Seed 資料重置完成！');
    console.table(orders);
    console.table(rooms);
  } finally {
    await conn.end();
  }
}

runSeed().catch((err) => {
  console.error('Seed 執行失敗:', err.message);
  process.exit(1);
});
