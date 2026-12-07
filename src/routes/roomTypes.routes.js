const express = require('express');
const { asyncHandler } = require('../utils/errors');
const { requireAdmin } = require('../middlewares/adminAuth');
const roomService = require('../services/room.service');

const router = express.Router();

// GET /api/room-types
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const includeInactive = req.query.include_inactive === 'true';
    const data = await roomService.listRoomTypes({ includeInactive });
    res.json({ success: true, data });
  })
);

// POST /api/room-types
router.post(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const data = await roomService.createRoomType(req.body || {});
    res.status(201).json({ success: true, data });
  })
);

// PUT /api/room-types/:id (Admin only)
router.put(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const data = await roomService.updateRoomType(req.params.id, req.body || {});
    res.json({ success: true, data });
  })
);

module.exports = router;
