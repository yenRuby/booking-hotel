const express = require('express');
const { asyncHandler } = require('../utils/errors');
const { requireAdmin } = require('../middlewares/adminAuth');
const reportService = require('../services/report.service');

const router = express.Router();

// GET /api/reports/occupancy?start_date=2026-12-01&end_date=2026-12-30 (Admin only)
router.get(
  '/occupancy',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { start_date, end_date } = req.query;
    const data = await reportService.getDailyOccupancyReport({ start_date, end_date });
    res.json({ success: true, data });
  })
);

// GET /api/reports/revenue?year=2026 (Admin only)
router.get(
  '/revenue',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { year, start_month, end_month } = req.query;
    const data = await reportService.getMonthlyRevenueReport({ year, start_month, end_month });
    res.json({ success: true, data });
  })
);

module.exports = router;
