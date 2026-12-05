const express = require('express');
const { asyncHandler } = require('../utils/errors');
const guestService = require('../services/guest.service');

const router = express.Router();

// GET /api/guests
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const data = await guestService.listGuests({ search: req.query.search });
    res.json({ success: true, data });
  })
);

// POST /api/guests
router.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = await guestService.createGuest(req.body || {});
    res.status(201).json({ success: true, data });
  })
);

module.exports = router;
