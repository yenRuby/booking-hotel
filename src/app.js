const path = require('path');
const express = require('express');
const cors = require('cors');
const healthRoutes = require('./routes/health.routes');
const adminRoutes = require('./routes/admin.routes');
const availabilityRoutes = require('./routes/availability.routes');
const roomTypesRoutes = require('./routes/roomTypes.routes');
const ratePlansRoutes = require('./routes/ratePlans.routes');
const roomsRoutes = require('./routes/rooms.routes');
const guestsRoutes = require('./routes/guests.routes');
const ordersRoutes = require('./routes/orders.routes');
const reportsRoutes = require('./routes/reports.routes');
const errorHandler = require('./middlewares/errorHandler');

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use('/api/health', healthRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/availability', availabilityRoutes);
app.use('/api/room-types', roomTypesRoutes);
app.use('/api/rate-plans', ratePlansRoutes);
app.use('/api/rooms', roomsRoutes);
app.use('/api/guests', guestsRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api/reports', reportsRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    code: 'NOT_FOUND',
    message: `找不到 API 路徑：${req.method} ${req.originalUrl}`,
  });
});

// Fallback：使用者直接訪問 /admin 或任何未定義路由時，自動導回根目錄訂房前台
app.get('*', (req, res) => {
  res.redirect('/');
});

app.use(errorHandler);

module.exports = app;
