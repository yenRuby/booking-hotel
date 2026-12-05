const express = require('express');
const { asyncHandler, createAppError } = require('../utils/errors');
const roomService = require('../services/room.service');

const router = express.Router();

// GET /api/availability?check_in_date=2026-12-20&check_out_date=2026-12-22&guests=2&quantity=1
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { check_in_date, check_out_date, guests = 1, quantity = 1 } = req.query;
    if (!check_in_date || !check_out_date) {
      throw createAppError(
        400,
        'MISSING_QUERY_PARAMS',
        '請提供 check_in_date 與 check_out_date 查詢參數'
      );
    }

    const result = await roomService.checkAvailability({
      checkInDate: check_in_date,
      checkOutDate: check_out_date,
      guests,
      quantity,
    });

    res.json({ success: true, data: result });
  })
);

module.exports = router;
