const ADMIN_TOKEN_KEY = 'hotel_admin_token';

const STATUS_META = {
  PENDING_PAYMENT: { label: '待付款', cls: 'badge-pending' },
  PAID: { label: '已付款', cls: 'badge-paid' },
  CONFIRMED: { label: '已確認', cls: 'badge-confirmed' },
  CHECKED_IN: { label: '已入住', cls: 'badge-checked-in' },
  CHECKED_OUT: { label: '已退房', cls: 'badge-checked-out' },
  CANCELLED: { label: '已取消', cls: 'badge-cancelled' },
};

const HOUSEKEEPING_META = {
  CLEAN: { label: '乾淨 CLEAN', cls: 'badge-clean', cardCls: 'is-clean' },
  DIRTY: { label: '待清潔 DIRTY', cls: 'badge-dirty', cardCls: 'is-dirty' },
  MAINTENANCE: { label: '維修中 MAINTENANCE', cls: 'badge-maintenance', cardCls: 'is-maintenance' },
};

const PAYMENT_TYPE_LABEL = {
  DEPOSIT: '訂金',
  BALANCE: '尾款',
  FULL: '全額',
  REFUND: '退款',
};

const PAYMENT_METHOD_LABEL = {
  CASH: '現金',
  CREDIT_CARD: '信用卡',
  BANK_TRANSFER: '銀行轉帳',
};

const GUEST_TABS = ['booking', 'my-orders'];
const ADMIN_TABS = ['orders', 'frontdesk', 'room-management', 'reports'];

const state = {
  isAdmin: false,
  adminToken: localStorage.getItem(ADMIN_TOKEN_KEY) || '',
  activeTab: 'booking',
  availability: null,
  selectedBooking: null,
  guestOrders: [],
  orders: [],
  orderStatusFilter: '',
  orderNoFilter: '',
  frontdeskOrders: [],
  frontdeskFilter: 'ALL',
  rooms: [],
  roomFilter: 'ALL',
  roomTypes: [],
};

