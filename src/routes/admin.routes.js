const express = require('express');
const { createAppError } = require('../utils/errors');
const {
  getAdminPassword,
  constantTimeMatch,
  issueAdminToken,
  requireAdmin,
} = require('../middlewares/adminAuth');

const router = express.Router();

// POST /api/admin/login
router.post('/login', (req, res, next) => {
  const { password } = req.body || {};
  if (!password || typeof password !== 'string') {
    return next(createAppError(400, 'VALIDATION_ERROR', '請輸入管理員密碼'));
  }

  if (!constantTimeMatch(password, getAdminPassword())) {
    return next(createAppError(401, 'INVALID_ADMIN_PASSWORD', '管理員密碼錯誤，請重新輸入'));
  }

  const token = issueAdminToken();
  return res.json({
    success: true,
    data: {
      token,
      role: 'admin',
      expires_in_hours: 24,
    },
  });
});

// GET /api/admin/verify
router.get('/verify', requireAdmin, (req, res) => {
  res.json({
    success: true,
    data: {
      valid: true,
      role: req.admin.role,
    },
  });
});

module.exports = router;
