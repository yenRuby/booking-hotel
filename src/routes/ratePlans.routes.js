const express = require('express');
const { asyncHandler } = require('../utils/errors');
const { requireAdmin } = require('../middlewares/adminAuth');
const roomService = require('../services/room.service');

const router = express.Router();

// PUT /api/rate-plans/:id (Admin only)
router.put(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const data = await roomService.updateRatePlan(req.params.id, req.body || {});
    res.json({ success: true, data });
  })
);

module.exports = router;
