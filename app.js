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
  renderMacroCategories,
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
  applyAdSettingsToUI,
  renderAdminMacroCategories,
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
import { applyShopTheme } from "./themes.js";
import { growthActions, tickFlashSaleCountdown } from "./growth.js";
import {
  renderBagModal,
  renderCustomerTrashModal,
  renderCustomerChat,
  renderAdminChatUI,
  extrasActions
} from "./extras.js";
import {
  renderPreorderStore,
  updatePreorderCartBar,
  renderAdminPreorderStock,
  preorderActions
} from "./preorder.js";

state.activeBottomTab = 'home';
state.adConfig = { enabled: false, imageData: '' };
state.adDismissedThisLoad = false;

function maybeShowPopupAd() {
  const modal = document.getElementById('popup-ad-modal');
  const img = document.getElementById('popup-ad-img');
  if (!modal || !img) return;
  const inAdmin = !document.getElementById('admin-view')?.classList.contains('hidden');
  const shouldShow = !!state.adConfig?.enabled && !!state.adConfig?.imageData && !state.adDismissedThisLoad && !inAdmin;
  if (shouldShow) {
    img.src = state.adConfig.imageData;
    modal.classList.remove('hidden');
  } else {
    modal.classList.add('hidden');
  }
}

function syncBottomTabUI(tab) {
  state.activeBottomTab = tab;
  const views = {
    home: document.getElementById('tab-view-home'),
    preorder: document.getElementById('tab-view-preorder'),
    orders: document.getElementById('tab-view-orders'),
    me: document.getElementById('tab-view-me')
  };
  Object.entries(views).forEach(([k, el]) => {
    if (el) el.classList.toggle('hidden', k !== tab);
  });

  ['home', 'preorder', 'orders', 'me'].forEach(k => {
    const btn = document.getElementById('bnav-' + k);
    if (!btn) return;
    const active = k === tab;
    btn.className = active
      ? 'flex flex-col items-center justify-center gap-0.5 py-1.5 text-orange-600 font-semibold transition'
      : 'flex flex-col items-center justify-center gap-0.5 py-1.5 text-slate-400 hover:text-slate-600 transition';
  });

  const cartBar = document.getElementById('cart-bar');
  if (cartBar && tab !== 'home') cartBar.classList.add('hidden');
  else updateCartBar();
  updatePreorderCartBar();

  if (tab === 'preorder') renderPreorderStore();
  if (tab === 'orders') {
    renderMyOrders();
    renderAllCalendars();
    renderStampWidgets();
    renderLeaderboardSidebar();
    const slot = document.getElementById('orders-tab-list-slot');
    const list = document.getElementById('my-orders-list');
    if (slot && list && list.parentElement !== slot) slot.appendChild(list);
  }
  if (tab === 'me') {
    renderProfileView();
    renderBagModal();
    const profSlot = document.getElementById('me-tab-profile-slot');
    const profView = document.getElementById('profile-view-section');
    const bagSlot = document.getElementById('me-tab-bag-slot');
    const bagList = document.getElementById('bag-items-list');
    if (profSlot && profView && state.userProfile) {
      profView.classList.remove('hidden');
      if (profView.parentElement !== profSlot) profSlot.appendChild(profView);
    }
    if (bagSlot && bagList && bagList.parentElement !== bagSlot) bagSlot.appendChild(bagList);
    document.getElementById('me-tab-guest-box')?.classList.toggle('hidden', !!state.user);
    document.getElementById('me-tab-member-box')?.classList.toggle('hidden', !state.user);
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// รวมคำสั่งทุกโมดูลเข้าสู่ window.app
window.app = {
  ...memberActions,
  ...storeActions,
  ...adminOrderActions,
  ...adminManageActions,
  ...engagementActions,
  ...refundActions,
  ...cropperActions,
  ...growthActions,
  ...extrasActions,
  ...preorderActions,
  renderAdminChatList: renderAdminChatUI,
  closePopupAd() {
    state.adDismissedThisLoad = true;
    document.getElementById('popup-ad-modal')?.classList.add('hidden');
  },
  shiftCalMonth(calKey, delta) {
    state.calOffset[calKey] = (state.calOffset[calKey] || 0) + delta;
    if (calKey === 'bagRedeem') this.renderBagRedeemCalendar?.();
    else if (calKey === 'preorderCheckout') this.renderPreorderCheckoutCalendar?.();
    else renderAllCalendars();
  },
  switchBottomTab(tab) {
    if ((tab === 'orders' || tab === 'me') && !state.user && !state.expressMode) {
      this.openMemberAuth();
      return;
    }
    syncBottomTabUI(tab);
  },
  openMyOrders() {
    if (!state.user) return this.openMemberAuth();
    syncBottomTabUI('orders');
  },
  openBagModal() {
    this.closeCustomerSettingsMenu?.();
    if (!state.user) return this.openMemberAuth();
    syncBottomTabUI('me');
  },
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

document.addEventListener('click', (e) => {
  const btn = document.getElementById('customer-settings-btn');
  const menu = document.getElementById('customer-settings-dropdown');
  if (!btn || !menu || menu.classList.contains('hidden')) return;
  if (!btn.contains(e.target) && !menu.contains(e.target)) {
    menu.classList.add('hidden');
  }
});

// ---------- เริ่มการทำงาน Real-time Listeners ----------
applyShopTheme(state.settings.theme);
subscribeDailyStats(state.currentDateKey);
subscribeLeaderboard(getMonthKey(state.currentDateKey));
renderAllCalendars();
renderStampWidgets();
renderLeaderboardSidebar();
applyExpressModeUI();
syncBottomTabUI('home');

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    window.app?.renderProducts();
  }, 180);
});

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
  tickFlashSaleCountdown();
}, 1000);

