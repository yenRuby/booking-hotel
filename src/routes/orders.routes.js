const express = require('express');
const { asyncHandler, createAppError } = require('../utils/errors');
const { requireAdmin } = require('../middlewares/adminAuth');
const orderService = require('../services/order.service');
const paymentService = require('../services/payment.service');
const checkinService = require('../services/checkin.service');

const router = express.Router();

// GET /api/orders
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { status, order_no, phone, keyword, check_in_date } = req.query;
    const data = await orderService.listOrders({
      status,
      orderNo: order_no,
      phone,
      keyword,
      checkInDate: check_in_date,
    });
    res.json({ success: true, data });
  })
);

// POST /api/orders
router.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = await orderService.createOrder(req.body || {});
    res.status(201).json({ success: true, data });
  })
);

// GET /api/orders/:id
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = await orderService.getOrderById(req.params.id);
    res.json({ success: true, data });
  })
);

// PATCH /api/orders/:id/status (Admin only)
router.patch(
  '/:id/status',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { status, reason } = req.body || {};
    if (!status) {
      throw createAppError(400, 'VALIDATION_ERROR', '請提供目標狀態 status');
    }
    const data = await orderService.transitionOrderStatus(req.params.id, { status, reason });
    res.json({ success: true, data });
  })
);

// POST /api/orders/:id/cancel
router.post(
  '/:id/cancel',
  asyncHandler(async (req, res) => {
    const { reason } = req.body || {};
    const data = await orderService.cancelOrder(req.params.id, { reason });
    res.json({ success: true, data });
  })
);

// GET /api/orders/:id/payments
router.get(
  '/:id/payments',
  asyncHandler(async (req, res) => {
    const data = await paymentService.listOrderPayments(req.params.id);
    res.json({ success: true, data });
  })
);

// POST /api/orders/:id/payments (Admin only)
router.post(
  '/:id/payments',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const data = await paymentService.recordPayment(req.params.id, req.body || {});
    res.status(201).json({ success: true, data });
  })
);

// POST /api/orders/:id/check-in (Admin only)
router.post(
  '/:id/check-in',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const data = await checkinService.checkInOrder(req.params.id, req.body || {});
    res.json({ success: true, data });
  })
);

// POST /api/orders/:id/check-out (Admin only)
router.post(
  '/:id/check-out',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const data = await checkinService.checkOutOrder(req.params.id, req.body || {});
    res.json({ success: true, data });
  })
);

module.exports = router;