function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(num) {
  return `NT$ ${Number(num || 0).toLocaleString('zh-TW', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

async function apiFetch(url, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (state.adminToken) {
    headers.Authorization = `Bearer ${state.adminToken}`;
  }

  const res = await fetch(url, { ...options, headers });
  const payload = await res.json().catch(() => ({}));

  if (res.status === 401 && payload.code === 'ADMIN_UNAUTHORIZED') {
    logoutAdmin({ silent: true });
    showToast('管理員登入已失效，請重新登入', 'error');
    openModal('admin-login-modal');
    throw new Error(payload.message || '需要管理員權限');
  }

  if (!res.ok || payload.success === false) {
    throw new Error(payload.message || `請求失敗 (${res.status})`);
  }
  return payload.data !== undefined ? payload.data : payload;
}

function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

function renderStatusBadge(status) {
  const meta = STATUS_META[status] || { label: status, cls: 'badge-checked-out' };
  return `<span class="badge ${meta.cls}">${escapeHtml(meta.label)}</span>`;
}

function formatOrderItemsSummary(items) {
  if (!Array.isArray(items) || items.length === 0) return '-';
  return items
    .map(
      (i) =>
        `<div>${escapeHtml(i.room_type_name_snapshot)} × ${i.quantity} <span class="muted small">(${escapeHtml(i.rate_plan_name_snapshot)})</span></div>`
    )
    .join('');
}

/* ==================== 雙視角模式切換與權限控制 ==================== */

function applyRoleUi() {
  const guestNav = document.getElementById('guest-nav');
  const adminNav = document.getElementById('admin-nav');
  const loginBtn = document.getElementById('btn-open-admin-login');
  const sessionGroup = document.getElementById('admin-session-group');
  const subtitle = document.getElementById('mode-subtitle');

  if (state.isAdmin) {
    guestNav.classList.add('hidden');
    adminNav.classList.remove('hidden');
    loginBtn.classList.add('hidden');
    sessionGroup.classList.remove('hidden');
    subtitle.textContent = '櫃檯管理後台 · Staff Console';

    if (!ADMIN_TABS.includes(state.activeTab)) {
      switchTab('orders');
    }
  } else {
    guestNav.classList.remove('hidden');
    adminNav.classList.add('hidden');
    loginBtn.classList.remove('hidden');
    sessionGroup.classList.add('hidden');
    subtitle.textContent = '旅客線上訂房前台 · Guest Portal';

    if (!GUEST_TABS.includes(state.activeTab)) {
      switchTab('booking');
    }
  }
}

function switchTab(tabName) {
  if (ADMIN_TABS.includes(tabName) && !state.isAdmin) {
    openModal('admin-login-modal');
    return;
  }

  state.activeTab = tabName;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });

  if (tabName === 'booking') {
    searchAvailability();
  } else if (tabName === 'orders') {
    loadOrders();
  } else if (tabName === 'frontdesk') {
    loadFrontdeskData();
  } else if (tabName === 'room-management') {
    loadRoomTypesManagement();
  } else if (tabName === 'reports') {
    loadReports();
  }
}

async function restoreAdminSession() {
  if (!state.adminToken) {
    state.isAdmin = false;
    applyRoleUi();
    return;
  }

  try {
    const res = await fetch('/api/admin/verify', {
      headers: { Authorization: `Bearer ${state.adminToken}` },
    });
    if (res.ok) {
      state.isAdmin = true;
    } else {
      state.isAdmin = false;
      state.adminToken = '';
      localStorage.removeItem(ADMIN_TOKEN_KEY);
    }
  } catch {
    state.isAdmin = false;
  }
  applyRoleUi();
}

async function submitAdminLogin(e) {
  e.preventDefault();
  const passwordInput = document.getElementById('admin-password-input');
  const submitBtn = document.getElementById('btn-submit-admin-login');
  submitBtn.disabled = true;
  submitBtn.textContent = '驗證中...';

  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: passwordInput.value }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload.data?.token) {
      throw new Error(payload.message || '管理員密碼錯誤');
    }

    state.adminToken = payload.data.token;
    state.isAdmin = true;
    localStorage.setItem(ADMIN_TOKEN_KEY, state.adminToken);
    passwordInput.value = '';
    closeModal('admin-login-modal');
    applyRoleUi();
    showToast('已登入櫃檯管理後台', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = '登入後台';
  }
}

function logoutAdmin({ silent = false } = {}) {
  state.isAdmin = false;
  state.adminToken = '';
  localStorage.removeItem(ADMIN_TOKEN_KEY);
  applyRoleUi();
  if (!silent) {
    showToast('已登出管理後台，返回旅客前台', 'info');
  }
}

async function checkHealth() {
  const pill = document.getElementById('health-pill');
  const text = document.getElementById('health-text');
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    if (res.ok && data.database === 'connected') {
      pill.className = 'health-pill ok';
      text.textContent = 'API · MySQL 已連線';
    } else {
      throw new Error();
    }
  } catch {
    pill.className = 'health-pill err';
    text.textContent = '資料庫連線異常';
  }
}

/* ==================== 前台分頁一：旅客線上訂房 ==================== */

async function searchAvailability(e) {
  if (e) e.preventDefault();
  const checkIn = document.getElementById('search-check-in').value;
  const checkOut = document.getElementById('search-check-out').value;
  const guests = document.getElementById('search-guests').value;
  const quantity = document.getElementById('search-quantity').value;

  const listEl = document.getElementById('availability-results');
  const summaryEl = document.getElementById('avail-summary-text');
  listEl.innerHTML = '<div class="empty-state">正在查詢即時庫存...</div>';

  try {
    const params = new URLSearchParams({
      check_in_date: checkIn,
      check_out_date: checkOut,
      guests,
      quantity,
    });
    const data = await apiFetch(`/api/availability?${params.toString()}`);
    state.availability = data;
    state.selectedBooking = null;
    renderSelectedPlan();

    summaryEl.textContent = `${data.check_in_date} ~ ${data.check_out_date}（${data.nights} 晚，${data.guests} 人，需求 ${data.quantity} 間）`;

    if (data.available_room_types.length === 0) {
      listEl.innerHTML =
        '<div class="empty-state">此日期區間或人數條件目前無可訂空房，請調整日期（開放區間為 2026-12-01 ~ 2026-12-31）或人數後再試。</div>';
      return;
    }

    listEl.innerHTML = data.available_room_types
      .map((rt) => {
        const plansHtml = rt.rate_plans
          .map(
            (plan) => `
            <div class="rate-plan-row" data-rt-id="${rt.room_type_id}" data-plan-id="${plan.id}">
              <div class="rate-plan-info">
                <div class="rate-plan-name">
                  ${escapeHtml(plan.name)}
                  <span class="badge ${plan.includes_breakfast ? 'badge-clean' : 'badge-checked-out'}">
                    ${plan.includes_breakfast ? '含早餐' : '不含早餐'}
                  </span>
                </div>
                <div class="muted small">每晚 ${formatMoney(plan.price_per_night)} × ${data.nights} 晚 × ${data.quantity} 間</div>
              </div>
              <div class="rate-plan-price-wrap">
                <div class="price-col">
                  <div class="price-main">${formatMoney(plan.estimated_total)}</div>
                  <div class="price-sub">預估總價</div>
                </div>
                <button
                  type="button"
                  class="btn btn-primary btn-sm btn-select-plan"
                  data-rt-id="${rt.room_type_id}"
                  data-plan-id="${plan.id}"
                >
                  選擇預訂
                </button>
              </div>
            </div>
          `
          )
          .join('');

        return `
          <article class="room-type-card">
            <div class="room-type-top">
              <div>
                <div class="room-type-title">
                  <h3>${escapeHtml(rt.name)}</h3>
                  <span class="code-tag">${escapeHtml(rt.code)}</span>
                  <span class="muted small">最多可住 ${rt.max_occupancy} 人</span>
                </div>
                <p class="muted small" style="margin:6px 0 0">${escapeHtml(rt.description || '')}</p>
              </div>
              <span class="stock-badge">剩餘可訂 ${rt.available_rooms} 間</span>
            </div>
            <div class="rate-plans-list">${plansHtml}</div>
          </article>
        `;
      })
      .join('');
  } catch (err) {
    listEl.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    showToast(err.message, 'error');
  }
}

function selectRatePlan(roomTypeId, ratePlanId) {
  if (!state.availability) return;
  const rt = state.availability.available_room_types.find((r) => r.room_type_id === roomTypeId);
  if (!rt) return;
  const plan = rt.rate_plans.find((p) => p.id === ratePlanId);
  if (!plan) return;

  state.selectedBooking = {
    check_in_date: state.availability.check_in_date,
    check_out_date: state.availability.check_out_date,
    nights: state.availability.nights,
    quantity: state.availability.quantity,
    roomType: rt,
    ratePlan: plan,
  };

  document.querySelectorAll('.rate-plan-row').forEach((row) => {
    const matched =
      Number(row.dataset.rtId) === roomTypeId && Number(row.dataset.planId) === ratePlanId;
    row.classList.toggle('selected', matched);
  });

  renderSelectedPlan();

  if (window.innerWidth <= 980) {
    const panel = document.getElementById('checkout-panel');
    if (panel) {
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
}

function renderSelectedPlan() {
  const box = document.getElementById('selected-plan-box');
  const submitBtn = document.getElementById('btn-submit-order');

  if (!state.selectedBooking) {
    box.className = 'selected-plan-empty';
    box.innerHTML = '請先從左側選擇欲預訂的房型與房價方案。';
    submitBtn.disabled = true;
    return;
  }

  const sel = state.selectedBooking;
  box.className = 'selected-plan-box';
  box.innerHTML = `
    <div class="summary-line"><span>房型 / 方案</span><strong>${escapeHtml(sel.roomType.name)} · ${escapeHtml(sel.ratePlan.name)}</strong></div>
    <div class="summary-line"><span>入住 ~ 退房</span><span>${escapeHtml(sel.check_in_date)} ~ ${escapeHtml(sel.check_out_date)}（${sel.nights} 晚）</span></div>
    <div class="summary-line"><span>間數 / 每晚快照單價</span><span>${sel.quantity} 間 × ${formatMoney(sel.ratePlan.price_per_night)}</span></div>
    <div class="summary-total"><span>訂單應付總額</span><span>${formatMoney(sel.ratePlan.estimated_total)}</span></div>
  `;
  submitBtn.disabled = false;
}

async function submitCreateOrder(e) {
  e.preventDefault();
  if (!state.selectedBooking) {
    showToast('請先選擇房型與房價方案', 'error');
    return;
  }

  const sel = state.selectedBooking;
  const payload = {
    guest: {
      full_name: document.getElementById('guest-name').value.trim(),
      phone: document.getElementById('guest-phone').value.trim(),
      email: document.getElementById('guest-email').value.trim(),
    },
    check_in_date: sel.check_in_date,
    check_out_date: sel.check_out_date,
    items: [
      {
        room_type_id: sel.roomType.room_type_id,
        rate_plan_id: sel.ratePlan.id,
        quantity: sel.quantity,
      },
    ],
    notes: document.getElementById('order-notes').value.trim() || null,
  };

  const btn = document.getElementById('btn-submit-order');
  btn.disabled = true;
  btn.textContent = '建單鎖定庫存中...';

  try {
    const order = await apiFetch('/api/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    const banner = document.getElementById('booking-success-banner');
    banner.classList.remove('hidden');
    banner.innerHTML = `
      <div>
        <strong>訂房成功！訂單編號：${escapeHtml(order.order_no)}</strong>
        <div class="small muted">
          狀態：待付款 (PENDING_PAYMENT) · 總金額：${formatMoney(order.total_amount)} · 庫存與價格快照已寫入
        </div>
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="btn-goto-my-orders">
        前往查詢此訂單
      </button>
    `;
    document.getElementById('btn-goto-my-orders').addEventListener('click', () => {
      document.getElementById('guest-order-query').value = order.order_no;
      switchTab('my-orders');
      searchGuestOrders();
    });

    document.getElementById('create-order-form').reset();
    showToast(`訂單 ${order.order_no} 建立成功！`, 'success');
    await searchAvailability();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = !state.selectedBooking;
    btn.textContent = '確認送出訂房訂單';
  }
}

/* ==================== 前台分頁二：我的訂單查詢 ==================== */

async function searchGuestOrders(e) {
  if (e) e.preventDefault();
  const query = document.getElementById('guest-order-query').value.trim();
  const tbody = document.getElementById('guest-orders-body');
  const cardsEl = document.getElementById('guest-orders-cards');

  if (!query) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">請輸入訂單編號或手機號碼。</td></tr>';
    cardsEl.innerHTML = '<div class="card empty-state">請輸入訂單編號或手機號碼。</div>';
    return;
  }

  tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">查詢訂單中...</td></tr>';
  cardsEl.innerHTML = '<div class="card empty-state">查詢訂單中...</div>';

  try {
    const orders = await apiFetch(`/api/orders?keyword=${encodeURIComponent(query)}`);
    state.guestOrders = orders;

    if (orders.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="7" class="empty-cell">查無相符的訂房紀錄，請確認訂單編號或手機號碼是否正確。</td></tr>';
      cardsEl.innerHTML =
        '<div class="card empty-state">查無相符的訂房紀錄，請確認訂單編號或手機號碼是否正確。</div>';
      return;
    }

    tbody.innerHTML = orders
      .map((o) => {
        const canCancel = ['PENDING_PAYMENT', 'PAID', 'CONFIRMED'].includes(o.status);
        return `
          <tr>
            <td class="col-order-no"><strong>${escapeHtml(o.order_no)}</strong></td>
            <td class="col-guest">
              <div>${escapeHtml(o.guest_name)}</div>
              <div class="muted small">${escapeHtml(o.guest_phone)}</div>
            </td>
            <td class="col-items">${formatOrderItemsSummary(o.items)}</td>
            <td class="col-dates">
              <div>${escapeHtml(o.check_in_date)} ~ ${escapeHtml(o.check_out_date)}</div>
              <div class="muted small">共 ${o.nights} 晚</div>
            </td>
            <td class="num col-amount">
              <div><strong>${formatMoney(o.total_amount)}</strong></div>
              <div class="muted small">已付 ${formatMoney(o.paid_amount)}</div>
            </td>
            <td class="col-status">${renderStatusBadge(o.status)}</td>
            <td class="actions-col">
              <div class="action-group">
                <button type="button" class="btn btn-secondary btn-sm btn-order-detail" data-id="${o.id}">明細</button>
                ${
                  canCancel
                    ? `<button type="button" class="btn btn-outline-danger btn-sm btn-guest-cancel" data-id="${o.id}">申請取消</button>`
                    : ''
                }
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    cardsEl.innerHTML = orders
      .map((o) => {
        const canCancel = ['PENDING_PAYMENT', 'PAID', 'CONFIRMED'].includes(o.status);
        return `
          <article class="guest-order-card">
            <div class="guest-order-card-head">
              <span class="guest-order-card-no">${escapeHtml(o.order_no)}</span>
              ${renderStatusBadge(o.status)}
            </div>
            <div class="guest-order-card-rows">
              <div class="guest-order-kv">
                <span class="guest-order-kv-label">旅客</span>
                <span class="guest-order-kv-val">${escapeHtml(o.guest_name)} (${escapeHtml(o.guest_phone)})</span>
              </div>
              <div class="guest-order-kv">
                <span class="guest-order-kv-label">訂購房型</span>
                <span class="guest-order-kv-val">${formatOrderItemsSummary(o.items)}</span>
              </div>
              <div class="guest-order-kv">
                <span class="guest-order-kv-label">入住 / 退房</span>
                <span class="guest-order-kv-val">${escapeHtml(o.check_in_date)} ~ ${escapeHtml(o.check_out_date)}（${o.nights} 晚）</span>
              </div>
              <div class="guest-order-kv">
                <span class="guest-order-kv-label">金額明細</span>
                <span class="guest-order-kv-val">
                  <strong>${formatMoney(o.total_amount)}</strong>
                  <span class="muted small">（已付 ${formatMoney(o.paid_amount)}）</span>
                </span>
              </div>
            </div>
            <div class="guest-order-card-actions">
              <button type="button" class="btn btn-secondary btn-order-detail" data-id="${o.id}">查看明細</button>
              ${
                canCancel
                  ? `<button type="button" class="btn btn-outline-danger btn-guest-cancel" data-id="${o.id}">申請取消</button>`
                  : ''
              }
            </div>
          </article>
        `;
      })
      .join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">${escapeHtml(err.message)}</td></tr>`;
    cardsEl.innerHTML = `<div class="card empty-state">${escapeHtml(err.message)}</div>`;
    showToast(err.message, 'error');
  }
}