// ฟังตั้งค่าป็อปอัปโฆษณา
onSnapshot(doc(db, 'settings', 'ad'), (snap) => {
  state.adConfig = snap.exists()
    ? { enabled: !!snap.data().enabled, imageData: snap.data().imageData || '' }
    : { enabled: false, imageData: '' };
  applyAdSettingsToUI();
  maybeShowPopupAd();
});

onSnapshot(doc(db, 'settings', 'integrations'), (snap) => {
  state.discordWebhookUrl = snap.exists() ? (snap.data().discordWebhookUrl || '') : '';
  const input = document.getElementById('set-discord-webhook');
  if (input) input.value = state.discordWebhookUrl;
});

onSnapshot(collection(db, 'reviews'), (snap) => {
  state.reviews = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  window.app.renderProducts();
  renderProductDetailModal();
});

onSnapshot(collection(db, 'leaderboardPrivacy'), (snap) => {
  const hiddenSet = new Set();
  snap.docs.forEach(d => {
    if (d.data()?.hidden) hiddenSet.add(d.id);
  });
  state.hiddenLeaderboardUids = hiddenSet;
  renderLeaderboardSidebar();
  const hideChk = document.getElementById('prof-hide-leaderboard');
  if (hideChk && state.user) hideChk.checked = hiddenSet.has(state.user.uid);
});

onSnapshot(collection(db, 'requests'), (snap) => {
  const all = snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (Number(b.voteCount || 0) - Number(a.voteCount || 0)) || ((b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)));

  state.allRequests = all;
  state.requests = all.filter(r => !r.isDeleted);
  renderRequestsModal();
  renderAdminRequests();
  const badge = document.getElementById('request-badge-count');
  if (badge) {
    const openCount = state.requests.filter(r => r.status !== 'added').length;
    badge.textContent = openCount;
    badge.classList.toggle('hidden', openCount === 0);
  }
});

