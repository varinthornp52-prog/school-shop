import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection, doc, onSnapshot, query, where, orderBy
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db, ADMIN_UID } from "./config.js";
import { escapeHtml, getBangkokNow } from "./utils.js";
import {
  state,
  clearUserListeners,
  subscribeDailyStats,
  updateLiveAvailabilityUI,
  updateCartBar,
  renderAllCalendars
} from "./state.js";
import {
  updateMemberHeaderUI,
  renderProfileView,
  renderMyOrders,
  memberActions
} from "./member.js";
import {
  applyExpressModeUI,
  renderCategories,
  renderRequestsModal,
  storeActions
} from "./store.js";
import {
  autoPurgeExpiredOrders,
  renderPickingList,
  renderAdminTrash,
  adminOrderActions
} from "./admin-orders.js";
import {
  applySettingsToUI,
  renderAdminCategories,
  renderAdminRequests,
  renderAdminDashboard,
  renderAdminCoupons,
  renderAdminStock,
  adminManageActions
} from "./admin-manage.js";
import {
  getMonthKey,
  renderStampWidgets,
  renderLeaderboardSidebar,
  renderProductDetailModal,
  engagementActions
} from "./engagement.js";
import { refundActions } from "./refund.js";
import { cropperActions } from "./cropper.js";

// รวมคำสั่งทุกโมดูลเข้าสู่ window.app
window.app = {
  ...memberActions,
  ...storeActions,
  ...adminOrderActions,
  ...adminManageActions,
  ...engagementActions,
  ...refundActions,
  ...cropperActions,
  switchAdminTab(tab) {
    adminManageActions.switchAdminTab.call(this, tab);
    document.getElementById('tab-btn-orders')?.classList.add('relative');
  }
};

function subscribeLeaderboard(monthKey) {
  if (state.unsubs.leaderboard) state.unsubs.leaderboard();
  state.unsubs.leaderboard = onSnapshot(doc(db, 'leaderboard', monthKey), (snap) => {
    state.leaderboard = snap.exists() ? snap.data() : { monthKey, entries: [] };
    renderLeaderboardSidebar();
  });
}

// ---------- เริ่มการทำงาน Real-time Listeners และนาฬิกา ----------
subscribeDailyStats(state.currentDateKey);
subscribeLeaderboard(getMonthKey(state.currentDateKey));
renderAllCalendars();
renderStampWidgets();
renderLeaderboardSidebar();
applyExpressModeUI();

setInterval(() => {
  const nowKey = getBangkokNow().dateKey;
  if (nowKey !== state.currentDateKey) {
    const prevMonth = getMonthKey(state.currentDateKey);
    const nextMonth = getMonthKey(nowKey);
    subscribeDailyStats(nowKey);
    if (nextMonth !== prevMonth) subscribeLeaderboard(nextMonth);
    renderAllCalendars();
  }
  updateLiveAvailabilityUI();
}, 1000);

// ฟังลิงก์ Discord Webhook ตลอดเวลา (รองรับแจ้งเตือนจากทั้งสมาชิกและโหมดสั่งด่วน)
onSnapshot(doc(db, 'settings', 'integrations'), (snap) => {
  state.discordWebhookUrl = snap.exists() ? (snap.data().discordWebhookUrl || '') : '';
  const input = document.getElementById('set-discord-webhook');
  if (input) input.value = state.discordWebhookUrl;
});

// ฟังรายการรีวิวสินค้าทั้งหมด
onSnapshot(collection(db, 'reviews'), (snap) => {
  state.reviews = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  window.app.renderProducts();
  renderProductDetailModal();
});

// ฟังการตั้งค่าซ่อนชื่อบนบอร์ดนักช้อป
onSnapshot(collection(db, 'leaderboardPrivacy'), (snap) => {
  const hiddenSet = new Set();
  snap.docs.forEach(d => {
    if (d.data()?.hidden) hiddenSet.add(d.id);
  });
  state.hiddenLeaderboardUids = hiddenSet;
  renderLeaderboardSidebar();
  const hideChk = document.getElementById('prof-hide-leaderboard');
  if (hideChk && state.user) {
    hideChk.checked = hiddenSet.has(state.user.uid);
  }
});

// ฟังรายการรีเควสต์ของที่อยากกิน
onSnapshot(collection(db, 'requests'), (snap) => {
  state.requests = snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (Number(b.voteCount || 0) - Number(a.voteCount || 0)) || ((b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)));
  renderRequestsModal();
  renderAdminRequests();
  const badge = document.getElementById('request-badge-count');
  if (badge) {
    const openCount = state.requests.filter(r => r.status !== 'added').length;
    badge.textContent = openCount;
    badge.classList.toggle('hidden', openCount === 0);
  }
});