/* ==================== 後台分頁一：訂單與付款管理 ==================== */

async function loadOrders() {
  const tbody = document.getElementById('orders-table-body');
  tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">載入訂單中...</td></tr>';

  try {
    const params = new URLSearchParams();
    if (state.orderStatusFilter) params.set('status', state.orderStatusFilter);
    if (state.orderNoFilter) params.set('keyword', state.orderNoFilter);

    const qs = params.toString();
    const orders = await apiFetch(`/api/orders${qs ? `?${qs}` : ''}`);
    state.orders = orders;

    if (orders.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">查無符合條件的訂單資料。</td></tr>';
      return;
    }

    tbody.innerHTML = orders
      .map((o) => {
        const remaining = Math.max(0, o.total_amount - o.paid_amount);
        const canPay =
          ['PENDING_PAYMENT', 'PAID', 'CONFIRMED'].includes(o.status) && remaining > 0;
        const canConfirm = o.status === 'PAID';
        const canCancel = ['PENDING_PAYMENT', 'PAID', 'CONFIRMED'].includes(o.status);

        return `
          <tr>
            <td class="col-order-no">
              <strong>${escapeHtml(o.order_no)}</strong>
              <div class="muted small">ID #${o.id}</div>
            </td>
            <td class="col-guest">
              <div>${escapeHtml(o.guest_name)}</div>
              <div class="muted small">${escapeHtml(o.guest_phone)}</div>
            </td>
            <td class="col-items">${formatOrderItemsSummary(o.items)}</td>
            <td class="col-dates">
              <div>${escapeHtml(o.check_in_date)} ~ ${escapeHtml(o.check_out_date)}</div>
              <div class="muted small">共 ${o.nights} 晚</div>
            </td>
            <td class="num col-amount">
              <div><strong>${formatMoney(o.total_amount)}</strong></div>
              <div class="muted small">已付 ${formatMoney(o.paid_amount)}</div>
            </td>
            <td class="col-status">${renderStatusBadge(o.status)}</td>
            <td class="actions-col">
              <div class="action-group">
                <button type="button" class="btn btn-secondary btn-sm btn-order-detail" data-id="${o.id}">明細</button>
                ${
                  canPay
                    ? `<button type="button" class="btn btn-primary btn-sm btn-open-pay" data-id="${o.id}">登記付款</button>`
                    : ''
                }
                ${
                  canConfirm
                    ? `<button type="button" class="btn btn-success btn-sm btn-confirm-order" data-id="${o.id}">確認訂單</button>`
                    : ''
                }
                ${
                  canCancel
                    ? `<button type="button" class="btn btn-outline-danger btn-sm btn-open-cancel" data-id="${o.id}">取消</button>`
                    : ''
                }
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">${escapeHtml(err.message)}</td></tr>`;
    showToast(err.message, 'error');
  }
}

function openPaymentModal(orderId) {
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) return;
  const remaining = Math.max(0, Math.round((order.total_amount - order.paid_amount) * 100) / 100);

  document.getElementById('pay-order-id').value = order.id;
  document.getElementById('pay-order-summary').innerHTML = `
    <strong>${escapeHtml(order.order_no)}</strong>（${escapeHtml(order.guest_name)}）<br/>
    訂單總額：${formatMoney(order.total_amount)} · 已付：${formatMoney(order.paid_amount)} · 尚欠：<strong>${formatMoney(remaining)}</strong>
  `;

  const typeSelect = document.getElementById('pay-type');
  typeSelect.value = order.paid_amount > 0 && remaining > 0 ? 'BALANCE' : 'FULL';
  document.getElementById('pay-amount').value = remaining > 0 ? remaining : order.paid_amount;
  document.getElementById('pay-note').value = '';
  openModal('payment-modal');
}

async function submitPayment(e) {
  e.preventDefault();
  const orderId = document.getElementById('pay-order-id').value;
  const payload = {
    payment_type: document.getElementById('pay-type').value,
    payment_method: document.getElementById('pay-method').value,
    amount: Number(document.getElementById('pay-amount').value),
    note: document.getElementById('pay-note').value.trim() || null,
  };

  try {
    const res = await apiFetch(`/api/orders/${orderId}/payments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    closeModal('payment-modal');
    showToast(
      `付款登記完成！訂單 ${res.order.order_no} 目前狀態：${STATUS_META[res.order.status]?.label || res.order.status}`,
      'success'
    );
    await loadOrders();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function confirmOrder(orderId) {
  try {
    const updated = await apiFetch(`/api/orders/${orderId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'CONFIRMED', reason: '櫃檯確認訂單' }),
    });
    showToast(`訂單 ${updated.order_no} 已確認，可至櫃檯看板辦理入住`, 'success');
    await loadOrders();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openCancelModal(orderId, sourceList = state.orders) {
  const order = sourceList.find((o) => o.id === orderId);
  if (!order) return;
  document.getElementById('cancel-order-id').value = order.id;
  document.getElementById('cancel-order-text').textContent =
    `確定要取消訂單 ${order.order_no}（${order.guest_name}，${order.check_in_date} ~ ${order.check_out_date}）嗎？取消後將同步釋放該區間每日房型庫存。`;
  openModal('cancel-modal');
}

async function submitCancelOrder(e) {
  e.preventDefault();
  const orderId = document.getElementById('cancel-order-id').value;
  const reason = document.getElementById('cancel-reason').value.trim() || '取消訂單';

  try {
    const updated = await apiFetch(`/api/orders/${orderId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    closeModal('cancel-modal');
    showToast(`訂單 ${updated.order_no} 已取消並釋放對應庫存`, 'success');
    if (state.activeTab === 'orders') {
      await loadOrders();
    } else if (state.activeTab === 'my-orders') {
      await searchGuestOrders();
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function openOrderDetailModal(orderId) {
  const contentEl = document.getElementById('order-detail-content');
  contentEl.innerHTML = '<div class="empty-state">讀取明細中...</div>';
  openModal('order-detail-modal');

  try {
    const o = await apiFetch(`/api/orders/${orderId}`);
    contentEl.innerHTML = `
      <div class="info-strip detail-section">
        <strong>${escapeHtml(o.order_no)}</strong> · ${renderStatusBadge(o.status)}<br/>
        旅客：${escapeHtml(o.guest.full_name)}（${escapeHtml(o.guest.phone)} / ${escapeHtml(o.guest.email)}）<br/>
        日期：${escapeHtml(o.check_in_date)} ~ ${escapeHtml(o.check_out_date)}（${o.nights} 晚） · 應付 ${formatMoney(o.total_amount)} · 已付 ${formatMoney(o.paid_amount)}
      </div>

      <div class="detail-section">
        <h4>訂購明細（下訂價格快照）</h4>
        <div class="table-wrap">
          <table class="data-table compact">
            <thead><tr><th>房型</th><th>方案</th><th class="num">單價快照</th><th class="num">間數</th><th class="num">小計</th></tr></thead>
            <tbody>
              ${o.items
                .map(
                  (i) => `
                <tr>
                  <td>${escapeHtml(i.room_type_name_snapshot)}</td>
                  <td>${escapeHtml(i.rate_plan_name_snapshot)} ${i.includes_breakfast_snapshot ? '(含早)' : ''}</td>
                  <td class="num">${formatMoney(i.unit_price_snapshot)}</td>
                  <td class="num">${i.quantity}</td>
                  <td class="num">${formatMoney(i.subtotal)}</td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="detail-section">
        <h4>付款紀錄</h4>
        ${
          o.payments.length === 0
            ? '<p class="muted small">尚無付款紀錄</p>'
            : `<div class="table-wrap"><table class="data-table compact">
                <thead><tr><th>時間</th><th>類型</th><th>方式</th><th class="num">金額</th><th>備註</th></tr></thead>
                <tbody>
                  ${o.payments
                    .map(
                      (p) => `
                    <tr>
                      <td>${escapeHtml(p.paid_at)}</td>
                      <td>${escapeHtml(PAYMENT_TYPE_LABEL[p.payment_type] || p.payment_type)}</td>
                      <td>${escapeHtml(PAYMENT_METHOD_LABEL[p.payment_method] || p.payment_method)}</td>
                      <td class="num">${formatMoney(p.amount)}</td>
                      <td>${escapeHtml(p.note || '-')}</td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table></div>`
        }
      </div>

      <div class="detail-section">
        <h4>入住分配房號紀錄</h4>
        ${
          o.check_in_records.length === 0
            ? '<p class="muted small">尚未分配實體房間</p>'
            : `<div class="table-wrap"><table class="data-table compact">
                <thead><tr><th>房號</th><th>入住人</th><th>入住時間</th><th>退房時間</th><th>狀態</th></tr></thead>
                <tbody>
                  ${o.check_in_records
                    .map(
                      (c) => `
                    <tr>
                      <td><strong>${escapeHtml(c.room_number)}</strong> (${c.floor}F)</td>
                      <td>${escapeHtml(c.guest_name)}</td>
                      <td>${escapeHtml(c.checked_in_at)}</td>
                      <td>${escapeHtml(c.checked_out_at || '-')}</td>
                      <td>${escapeHtml(c.status)}</td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table></div>`
        }
      </div>

      <div class="detail-section">
        <h4>狀態流轉日誌</h4>
        <div class="table-wrap">
          <table class="data-table compact">
            <thead><tr><th>時間</th><th>原狀態</th><th>目標狀態</th><th>說明</th></tr></thead>
            <tbody>
              ${o.status_logs
                .map(
                  (l) => `
                <tr>
                  <td>${escapeHtml(l.changed_at)}</td>
                  <td>${l.from_status ? renderStatusBadge(l.from_status) : '-'}</td>
                  <td>${renderStatusBadge(l.to_status)}</td>
                  <td>${escapeHtml(l.reason || '-')}</td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    contentEl.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

/* ==================== 後台分頁二：櫃檯入住退房與房務看板 ==================== */

async function loadFrontdeskData() {
  try {
    const [confirmed, checkedIn, rooms] = await Promise.all([
      apiFetch('/api/orders?status=CONFIRMED'),
      apiFetch('/api/orders?status=CHECKED_IN'),
      apiFetch('/api/rooms'),
    ]);

    state.frontdeskOrders = [...checkedIn, ...confirmed];
    state.rooms = rooms;

    renderFrontdeskKpis(confirmed.length, checkedIn.length, rooms);
    renderFrontdeskOrders();
    renderRoomsGrid();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderFrontdeskKpis(confirmedCount, checkedInCount, rooms) {
  const cleanAvailable = rooms.filter(
    (r) => r.housekeeping_status === 'CLEAN' && !r.is_occupied
  ).length;
  const dirtyCount = rooms.filter((r) => r.housekeeping_status === 'DIRTY').length;
  const occupiedCount = rooms.filter((r) => r.is_occupied).length;

  document.getElementById('frontdesk-kpis').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">待入住訂單 (已確認)</div>
      <div class="kpi-value">${confirmedCount}</div>
      <div class="kpi-sub">可一鍵自動分配乾淨房</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">目前入住中訂單</div>
      <div class="kpi-value">${checkedInCount}</div>
      <div class="kpi-sub">佔用實體房 ${occupiedCount} 間</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">乾淨可入住空房 (CLEAN)</div>
      <div class="kpi-value" style="color:var(--success)">${cleanAvailable}</div>
      <div class="kpi-sub">總實體房間 ${rooms.length} 間</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">待清潔房間 (DIRTY)</div>
      <div class="kpi-value" style="color:var(--warn)">${dirtyCount}</div>
      <div class="kpi-sub">退房後自動轉為待清潔</div>
    </div>
  `;
}

function renderFrontdeskOrders() {
  const tbody = document.getElementById('frontdesk-orders-body');
  const filtered = state.frontdeskOrders.filter((o) => {
    if (state.frontdeskFilter === 'ALL') return true;
    return o.status === state.frontdeskFilter;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">目前無符合條件的待入住或入住中訂單。</td></tr>';
    return;
  }

  tbody.innerHTML = filtered
    .map((o) => {
      const roomBadges =
        o.assigned_rooms && o.assigned_rooms.length > 0
          ? o.assigned_rooms
              .map((r) => `<span class="code-tag">${escapeHtml(r.room_number)}</span>`)
              .join(' ')
          : '<span class="muted small">尚未配房</span>';

      const actionBtn =
        o.status === 'CONFIRMED'
          ? `<button type="button" class="btn btn-primary btn-sm btn-check-in" data-id="${o.id}">辦理入住（自動配房）</button>`
          : `<button type="button" class="btn btn-accent btn-sm btn-check-out" data-id="${o.id}">辦理退房</button>`;

      return `
        <tr>
          <td class="col-order-no"><strong>${escapeHtml(o.order_no)}</strong></td>
          <td class="col-guest">
            <div>${escapeHtml(o.guest_name)}</div>
            <div class="muted small">${escapeHtml(o.guest_phone)}</div>
          </td>
          <td class="col-items">${formatOrderItemsSummary(o.items)}</td>
          <td class="col-dates">${escapeHtml(o.check_in_date)} ~ ${escapeHtml(o.check_out_date)}</td>
          <td class="col-room-no">${roomBadges}</td>
          <td class="col-status">${renderStatusBadge(o.status)}</td>
          <td class="actions-col">${actionBtn}</td>
        </tr>
      `;
    })
    .join('');
}

function renderRoomsGrid() {
  const grid = document.getElementById('rooms-grid');
  const filtered = state.rooms.filter((r) => {
    if (state.roomFilter === 'ALL') return true;
    if (state.roomFilter === 'OCCUPIED') return r.is_occupied;
    return r.housekeeping_status === state.roomFilter;
  });

  if (filtered.length === 0) {
    grid.innerHTML = '<div class="empty-state">無符合條件的房間。</div>';
    return;
  }

  grid.innerHTML = filtered
    .map((r) => {
      const hkMeta = HOUSEKEEPING_META[r.housekeeping_status] || {
        label: r.housekeeping_status,
        cls: '',
        cardCls: '',
      };
      const cardTopCls = r.is_occupied ? 'is-occupied' : hkMeta.cardCls;

      return `
        <div class="room-card ${cardTopCls}">
          <div class="room-card-top">
            <span class="room-number">${escapeHtml(r.room_number)}</span>
            <span class="badge ${r.is_occupied ? 'badge-checked-in' : 'badge-checked-out'}">
              ${r.is_occupied ? '入住中' : '空房'}
            </span>
          </div>
          <div class="room-meta">
            ${r.floor} 樓 · ${escapeHtml(r.room_type_name)} (${escapeHtml(r.room_type_code)})
          </div>
          <div>
            <span class="badge ${hkMeta.cls}">${escapeHtml(hkMeta.label)}</span>
          </div>
          <div class="room-card-actions">
            ${
              r.housekeeping_status !== 'CLEAN'
                ? `<button type="button" class="btn btn-success btn-sm btn-hk-update" data-room-id="${r.id}" data-status="CLEAN">標記為乾淨</button>`
                : ''
            }
            ${
              !r.is_occupied && r.housekeeping_status === 'CLEAN'
                ? `<button type="button" class="btn btn-secondary btn-sm btn-hk-update" data-room-id="${r.id}" data-status="MAINTENANCE">設為維修</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');
}

async function handleCheckIn(orderId) {
  try {
    const updated = await apiFetch(`/api/orders/${orderId}/check-in`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    const assignedNums = (updated.check_in_records || []).map((c) => c.room_number).join(', ');
    showToast(`訂單 ${updated.order_no} 入住完成！已分配乾淨房號：${assignedNums}`, 'success');
    await loadFrontdeskData();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleCheckOut(orderId) {
  try {
    const updated = await apiFetch(`/api/orders/${orderId}/check-out`, {
      method: 'POST',
      body: JSON.stringify({ reason: '櫃檯辦理退房' }),
    });
    showToast(`訂單 ${updated.order_no} 已辦理退房，房間已釋放並設為「待清潔 (DIRTY)」`, 'success');
    await loadFrontdeskData();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleHousekeepingUpdate(roomId, status) {
  try {
    const room = await apiFetch(`/api/rooms/${roomId}/housekeeping`, {
      method: 'PATCH',
      body: JSON.stringify({
        housekeeping_status: status,
        note: status === 'CLEAN' ? '房務清潔完成' : '櫃檯更新房務狀態',
      }),
    });
    showToast(`房號 ${room.room_number} 已更新為 ${HOUSEKEEPING_META[status]?.label || status}`, 'success');
    await loadFrontdeskData();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/* ==================== 後台分頁三：營運數據報表 ==================== */

async function loadReports(e) {
  if (e) e.preventDefault();
  const startDate = document.getElementById('report-start-date').value;
  const endDate = document.getElementById('report-end-date').value;
  const year = document.getElementById('report-year').value;

  try {
    const [occ, rev] = await Promise.all([
      apiFetch(
        `/api/reports/occupancy?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}`
      ),
      apiFetch(`/api/reports/revenue?year=${encodeURIComponent(year)}`),
    ]);

    renderReportKpis(occ, rev);
    renderOccupancySection(occ);
    renderRevenueSection(rev);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderReportKpis(occ, rev) {
  const totalCash = rev.months.reduce((sum, m) => sum + Number(m.net_cash_revenue || 0), 0);
  const totalOrdersAmt = rev.months.reduce(
    (sum, m) => sum + Number(m.recognized_order_amount || 0),
    0
  );

  document.getElementById('report-kpis').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">區間平均住房率</div>
      <div class="kpi-value">${occ.summary.average_occupancy_rate}%</div>
      <div class="kpi-sub">${escapeHtml(occ.start_date)} ~ ${escapeHtml(occ.end_date)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">已售房晚 / 總可售房晚</div>
      <div class="kpi-value">${occ.summary.booked_room_nights} / ${occ.summary.total_room_nights}</div>
      <div class="kpi-sub">統計天數 ${occ.summary.days} 天</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">${escapeHtml(rev.filters.year || '')} 年淨實收營業額</div>
      <div class="kpi-value" style="color:var(--success)">${formatMoney(totalCash)}</div>
      <div class="kpi-sub">依實際收款扣除退款計算</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">${escapeHtml(rev.filters.year || '')} 年有效訂單認列</div>
      <div class="kpi-value">${formatMoney(totalOrdersAmt)}</div>
      <div class="kpi-sub">不含已取消 (CANCELLED) 訂單</div>
    </div>
  `;
}

function renderOccupancySection(occ) {
  document.getElementById('occupancy-range-label').textContent = `${occ.start_date} ~ ${occ.end_date}`;

  const chartEl = document.getElementById('occupancy-chart');
  if (occ.daily.length === 0) {
    chartEl.innerHTML = '<div class="empty-state">此區間無每日庫存資料。</div>';
  } else {
    chartEl.innerHTML = `
      <div class="bar-chart">
        ${occ.daily
          .map((d) => {
            const pct = Math.min(100, Math.max(0, Number(d.occupancy_rate)));
            const dayNum = d.date.slice(8, 10);
            return `
              <div class="bar-col" title="${d.date}：${d.booked_rooms}/${d.total_rooms} 間 (${pct}%)">
                <div class="bar-fill" style="height:${Math.max(3, pct)}%"></div>
                <span class="bar-label">${escapeHtml(dayNum)}</span>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  document.getElementById('roomtype-occupancy-bars').innerHTML = occ.by_room_type
    .map(
      (rt) => `
      <div class="breakdown-row">
        <span>${escapeHtml(rt.room_type_name)}</span>
        <div class="progress-track">
          <div class="progress-fill" style="width:${Math.min(100, rt.occupancy_rate)}%"></div>
        </div>
        <span class="num">${rt.occupancy_rate}%</span>
      </div>
    `
    )
    .join('');

  const tbody = document.getElementById('occupancy-table-body');
  if (occ.daily.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">無資料</td></tr>';
    return;
  }

  tbody.innerHTML = occ.daily
    .map(
      (d) => `
      <tr>
        <td>${escapeHtml(d.date)}</td>
        <td class="num">${d.total_rooms}</td>
        <td class="num">${d.booked_rooms}</td>
        <td class="num">${d.available_rooms}</td>
        <td class="num"><strong>${d.occupancy_rate}%</strong></td>
        <td>
          <div class="progress-track">
            <div class="progress-fill" style="width:${Math.min(100, d.occupancy_rate)}%"></div>
          </div>
        </td>
      </tr>
    `
    )
    .join('');
}

function renderRevenueSection(rev) {
  document.getElementById('revenue-year-label').textContent = `${rev.filters.year || '全部'} 年`;

  const chartEl = document.getElementById('revenue-chart');
  const tbody = document.getElementById('revenue-table-body');

  if (rev.months.length === 0) {
    chartEl.innerHTML = '<div class="empty-state">該年度尚無營業額資料。</div>';
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">無資料</td></tr>';
    return;
  }

  const maxRev = Math.max(
    1,
    ...rev.months.map((m) => Math.max(m.net_cash_revenue, m.recognized_order_amount))
  );

  const months = rev.months;
  chartEl.innerHTML = `
    <div class="bar-chart">
      ${months
        .map((m) => {
          const pct = Math.round((m.net_cash_revenue / maxRev) * 100);
          return `
            <div class="bar-col" title="${m.month} 淨實收：${formatMoney(m.net_cash_revenue)}">
              <div class="bar-fill gold" style="height:${Math.max(4, pct)}%"></div>
              <span class="bar-label">${escapeHtml(m.month)}</span>
            </div>
          `;
        })
        .join('')}
    </div>
  `;

  tbody.innerHTML = rev.months
    .map(
      (m) => `
      <tr>
        <td><strong>${escapeHtml(m.month)}</strong></td>
        <td class="num">${formatMoney(m.gross_collected)}</td>
        <td class="num">${formatMoney(m.total_refunded)}</td>
        <td class="num"><strong>${formatMoney(m.net_cash_revenue)}</strong></td>
        <td class="num">${m.active_order_count}</td>
        <td class="num">${formatMoney(m.recognized_order_amount)}</td>
      </tr>
    `
    )
    .join('');
}

/* ==================== 後台分頁三：房型與房價管理 ==================== */

async function loadRoomTypesManagement() {
  const tbody = document.getElementById('room-types-table-body');
  tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">載入房型資料中...</td></tr>';

  try {
    const roomTypes = await apiFetch('/api/room-types');
    state.roomTypes = roomTypes;

    if (roomTypes.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">尚無房型資料。</td></tr>';
      return;
    }

    tbody.innerHTML = roomTypes
      .map((rt) => {
        const plansHtml =
          rt.rate_plans && rt.rate_plans.length > 0
            ? `<div class="plan-pill-list">${rt.rate_plans
                .map(
                  (p) => `
                <div class="plan-pill-item">
                  <span>${escapeHtml(p.name)} ${p.includes_breakfast ? '(含早)' : ''}</span>
                  <strong>${formatMoney(p.price_per_night)}</strong>
                </div>`
                )
                .join('')}</div>`
            : '<span class="muted small">尚無方案</span>';

        return `
          <tr>
            <td class="col-order-no">
              <div><strong>${escapeHtml(rt.name)}</strong></div>
              <span class="code-tag">${escapeHtml(rt.code)}</span>
            </td>
            <td class="num">${rt.max_occupancy} 人</td>
            <td class="num"><strong>${formatMoney(rt.base_price)}</strong></td>
            <td class="num">
              <div><strong>${rt.total_rooms} 間</strong></div>
              <div class="muted small">實體房 ${rt.total_physical_rooms} 間</div>
            </td>
            <td class="col-items">${plansHtml}</td>
            <td style="max-width:240px">${escapeHtml(rt.description || '-')}</td>
            <td class="actions-col">
              <button type="button" class="btn btn-primary btn-sm btn-edit-room-type" data-id="${rt.id}">
                編輯
              </button>
            </td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-cell">${escapeHtml(err.message)}</td></tr>`;
    showToast(err.message, 'error');
  }
}

function openRoomTypeEditModal(roomTypeId) {
  const rt = state.roomTypes.find((r) => r.id === roomTypeId);
  if (!rt) return;

  document.getElementById('edit-rt-id').value = rt.id;
  document.getElementById('edit-rt-meta').innerHTML = `
    房型代碼：<strong>${escapeHtml(rt.code)}</strong> · 區間最高已訂房數：<strong>${rt.max_booked_rooms || 0} 間</strong>（總間數不可低於此數）
  `;
  document.getElementById('edit-rt-name').value = rt.name;
  document.getElementById('edit-rt-base-price').value = rt.base_price;
  document.getElementById('edit-rt-max-occ').value = rt.max_occupancy;
  document.getElementById('edit-rt-total-rooms').value = rt.total_rooms;
  document.getElementById('edit-rt-total-rooms').min = rt.max_booked_rooms || 0;
  document.getElementById('edit-rt-desc').value = rt.description || '';

  const plansListEl = document.getElementById('edit-rt-plans-list');
  if (!rt.rate_plans || rt.rate_plans.length === 0) {
    plansListEl.innerHTML = '<div class="muted small">此房型尚無可編輯方案。</div>';
  } else {
    plansListEl.innerHTML = rt.rate_plans
      .map(
        (plan) => `
      <div class="rate-plan-edit-row" data-plan-id="${plan.id}">
        <div class="field">
          <label>方案名稱</label>
          <input type="text" class="plan-name-input" value="${escapeHtml(plan.name)}" required />
        </div>
        <div class="field">
          <label>每晚價格 (NT$)</label>
          <input type="number" class="plan-price-input" min="0" step="1" value="${plan.price_per_night}" required />
        </div>
        <label class="checkbox-inline" style="margin-top:20px">
          <input type="checkbox" class="plan-breakfast-input" ${plan.includes_breakfast ? 'checked' : ''} />
          含早餐
        </label>
      </div>`
      )
      .join('');
  }

  openModal('room-type-edit-modal');
}

async function submitRoomTypeEdit(e) {
  e.preventDefault();
  const rtId = document.getElementById('edit-rt-id').value;
  const saveBtn = document.getElementById('btn-save-room-type');

  const ratePlans = Array.from(document.querySelectorAll('#edit-rt-plans-list .rate-plan-edit-row')).map(
    (row) => ({
      id: Number(row.dataset.planId),
      name: row.querySelector('.plan-name-input').value.trim(),
      price_per_night: Number(row.querySelector('.plan-price-input').value),
      includes_breakfast: row.querySelector('.plan-breakfast-input').checked,
    })
  );

  const payload = {
    name: document.getElementById('edit-rt-name').value.trim(),
    base_price: Number(document.getElementById('edit-rt-base-price').value),
    max_occupancy: Number(document.getElementById('edit-rt-max-occ').value),
    total_rooms: Number(document.getElementById('edit-rt-total-rooms').value),
    description: document.getElementById('edit-rt-desc').value.trim(),
    rate_plans: ratePlans,
  };

  saveBtn.disabled = true;
  saveBtn.textContent = '儲存中...';

  try {
    const updated = await apiFetch(`/api/rooms/${rtId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    closeModal('room-type-edit-modal');
    showToast(`房型「${updated.name}」與方案價格已更新！`, 'success');
    await loadRoomTypesManagement();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = '儲存變更';
  }
}

/* ==================== 事件綁定 ==================== */

document.addEventListener('DOMContentLoaded', async () => {
  checkHealth();
  await restoreAdminSession();

  // Top tabs
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Admin Login / Logout
  document.getElementById('btn-open-admin-login').addEventListener('click', () => {
    openModal('admin-login-modal');
    setTimeout(() => document.getElementById('admin-password-input').focus(), 50);
  });
  document.getElementById('admin-login-form').addEventListener('submit', submitAdminLogin);
  document.getElementById('btn-admin-logout').addEventListener('click', () => logoutAdmin());

  // Close modals
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.add('hidden');
    });
  });

  // Guest Tab 1: Booking
  document.getElementById('availability-form').addEventListener('submit', searchAvailability);
  document.getElementById('availability-results').addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-select-plan');
    if (btn) {
      selectRatePlan(Number(btn.dataset.rtId), Number(btn.dataset.planId));
    }
  });
  document.getElementById('create-order-form').addEventListener('submit', submitCreateOrder);

  // Guest Tab 2: My Orders Lookup
  document.getElementById('guest-lookup-form').addEventListener('submit', searchGuestOrders);
  document.getElementById('tab-my-orders').addEventListener('click', (e) => {
    const detailBtn = e.target.closest('.btn-order-detail');
    if (detailBtn) return openOrderDetailModal(Number(detailBtn.dataset.id));

    const cancelBtn = e.target.closest('.btn-guest-cancel');
    if (cancelBtn) return openCancelModal(Number(cancelBtn.dataset.id), state.guestOrders);
  });

  // Admin Tab 1: Orders & Payments
  document.getElementById('btn-refresh-orders').addEventListener('click', loadOrders);
  document.getElementById('order-status-pills').addEventListener('click', (e) => {
    const pill = e.target.closest('.pill');
    if (!pill) return;
    document.querySelectorAll('#order-status-pills .pill').forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    state.orderStatusFilter = pill.dataset.status;
    loadOrders();
  });
  document.getElementById('btn-search-order-no').addEventListener('click', () => {
    state.orderNoFilter = document.getElementById('order-no-filter').value.trim();
    loadOrders();
  });
  document.getElementById('orders-table-body').addEventListener('click', (e) => {
    const detailBtn = e.target.closest('.btn-order-detail');
    if (detailBtn) return openOrderDetailModal(Number(detailBtn.dataset.id));

    const payBtn = e.target.closest('.btn-open-pay');
    if (payBtn) return openPaymentModal(Number(payBtn.dataset.id));

    const confirmBtn = e.target.closest('.btn-confirm-order');
    if (confirmBtn) return confirmOrder(Number(confirmBtn.dataset.id));

    const cancelBtn = e.target.closest('.btn-open-cancel');
    if (cancelBtn) return openCancelModal(Number(cancelBtn.dataset.id), state.orders);
  });
  document.getElementById('payment-form').addEventListener('submit', submitPayment);
  document.getElementById('cancel-form').addEventListener('submit', submitCancelOrder);

  // Admin Tab 2: Frontdesk & Housekeeping
  document.getElementById('btn-refresh-frontdesk').addEventListener('click', loadFrontdeskData);
  document.getElementById('frontdesk-order-filter').addEventListener('click', (e) => {
    const pill = e.target.closest('.pill');
    if (!pill) return;
    document
      .querySelectorAll('#frontdesk-order-filter .pill')
      .forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    state.frontdeskFilter = pill.dataset.fdFilter;
    renderFrontdeskOrders();
  });
  document.getElementById('room-status-filter').addEventListener('click', (e) => {
    const pill = e.target.closest('.pill');
    if (!pill) return;
    document
      .querySelectorAll('#room-status-filter .pill')
      .forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    state.roomFilter = pill.dataset.roomFilter;
    renderRoomsGrid();
  });
  document.getElementById('frontdesk-orders-body').addEventListener('click', (e) => {
    const inBtn = e.target.closest('.btn-check-in');
    if (inBtn) return handleCheckIn(Number(inBtn.dataset.id));

    const outBtn = e.target.closest('.btn-check-out');
    if (outBtn) return handleCheckOut(Number(outBtn.dataset.id));
  });
  document.getElementById('rooms-grid').addEventListener('click', (e) => {
    const hkBtn = e.target.closest('.btn-hk-update');
    if (hkBtn) {
      handleHousekeepingUpdate(Number(hkBtn.dataset.roomId), hkBtn.dataset.status);
    }
  });

  // Admin Tab 3: Room Types & Rate Plans Management
  document.getElementById('btn-refresh-room-types').addEventListener('click', loadRoomTypesManagement);
  document.getElementById('room-types-table-body').addEventListener('click', (e) => {
    const editBtn = e.target.closest('.btn-edit-room-type');
    if (editBtn) {
      openRoomTypeEditModal(Number(editBtn.dataset.id));
    }
  });
  document.getElementById('room-type-edit-form').addEventListener('submit', submitRoomTypeEdit);

  // Admin Tab 4: Reports
  document.getElementById('report-filter-form').addEventListener('submit', loadReports);

  // 初始載入預設日期空房
  searchAvailability();
});