onSnapshot(doc(db, 'settings', 'shop'), (snap) => {
  if (snap.exists()) {
    const data = snap.data();
    state.settings = {
      ...state.settings,
      ...data,
      closedDeliveryDates: Array.isArray(data.closedDeliveryDates) ? data.closedDeliveryDates : [],
      categories: Array.isArray(data.categories) && data.categories.length > 0 ? data.categories : state.settings.categories,
      macroCategories: Array.isArray(data.macroCategories) && data.macroCategories.length > 0 ? data.macroCategories : state.settings.macroCategories,
      preorderCategories: Array.isArray(data.preorderCategories) ? data.preorderCategories : [],
      preorderShopCloseTimes: data.preorderShopCloseTimes && typeof data.preorderShopCloseTimes === 'object' ? data.preorderShopCloseTimes : {}
    };
  }
  applySettingsToUI();
  renderMacroCategories();
  renderCategories();
  renderAdminMacroCategories();
  renderAdminCategories();
  renderPreorderStore();
  renderAdminPreorderStock();
});

onSnapshot(collection(db, 'preorderProducts'), (snap) => {
  state.preorderProducts = snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.category || '').localeCompare(b.category || '', 'th') || (a.name || '').localeCompare(b.name || '', 'th'));
  renderPreorderStore();
  renderAdminPreorderStock();
});

onSnapshot(collection(db, 'products'), (snap) => {
  state.products = snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.category || '').localeCompare(b.category || '', 'th') || (a.name || '').localeCompare(b.name || '', 'th'));
  renderMacroCategories();
  renderCategories();
  renderAdminMacroCategories();
  renderAdminCategories();
  window.app.renderProducts();
  renderAdminStock();
  updateCartBar();
  renderProductDetailModal();
  renderBagModal();
});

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
  state.myChat = null;
  state.allChats = [];
  state.activeAdminChatUid = null;

  if (state.user && state.expressMode) state.expressMode = false;

  renderRequestsModal();
  renderBagModal();

  if (!state.user) {
    applyExpressModeUI();
    renderAllCalendars();
    renderStampWidgets();
    renderLeaderboardSidebar();
    renderProductDetailModal();
    syncBottomTabUI(state.activeBottomTab);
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
    renderBagModal();
    if (state.userProfile) renderProfileView();

    if (!state.userProfile && !state.isAdmin) {
      window.app.openProfileModal(true, true);
    } else if (state.userProfile && state.pendingCheckout) {
      state.pendingCheckout = false;
      document.getElementById('profile-modal').classList.add('hidden');
      if (state.activeBottomTab === 'preorder') window.app.openPreorderCheckout();
      else window.app.openCheckout();
    }
  });

  state.unsubs.myChat = onSnapshot(doc(db, 'chats', state.user.uid), (snap) => {
    state.myChat = snap.exists() ? { id: snap.id, ...snap.data() } : { messages: [] };
    renderCustomerChat();
  });

  const myQ = query(collection(db, 'orders'), where('userId', '==', state.user.uid));
  state.unsubs.myOrders = onSnapshot(myQ, (snap) => {
    state.myOrders = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(o => !o.isTrashed)
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    renderMyOrders();
    renderCustomerTrashModal();
    renderProductDetailModal();
  });

  if (state.isAdmin) {
    document.getElementById('admin-user-email').textContent = `แอดมิน: ${state.user.email}`;
    state.unsubs.costs = onSnapshot(doc(db, 'settings', 'costs'), (snap) => {
      state.productCosts = snap.exists() ? snap.data() : {};
      renderAdminStock();
      renderAdminPreorderStock();
      renderAdminDashboard();
    });
    state.unsubs.coupons = onSnapshot(collection(db, 'coupons'), (snap) => {
      state.coupons = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      renderAdminCoupons();
    });
    state.unsubs.allChats = onSnapshot(collection(db, 'chats'), (snap) => {
      state.allChats = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderAdminChatUI();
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
      renderAdminChatUI();
    });
  }
});