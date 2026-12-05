const express = require('express');
const { pool } = require('../config/db');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    await pool.query('SELECT 1');
    res.json({ success: true, status: 'ok', database: 'connected' });
  } catch (err) {
    err.statusCode = 503;
    err.code = 'DB_UNAVAILABLE';
    next(err);
  }
});

module.exports = router;
