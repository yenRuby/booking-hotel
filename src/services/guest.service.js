const { pool } = require('../config/db');
const { createAppError } = require('../utils/errors');

async function listGuests({ search } = {}) {
  let sql = 'SELECT id, full_name, phone, email, national_id, created_at FROM guests';
  const params = [];

  if (search && String(search).trim()) {
    const keyword = `%${String(search).trim()}%`;
    sql += ' WHERE full_name LIKE ? OR phone LIKE ? OR email LIKE ?';
    params.push(keyword, keyword, keyword);
  }

  sql += ' ORDER BY id DESC';
  const [rows] = await pool.query(sql, params);
  return rows;
}

async function createGuest({ full_name, phone, email, national_id = null }) {
  if (!full_name || !phone || !email) {
    throw createAppError(400, 'VALIDATION_ERROR', 'full_name、phone 與 email 為必填欄位');
  }

  const [result] = await pool.query(
    `INSERT INTO guests (full_name, phone, email, national_id)
     VALUES (?, ?, ?, ?)`,
    [
      String(full_name).trim(),
      String(phone).trim(),
      String(email).trim(),
      national_id ? String(national_id).trim() : null,
    ]
  );

  const [rows] = await pool.query('SELECT * FROM guests WHERE id = ?', [result.insertId]);
  return rows[0];
}

module.exports = {
  listGuests,
  createGuest,
};