// ฟังค่าตั้งค่าร้าน, สะสมแต้ม และวันงดจัดส่ง
onSnapshot(doc(db, 'settings', 'shop'), (snap) => {
  if (snap.exists()) {
    const data = snap.data();
    state.settings = {
      ...state.settings,
      ...data,
      closedDeliveryDates: Array.isArray(data.closedDeliveryDates) ? data.closedDeliveryDates : [],
      categories: Array.isArray(data.categories) && data.categories.length > 0
        ? data.categories
        : state.settings.categories
    };
  }
  applySettingsToUI();
  renderCategories();
  renderAdminCategories();
});

// ฟังรายการสินค้าทั้งหมด
onSnapshot(collection(db, 'products'), (snap) => {
  state.products = snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.category || '').localeCompare(b.category || '', 'th') || (a.name || '').localeCompare(b.name || '', 'th'));
  renderCategories();
  renderAdminCategories();
  window.app.renderProducts();
  renderAdminStock();
  updateCartBar();
  renderProductDetailModal();
}, (err) => {
  document.getElementById('products-grid').innerHTML =
    `<div class="col-span-full text-center py-10 text-rose-500 text-sm">เชื่อมต่อฐานข้อมูลไม่ได้ (${escapeHtml(err.message)})</div>`;
});

// ฟังสถานะการเข้าสู่ระบบ (สมาชิก & แอดมิน)
onAuthStateChanged(auth, (user) => {
  clearUserListeners();
  state.user = user && !user.isAnonymous ? user : null;
  state.isAdmin = !!state.user && state.user.uid === ADMIN_UID;
  state.userProfile = null;
  state.productCosts = {};
  state.orders = [];
  state.myOrders = [];
  state.members = [];
  state.coupons = [];

  if (state.user && state.expressMode) {
    state.expressMode = false;
  }

  renderRequestsModal();

  if (!state.user) {
    applyExpressModeUI();
    renderAllCalendars();
    renderStampWidgets();
    renderLeaderboardSidebar();
    renderProductDetailModal();
    return;
  }

  applyExpressModeUI();

  state.unsubs.profile = onSnapshot(doc(db, 'users', state.user.uid), (snap) => {
    state.userProfile = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    updateMemberHeaderUI();
    renderStampWidgets();
    renderLeaderboardSidebar();
    renderCategories();
    window.app.renderProducts();
    renderProductDetailModal();

    if (state.userProfile && !document.getElementById('profile-view-section').classList.contains('hidden')) {
      renderProfileView();
    }

    if (!state.userProfile && !state.isAdmin) {
      window.app.openProfileModal(true, true);
    } else if (state.userProfile && state.pendingCheckout) {
      state.pendingCheckout = false;
      document.getElementById('profile-modal').classList.add('hidden');
      window.app.openCheckout();
    }
  });

  const myQ = query(collection(db, 'orders'), where('userId', '==', state.user.uid));
  state.unsubs.myOrders = onSnapshot(myQ, (snap) => {
    state.myOrders = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(o => !o.isTrashed)
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    renderMyOrders();
    renderProductDetailModal();
  });

  if (state.isAdmin) {
    document.getElementById('admin-user-email').textContent = `แอดมิน: ${state.user.email}`;

    state.unsubs.costs = onSnapshot(doc(db, 'settings', 'costs'), (snap) => {
      state.productCosts = snap.exists() ? snap.data() : {};
      renderAdminStock();
      renderAdminDashboard();
    });

    state.unsubs.coupons = onSnapshot(collection(db, 'coupons'), (snap) => {
      state.coupons = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      renderAdminCoupons();
    });

    const ordQ = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
    state.unsubs.orders = onSnapshot(ordQ, (snap) => {
      state.orders = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      autoPurgeExpiredOrders();
      renderPickingList();
      window.app.renderAdminOrders();
      window.app.renderAdminCompleted();
      renderAdminTrash();
      renderAdminDashboard();
      renderAllCalendars();
    });

    state.unsubs.members = onSnapshot(collection(db, 'users'), (snap) => {
      state.members = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.classRoom || '').localeCompare(b.classRoom || '', 'th') || (a.nickname || '').localeCompare(b.nickname || '', 'th'));
      window.app.renderAdminMembers();
    });
  }
});