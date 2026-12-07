const express = require('express');
const { asyncHandler } = require('../utils/errors');
const { requireAdmin } = require('../middlewares/adminAuth');
const roomService = require('../services/room.service');

const router = express.Router();

// GET /api/rooms (Admin only)
router.get(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { room_type_id, housekeeping_status, is_occupied } = req.query;
    const data = await roomService.listRooms({
      roomTypeId: room_type_id,
      housekeepingStatus: housekeeping_status,
      isOccupied: is_occupied,
    });
    res.json({ success: true, data });
  })
);

// PATCH /api/rooms/:id/housekeeping (Admin only)
router.patch(
  '/:id/housekeeping',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const data = await roomService.updateRoomHousekeeping(req.params.id, req.body || {});
    res.json({ success: true, data });
  })
);

// PUT /api/rooms/:id (Admin only - 更新房型名稱、價格、總間數、描述與方案價格)
router.put(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const data = await roomService.updateRoomType(req.params.id, req.body || {});
    res.json({ success: true, data });
  })
);

module.exports = router;
