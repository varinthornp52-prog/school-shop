import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection, doc, getDoc, addDoc, setDoc, updateDoc, deleteDoc,
  onSnapshot, query, where, orderBy, runTransaction, serverTimestamp, increment
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db, ADMIN_UID } from "./config.js";
import {
  escapeHtml, generatePromptPayPayload, compressImage, compressAvatar,
  compressProductImage, getBangkokNow, formatCountdown, sendDiscordNotification
} from "./utils.js";
import {
  isWeekendKey, isSelectableDeliveryDate,
  getFirstAvailableDeliveryDate, formatThaiDate, buildCalendarHTML
} from "./calendar.js";

const googleProvider = new GoogleAuthProvider();
const RETENTION_DAYS = 30;
const RETENTION_MS = RETENTION_DAYS * 86400 * 1000;

const state = {
  user: null,
  userProfile: null,
  isAdmin: false,
  authMode: 'login',
  pendingCheckout: false,
  avatarDraft: undefined,
  productImageDraft: undefined,
  editingMemberEmail: '',
  purgedIds: new Set(),
  products: [],
  productCosts: {},
  orders: [],
  myOrders: [],
  members: [],
  requests: [],
  coupons: [],
  appliedCoupon: null,
  cart: {},
  selectedCategory: 'ทั้งหมด',
  displayCategories: ['ทั้งหมด'],
  slipBase64: '',
  adminTab: 'picking',
  orderFilter: 'all',
  orderDateFilter: 'all',
  selectedDeliveryDate: '',
  rescheduleOrderId: null,
  rescheduleDate: '',
  calOffset: { store: 0, admin: 0, checkout: 0, reschedule: 0 },
  dashboardPeriod: '7d',
  currentDateKey: getBangkokNow().dateKey,
  dailyStats: { orderCount: 0, itemCount: 0 },
  discordWebhookUrl: '',
  lastCanOrder: null,
  unsubs: {
    orders: null,
    members: null,
    profile: null,
    myOrders: null,
    integrations: null,
    dailyStats: null,
    costs: null,
    coupons: null
  },
  settings: {
    shopName: 'ร้านชำห้อง 5/1',
    promptpayId: '0800000000',
    promptpayName: 'ยังไม่ตั้งชื่อบัญชี (ตั้งในหลังบ้าน)',
    pickupLocation: 'ห้อง ม.5/1 (มารับเองที่ห้อง)',
    inviteCode: 'PRY501',
    cutoffNote: 'สั่งได้ทุกวัน เลือกรับของที่ห้อง ม.5/1',
    isOpen: true,
    autoCutoffEnabled: false,
    openTime: '06:00',
    cutoffTime: '21:00',
    dailyOrderCap: 0,
    dailyItemCap: 0,
    closedDeliveryDates: [],
    categories: ['มาม่าดิบ', 'ขนมขบเคี้ยว', 'เครื่องเขียน', 'อื่นๆ']
  }
};

const statusMap = {
  pending: { label: 'รอตรวจสลิป', cls: 'bg-amber-100 text-amber-800' },
  confirmed: { label: 'ยืนยันยอดแล้ว', cls: 'bg-blue-100 text-blue-800' },
  delivered: { label: 'รับของแล้ว', cls: 'bg-emerald-100 text-emerald-800' },
  cancelled: { label: 'ยกเลิกแล้ว', cls: 'bg-rose-100 text-rose-700' }
};

const reqStatusMap = {
  open: { label: 'รอพิจารณา', cls: 'bg-slate-100 text-slate-600' },
  planned: { label: '🔥 กำลังหามาลง', cls: 'bg-amber-100 text-amber-800' },
  added: { label: '✅ ลงขายแล้ว!', cls: 'bg-emerald-100 text-emerald-700' }
};

// ---------- ฟังก์ชันช่วยเหลือพื้นฐาน ----------
function clearUserListeners() {
  ['orders', 'members', 'profile', 'myOrders', 'integrations', 'costs', 'coupons'].forEach(k => {
    if (state.unsubs[k]) {
      state.unsubs[k]();
      state.unsubs[k] = null;
    }
  });
}

function parseTimeToSeconds(hhmm, fallbackSec) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return fallbackSec;
  return Number(m[1]) * 3600 + Number(m[2]) * 60;
}

function toBangkokDateKey(dateObj) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(dateObj);
  const m = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${m.year}-${m.month}-${m.day}`;
}

function getOrderDateKey(order) {
  if (order.dateKey) return order.dateKey;
  if (order.createdAt?.toDate) return toBangkokDateKey(order.createdAt.toDate());
  return state.currentDateKey;
}

function dateKeyDiffDays(todayKey, targetKey) {
  const a = new Date(todayKey + 'T00:00:00Z');
  const b = new Date(targetKey + 'T00:00:00Z');
  return Math.round((a - b) / 86400000);
}

function getDaysRemaining(timestampMs) {
  if (!timestampMs) return RETENTION_DAYS;
  const elapsedDays = Math.floor((Date.now() - timestampMs) / 86400000);
  return Math.max(0, RETENTION_DAYS - elapsedDays);
}

function renderAvatarContent(photoData, fallbackIcon = '👤') {
  if (photoData && typeof photoData === 'string' && photoData.startsWith('data:image/')) {
    return `<img src="${photoData}" class="w-full h-full object-cover" alt="profile">`;
  }
  return fallbackIcon;
}

function getBadgeStyle(badge) {
  if (!badge) return '';
  if (badge.includes('ขายดี')) return 'bg-rose-500 text-white';
  if (badge.includes('มาใหม่')) return 'bg-emerald-500 text-white';
  if (badge.includes('แนะนำ')) return 'bg-amber-500 text-white';
  if (badge.includes('พิเศษ')) return 'bg-violet-600 text-white';
  return 'bg-slate-800 text-white';
}

function renderProductMedia(p, heightClass = 'h-32') {
  const badgeHtml = p.badge
    ? `<span class="absolute top-2 left-2 z-10 text-[10px] font-semibold px-2 py-0.5 rounded-full shadow-sm ${getBadgeStyle(p.badge)}">${escapeHtml(p.badge)}</span>`
    : '';
  let mediaHtml = '';
  if (p.photoData && typeof p.photoData === 'string' && p.photoData.startsWith('data:image/')) {
    mediaHtml = `<img src="${p.photoData}" class="w-full ${heightClass} object-cover rounded-xl bg-slate-100" alt="${escapeHtml(p.name)}">`;
  } else if (p.icon && /^https?:\/\//i.test(p.icon.trim())) {
    mediaHtml = `<img src="${escapeHtml(p.icon.trim())}" class="w-full ${heightClass} object-cover rounded-xl bg-slate-100" alt="${escapeHtml(p.name)}">`;
  } else {
    mediaHtml = `<div class="w-full ${heightClass} rounded-xl bg-orange-50/70 flex items-center justify-center text-5xl">${escapeHtml(p.icon || '📦')}</div>`;
  }
  return `<div class="relative">${badgeHtml}${mediaHtml}</div>`;
}

function renderProductThumb(p) {
  if (p.photoData && typeof p.photoData === 'string' && p.photoData.startsWith('data:image/')) {
    return `<img src="${p.photoData}" class="w-full h-full object-cover" alt="">`;
  }
  if (p.icon && /^https?:\/\//i.test(p.icon.trim())) {
    return `<img src="${escapeHtml(p.icon.trim())}" class="w-full h-full object-cover" alt="">`;
  }
  return escapeHtml(p.icon || '📦');
}

function calculateCouponDiscount(coupon, subtotal) {
  if (!coupon || subtotal <= 0) return 0;
  const val = Number(coupon.value || 0);
  const raw = coupon.type === 'percent' ? Math.round((subtotal * val) / 100) : val;
  return Math.min(subtotal, Math.max(0, raw));
}

async function autoPurgeExpiredOrders() {
  if (!state.isAdmin) return;
  const now = Date.now();
  const expired = state.orders.filter(o => {
    if (state.purgedIds.has(o.id)) return false;
    if (o.isTrashed && o.trashedAtMs && (now - o.trashedAtMs >= RETENTION_MS)) return true;
    if (!o.isTrashed && o.status === 'delivered') {
      const doneMs = o.completedAtMs || o.createdAt?.toMillis?.();
      if (doneMs && (now - doneMs >= RETENTION_MS)) return true;
    }
    return false;
  });

  for (const o of expired) {
    state.purgedIds.add(o.id);
    try { await deleteDoc(doc(db, 'orders', o.id)); } catch {}
  }
}

// ---------- ปฏิทินวันจัดส่งทั้งหมด ----------
function getDeliveryCountMap() {
  const map = {};
  state.orders.forEach(o => {
    if (!o.isTrashed && !o.needsReschedule && (o.status === 'pending' || o.status === 'confirmed') && o.deliveryDate) {
      map[o.deliveryDate] = (map[o.deliveryDate] || 0) + 1;
    }
  });
  return map;
}

function renderAllCalendars() {
  const closed = state.settings.closedDeliveryDates || [];
  const today = state.currentDateKey;

  const storeEl = document.getElementById('store-calendar-box');
  if (storeEl) {
    storeEl.innerHTML = buildCalendarHTML({
      calKey: 'store',
      mode: 'customer',
      todayKey: today,
      monthOffset: state.calOffset.store,
      closedDates: closed
    });
  }

  const adminEl = document.getElementById('admin-calendar-box');
  if (adminEl) {
    adminEl.innerHTML = buildCalendarHTML({
      calKey: 'admin',
      mode: 'admin',
      todayKey: today,
      monthOffset: state.calOffset.admin,
      closedDates: closed,
      orderCountMap: getDeliveryCountMap(),
      clickAction: 'app.toggleAdminDeliveryDate'
    });
  }

  const chkModal = document.getElementById('checkout-modal');
  if (chkModal && !chkModal.classList.contains('hidden')) {
    if (state.selectedDeliveryDate && !isSelectableDeliveryDate(state.selectedDeliveryDate, today, closed)) {
      state.selectedDeliveryDate = getFirstAvailableDeliveryDate(today, closed);
    }
    const lbl = document.getElementById('checkout-selected-date-label');
    if (lbl) lbl.textContent = state.selectedDeliveryDate ? formatThaiDate(state.selectedDeliveryDate) : 'ไม่มีวันว่างใน 7 วันนี้';
    const chkEl = document.getElementById('checkout-calendar-box');
    if (chkEl) {
      chkEl.innerHTML = buildCalendarHTML({
        calKey: 'checkout',
        mode: 'picker',
        todayKey: today,
        monthOffset: state.calOffset.checkout,
        closedDates: closed,
        selectedDate: state.selectedDeliveryDate,
        clickAction: 'app.selectCheckoutDate'
      });
    }
  }

  const resModal = document.getElementById('reschedule-modal');
  if (resModal && !resModal.classList.contains('hidden')) {
    if (state.rescheduleDate && !isSelectableDeliveryDate(state.rescheduleDate, today, closed)) {
      state.rescheduleDate = getFirstAvailableDeliveryDate(today, closed);
    }
    const lbl = document.getElementById('reschedule-selected-label');
    if (lbl) lbl.textContent = state.rescheduleDate ? formatThaiDate(state.rescheduleDate) : 'ไม่มีวันว่างใน 7 วันนี้';
    const resEl = document.getElementById('reschedule-calendar-box');
    if (resEl) {
      resEl.innerHTML = buildCalendarHTML({
        calKey: 'reschedule',
        mode: 'picker',
        todayKey: today,
        monthOffset: state.calOffset.reschedule,
        closedDates: closed,
        selectedDate: state.rescheduleDate,
        clickAction: 'app.selectRescheduleDate'
      });
    }
  }
}

// ---------- สถานะเปิด-ปิดร้าน, ตัดรอบอัตโนมัติ & โควตารายวัน ----------
function getShopAvailability() {
  const s = state.settings;
  const stats = state.dailyStats;
  const now = getBangkokNow();

  if (!s.isOpen) {
    return {
      canOrder: false,
      badgeText: 'ปิดรอบชั่วคราว',
      badgeClass: 'bg-rose-100 text-rose-700',
      closedTitle: '⏸️ ปิดรับออเดอร์ชั่วคราว:',
      closedDesc: ' ตอนนี้ร้านปิดรอบรับออเดอร์แล้ว สามารถดูรายการสินค้าไว้ก่อนและกลับมาสั่งรอบถัดไปได้เลยครับ',
      countdownText: ''
    };
  }

  let countdownText = '';
  if (s.autoCutoffEnabled) {
    const openSec = parseTimeToSeconds(s.openTime, 6 * 3600);
    const cutoffSec = parseTimeToSeconds(s.cutoffTime, 21 * 3600);
    let inWindow = false;
    let remainingSec = 0;

    if (openSec < cutoffSec) {
      inWindow = now.totalSeconds >= openSec && now.totalSeconds < cutoffSec;
      remainingSec = cutoffSec - now.totalSeconds;
    } else if (openSec > cutoffSec) {
      inWindow = now.totalSeconds >= openSec || now.totalSeconds < cutoffSec;
      remainingSec = now.totalSeconds < cutoffSec
        ? (cutoffSec - now.totalSeconds)
        : (86400 - now.totalSeconds + cutoffSec);
    } else {
      inWindow = true;
    }

    if (!inWindow) {
      return {
        canOrder: false,
        badgeText: `ตัดรอบแล้ว (${s.cutoffTime} น.)`,
        badgeClass: 'bg-rose-100 text-rose-700',
        closedTitle: `🌙 หมดเวลารับออเดอร์รอบนี้แล้ว (ตัดรอบ ${s.cutoffTime} น.):`,
        closedDesc: ` ระบบจะเปิดรับรอบใหม่อัตโนมัติเวลา ${s.openTime} น. ครับ`,
        countdownText: `⏰ นอกเวลารับออเดอร์ (เปิด ${s.openTime} – ${s.cutoffTime} น.)`
      };
    }
    countdownText = `⏳ ปิดรับในอีก ${formatCountdown(remainingSec)} (ตัดรอบ ${s.cutoffTime} น.)`;
  }

  const orderCap = Number(s.dailyOrderCap || 0);
  const itemCap = Number(s.dailyItemCap || 0);
  if (orderCap > 0 && stats.orderCount >= orderCap) {
    return {
      canOrder: false,
      badgeText: 'โควตาวันนี้เต็มแล้ว',
      badgeClass: 'bg-amber-100 text-amber-800',
      closedTitle: '🎒 โควตาออเดอร์วันนี้เต็มแล้ว:',
      closedDesc: ` วันนี้รับครบ ${orderCap} บิลแล้ว เดี๋ยวหิ้วไปห้องไม่ไหว กลับมาสั่งใหม่รอบพรุ่งนี้นะครับ`,
      countdownText
    };
  }
  if (itemCap > 0 && stats.itemCount >= itemCap) {
    return {
      canOrder: false,
      badgeText: 'โควตาชิ้นเต็มแล้ว',
      badgeClass: 'bg-amber-100 text-amber-800',
      closedTitle: '🎒 โควตาจำนวนชิ้นวันนี้เต็มแล้ว:',
      closedDesc: ` วันนี้รับครบ ${itemCap} ชิ้นแล้ว กลับมาสั่งใหม่รอบพรุ่งนี้นะครับ`,
      countdownText
    };
  }

  return {
    canOrder: true,
    badgeText: 'เปิดรับออเดอร์',
    badgeClass: 'bg-emerald-100 text-emerald-700',
    closedTitle: '',
    closedDesc: '',
    countdownText
  };
}

function updateLiveAvailabilityUI(forceRenderProducts = false) {
  const avail = getShopAvailability();
  const s = state.settings;
  const stats = state.dailyStats;

  const badge = document.getElementById('header-status-badge');
  const closedBanner = document.getElementById('closed-banner');
  badge.textContent = avail.badgeText;
  badge.className = `text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0 ${avail.badgeClass}`;

  if (avail.canOrder) {
    closedBanner.classList.add('hidden');
  } else {
    document.getElementById('closed-banner-title').textContent = avail.closedTitle;
    document.getElementById('closed-banner-desc').textContent = avail.closedDesc;
    closedBanner.classList.remove('hidden');
  }

  const liveBar = document.getElementById('storefront-live-bar');
  const countdownPill = document.getElementById('live-countdown-pill');
  const quotaPill = document.getElementById('live-quota-pill');

  if (avail.countdownText) {
    countdownPill.textContent = avail.countdownText;
    countdownPill.classList.remove('hidden');
  } else {
    countdownPill.classList.add('hidden');
  }

  const orderCap = Number(s.dailyOrderCap || 0);
  const itemCap = Number(s.dailyItemCap || 0);
  const quotaParts = [];
  if (orderCap > 0) quotaParts.push(`เหลือ ${Math.max(0, orderCap - stats.orderCount)}/${orderCap} บิล`);
  if (itemCap > 0) quotaParts.push(`เหลือ ${Math.max(0, itemCap - stats.itemCount)}/${itemCap} ชิ้น`);

  if (quotaParts.length) {
    quotaPill.textContent = `🎒 โควตาวันนี้: ${quotaParts.join(' · ')}`;
    quotaPill.classList.remove('hidden');
  } else {
    quotaPill.classList.add('hidden');
  }

  liveBar.classList.toggle('hidden', !avail.countdownText && !quotaParts.length);

  if (forceRenderProducts || state.lastCanOrder !== avail.canOrder) {
    state.lastCanOrder = avail.canOrder;
    window.app?.renderProducts();
    updateCartBar();
  }
}

function subscribeDailyStats(dateKey) {
  if (state.unsubs.dailyStats) state.unsubs.dailyStats();
  state.currentDateKey = dateKey;
  state.unsubs.dailyStats = onSnapshot(doc(db, 'dailyStats', dateKey), (snap) => {
    state.dailyStats = snap.exists()
      ? { orderCount: Number(snap.data().orderCount || 0), itemCount: Number(snap.data().itemCount || 0) }
      : { orderCount: 0, itemCount: 0 };
    updateLiveAvailabilityUI();
  });
}

// ---------- แสดงผลหน้าร้าน, โปรไฟล์ และออเดอร์ของฉัน ----------
function updateMemberHeaderUI() {
  const loginBtn = document.getElementById('member-login-btn');
  const profBtn = document.getElementById('member-profile-btn');
  const myOrdBtn = document.getElementById('my-orders-btn');
  const avatarWrap = document.getElementById('header-avatar-wrap');
  const nickEl = document.getElementById('header-nickname');

  if (!state.user) {
    loginBtn.classList.remove('hidden');
    profBtn.classList.add('hidden');
    myOrdBtn.classList.add('hidden');
    return;
  }

  loginBtn.classList.add('hidden');
  profBtn.classList.remove('hidden');
  myOrdBtn.classList.remove('hidden');

  if (state.userProfile) {
    avatarWrap.innerHTML = renderAvatarContent(state.userProfile.photoData, '👤');
    nickEl.textContent = state.userProfile.nickname || 'โปรไฟล์';
  } else if (state.isAdmin) {
    avatarWrap.innerHTML = '👑';
    nickEl.textContent = 'แอดมิน';
  } else {
    avatarWrap.innerHTML = '📝';
    nickEl.textContent = 'ลงทะเบียน';
  }
}

function renderProfileView() {
  const p = state.userProfile;
  if (!p) return;
  document.getElementById('prof-view-avatar').innerHTML = renderAvatarContent(p.photoData, '👤');
  document.getElementById('prof-view-nickname').textContent = p.nickname || '-';
  document.getElementById('prof-view-classroom').textContent = p.classRoom || '-';
  document.getElementById('prof-view-firstname').textContent = p.firstName || '-';
  document.getElementById('prof-view-student-id').textContent = p.studentId || '-';
  document.getElementById('prof-view-contact').textContent = p.contact || '-';
  document.getElementById('prof-view-email').textContent = p.email || state.user?.email || '-';
}

function applySettingsToUI() {
  const s = state.settings;
  document.title = s.shopName;
  document.getElementById('header-shop-name').textContent = s.shopName;
  document.getElementById('header-cutoff-note').textContent = s.cutoffNote || '';
  document.getElementById('storefront-pickup-text').textContent = s.pickupLocation || 'ห้อง ม.5/1';
  document.getElementById('checkout-pickup-text').textContent = s.pickupLocation || 'ห้อง ม.5/1';
  document.getElementById('success-pickup-note').textContent =
    `มารับของตามวันที่เลือกที่ ${s.pickupLocation || 'ห้อง ม.5/1'} ได้เลยครับ เช็กสถานะได้ที่ปุ่ม "🧾 ออเดอร์"`;

  document.getElementById('set-shop-name').value = s.shopName || '';
  document.getElementById('set-pickup-location').value = s.pickupLocation || '';
  document.getElementById('set-invite-code').value = s.inviteCode || '';
  document.getElementById('set-promptpay-id').value = s.promptpayId || '';
  document.getElementById('set-promptpay-name').value = s.promptpayName || '';
  document.getElementById('set-cutoff-note').value = s.cutoffNote || '';
  document.getElementById('set-is-open').checked = !!s.isOpen;
  document.getElementById('set-auto-cutoff').checked = !!s.autoCutoffEnabled;
  document.getElementById('set-open-time').value = s.openTime || '06:00';
  document.getElementById('set-cutoff-time').value = s.cutoffTime || '21:00';
  document.getElementById('set-daily-order-cap').value = Number(s.dailyOrderCap || 0);
  document.getElementById('set-daily-item-cap').value = Number(s.dailyItemCap || 0);

  updateLiveAvailabilityUI(true);
  renderAllCalendars();
}

function renderCategories() {
  const catSet = new Set([
    ...(state.settings.categories || []),
    ...state.products.map(p => p.category).filter(Boolean)
  ]);
  state.displayCategories = ['ทั้งหมด', ...catSet];
  if (!state.displayCategories.includes(state.selectedCategory)) {
    state.selectedCategory = 'ทั้งหมด';
  }
  document.getElementById('category-tabs').innerHTML = state.displayCategories.map((c, idx) => `
    <button onclick="app.selectCategoryByIndex(${idx})"
      class="px-4 py-1.5 rounded-full text-xs font-medium shrink-0 transition ${state.selectedCategory === c ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600'}">
      ${escapeHtml(c)}
    </button>`).join('');
}

function renderAdminCategories() {
  const cats = state.settings.categories || [];
  const listEl = document.getElementById('admin-category-list');
  if (listEl) {
    listEl.innerHTML = cats.map((c, idx) => {
      const count = state.products.filter(p => p.category === c).length;
      return `
        <div class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-xs">
          <span class="font-medium text-slate-800">${escapeHtml(c)}</span>
          <span class="text-[11px] text-slate-400">(${count})</span>
          <button type="button" onclick="app.renameCategory(${idx})" title="เปลี่ยนชื่อหมวด" class="ml-1 text-blue-600 hover:text-blue-800">✏️</button>
          <button type="button" onclick="app.deleteCategory(${idx})" title="ลบหมวด" class="text-rose-500 hover:text-rose-700 font-bold">✕</button>
        </div>`;
    }).join('');
  }

  const selectEl = document.getElementById('prod-category');
  if (selectEl) {
    const currentVal = selectEl.value;
    const optionCats = [...cats];
    if (currentVal && !optionCats.includes(currentVal)) optionCats.push(currentVal);
    selectEl.innerHTML = optionCats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    if (currentVal && optionCats.includes(currentVal)) selectEl.value = currentVal;
  }
}

function updateCartBar() {
  let totalQty = 0;
  let totalPrice = 0;
  for (const [id, qty] of Object.entries(state.cart)) {
    const p = state.products.find(x => x.id === id);
    if (!p || qty <= 0) { delete state.cart[id]; continue; }
    if (qty > p.stock) state.cart[id] = p.stock;
    totalQty += state.cart[id];
    totalPrice += state.cart[id] * p.price;
  }
  const bar = document.getElementById('cart-bar');
  const avail = getShopAvailability();
  if (totalQty > 0 && avail.canOrder && !document.getElementById('storefront-view').classList.contains('hidden')) {
    bar.classList.remove('hidden');
    document.getElementById('cart-count-badge').textContent = totalQty;
    document.getElementById('cart-total-text').textContent = `฿${totalPrice.toLocaleString()}`;
  } else {
    bar.classList.add('hidden');
  }
}

function renderRequestsModal() {
  const box = document.getElementById('request-list');
  if (!box) return;
  if (!state.requests.length) {
    box.innerHTML = '<p class="text-center text-sm text-slate-400 py-8">ยังไม่มีใครรีเควสต์เลย เป็นคนแรกที่เสนอของที่อยากกินได้เลยครับ!</p>';
    return;
  }
  const myUid = state.user?.uid;
  box.innerHTML = state.requests.map(r => {
    const st = reqStatusMap[r.status] || reqStatusMap.open;
    const voters = Array.isArray(r.voters) ? r.voters : [];
    const voted = !!myUid && voters.includes(myUid);
    return `
      <div class="border rounded-2xl p-3 flex items-center justify-between gap-3 ${r.status === 'added' ? 'bg-emerald-50/40 border-emerald-200' : 'bg-white'}">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5 flex-wrap">
            <p class="font-semibold text-sm text-slate-900">${escapeHtml(r.name)}</p>
            <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full ${st.cls}">${st.label}</span>
          </div>
          ${r.note ? `<p class="text-xs text-slate-500 mt-0.5">${escapeHtml(r.note)}</p>` : ''}
          <p class="text-[11px] text-slate-400 mt-1">เสนอโดย ${escapeHtml(r.authorName || 'นักเรียน')} ${r.authorRoom ? `(${escapeHtml(r.authorRoom)})` : ''}</p>
        </div>
        <button onclick="app.toggleRequestVote('${r.id}')" class="shrink-0 flex flex-col items-center justify-center min-w-[54px] py-1.5 px-2.5 rounded-xl border transition ${voted ? 'bg-violet-600 text-white border-violet-600 shadow-sm' : 'bg-slate-50 hover:bg-violet-50 text-slate-700 border-slate-200'}">
          <span class="text-xs leading-none">${voted ? '❤️' : '👍'}</span>
          <span class="text-xs font-bold mt-0.5">${Number(r.voteCount || voters.length)}</span>
        </button>
      </div>`;
  }).join('');
}

function renderAdminRequests() {
  const box = document.getElementById('admin-requests-list');
  if (!box) return;
  if (!state.requests.length) {
    box.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ยังไม่มีรายการรีเควสต์จากเพื่อนครับ</div>';
    return;
  }
  box.innerHTML = state.requests.map(r => {
    const st = reqStatusMap[r.status] || reqStatusMap.open;
    const count = Number(r.voteCount || (r.voters || []).length);
    return `
      <div class="bg-white rounded-2xl border p-3.5 space-y-2.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="font-bold text-sm text-slate-900">${escapeHtml(r.name)}</span>
              <span class="text-[11px] px-2 py-0.5 rounded-full font-medium ${st.cls}">${st.label}</span>
            </div>
            ${r.note ? `<p class="text-xs text-slate-500 mt-0.5">📝 ${escapeHtml(r.note)}</p>` : ''}
            <p class="text-[11px] text-slate-400 mt-0.5">เสนอโดย ${escapeHtml(r.authorName || 'นักเรียน')} ${r.authorRoom ? `(${escapeHtml(r.authorRoom)})` : ''}</p>
          </div>
          <span class="shrink-0 px-3 py-1 rounded-xl bg-violet-50 text-violet-700 font-bold text-sm border border-violet-200">👍 ${count}</span>
        </div>
        <div class="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
          <button onclick="app.setRequestStatus('${r.id}', 'open')" class="text-xs px-2.5 py-1 rounded-lg ${r.status === 'open' ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'}">รอพิจารณา</button>
          <button onclick="app.setRequestStatus('${r.id}', 'planned')" class="text-xs px-2.5 py-1 rounded-lg ${r.status === 'planned' ? 'bg-amber-500 text-white' : 'bg-amber-50 text-amber-800'}">🔥 กำลังหามาลง</button>
          <button onclick="app.setRequestStatus('${r.id}', 'added')" class="text-xs px-2.5 py-1 rounded-lg ${r.status === 'added' ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700'}">✅ ลงขายแล้ว</button>
          <button onclick="app.deleteRequest('${r.id}')" class="ml-auto text-xs px-2.5 py-1 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100">ลบ</button>
        </div>
      </div>`;
  }).join('');
}

function refreshCheckoutSummary() {
  const itemsEl = document.getElementById('checkout-items');
  let subtotal = 0;
  const rows = [];
  for (const [id, qty] of Object.entries(state.cart)) {
    const p = state.products.find(x => x.id === id);
    if (!p || qty <= 0) continue;
    subtotal += p.price * qty;
    rows.push(`<div class="flex justify-between py-1 border-b border-slate-100">
      <span>${escapeHtml(p.name)} <span class="text-slate-400">x ${qty}</span></span>
      <span class="font-medium">฿${(p.price * qty).toLocaleString()}</span>
    </div>`);
  }
  itemsEl.innerHTML = rows.join('');

  let discount = 0;
  if (state.appliedCoupon) {
    const minSpend = Number(state.appliedCoupon.minSpend || 0);
    if (subtotal < minSpend) state.appliedCoupon = null;
    else discount = calculateCouponDiscount(state.appliedCoupon, subtotal);
  }
  const finalTotal = Math.max(0, subtotal - discount);

  const subRow = document.getElementById('checkout-subtotal-row');
  const discRow = document.getElementById('checkout-discount-row');
  if (discount > 0 && state.appliedCoupon) {
    subRow.classList.remove('hidden');
    discRow.classList.remove('hidden');
    document.getElementById('checkout-subtotal').textContent = `฿${subtotal.toLocaleString()}`;
    const desc = state.appliedCoupon.type === 'percent' ? `${state.appliedCoupon.value}%` : `฿${state.appliedCoupon.value}`;
    document.getElementById('checkout-discount-label').textContent = `ส่วนลด (${state.appliedCoupon.code} · ${desc})`;
    document.getElementById('checkout-discount').textContent = `-฿${discount.toLocaleString()}`;
  } else {
    subRow.classList.add('hidden');
    discRow.classList.add('hidden');
  }
  document.getElementById('checkout-total').textContent = `฿${finalTotal.toLocaleString()}`;

  const ppBox = document.getElementById('promptpay-box');
  const slipBox = document.getElementById('slip-box');
  const slipInput = document.getElementById('slip-input');

  if (finalTotal > 0) {
    ppBox.classList.remove('hidden');
    slipBox.classList.remove('hidden');
    slipInput.required = true;

    const qrContainer = document.getElementById('promptpay-qr');
    qrContainer.innerHTML = '';
    const payload = generatePromptPayPayload(state.settings.promptpayId, finalTotal);
    if (payload) {
      new QRCode(qrContainer, { text: payload, width: 200, height: 200, correctLevel: QRCode.CorrectLevel.M });
      document.getElementById('promptpay-info').innerHTML =
        `<strong>${escapeHtml(state.settings.promptpayName)}</strong><br>พร้อมเพย์: ${escapeHtml(state.settings.promptpayId)} · ยอดสุทธิ ฿${finalTotal.toLocaleString()}`;
    } else {
      qrContainer.innerHTML = '<p class="text-xs text-rose-500 p-4">แอดมินยังไม่ได้ตั้งค่าเบอร์พร้อมเพย์ให้ถูกต้อง</p>';
    }
  } else {
    ppBox.classList.add('hidden');
    slipBox.classList.add('hidden');
    slipInput.required = false;
  }
}

function renderMyOrders() {
  const banner = document.getElementById('reschedule-alert-banner');
  const needCount = state.myOrders.filter(o => o.needsReschedule && (o.status === 'pending' || o.status === 'confirmed')).length;
  if (banner) banner.classList.toggle('hidden', needCount === 0);

  const box = document.getElementById('my-orders-list');
  if (!box) return;
  if (!state.myOrders.length) {
    box.innerHTML = '<p class="text-center text-sm text-slate-400 py-8">ยังไม่มีประวัติการสั่งซื้อครับ</p>';
    return;
  }
  box.innerHTML = state.myOrders.map(o => {
    const st = statusMap[o.status] || statusMap.pending;
    const isActive = o.status === 'pending' || o.status === 'confirmed';
    const deliveryText = o.needsReschedule
      ? `<span class="text-rose-600 font-semibold">⚠️ วันเดิม (${formatThaiDate(o.rescheduleFrom)}) งดส่ง — กรุณาเลือกวันใหม่</span>`
      : `📅 นัดรับ: <strong>${formatThaiDate(o.deliveryDate)}</strong>`;
    return `
      <div class="border rounded-2xl p-3.5 space-y-2.5 ${o.needsReschedule ? 'bg-rose-50/70 border-rose-300' : 'bg-slate-50/70'}">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <span class="font-bold text-sm text-orange-600">${escapeHtml(o.orderCode || o.id.slice(0, 6))}</span>
          <div class="flex items-center gap-1.5 flex-wrap">
            ${o.needsReschedule ? `<span class="text-[11px] px-2.5 py-0.5 rounded-full font-semibold bg-rose-600 text-white">ต้องเลือกวันใหม่</span>` : ''}
            ${isActive && !o.needsReschedule && o.packed ? `<span class="text-[11px] px-2.5 py-0.5 rounded-full font-semibold bg-violet-100 text-violet-700">🛍️ จัดถุงพร้อมรับแล้ว</span>` : ''}
            <span class="text-[11px] px-2.5 py-0.5 rounded-full font-medium ${st.cls}">${st.label}</span>
          </div>
        </div>
        <p class="text-xs text-slate-600">${deliveryText} · 📍 ${escapeHtml(o.pickup || 'ห้อง ม.5/1')}</p>
        <div class="bg-white rounded-xl p-2.5 text-xs space-y-1 border border-slate-100">
          ${(o.items || []).map(it => `<div class="flex justify-between"><span>${escapeHtml(it.name)} x ${it.qty}</span><span>฿${(it.price * it.qty).toLocaleString()}</span></div>`).join('')}
          ${o.discount > 0 ? `<div class="flex justify-between text-emerald-700 font-medium border-t pt-1 mt-1"><span>🎟️ โค้ด ${escapeHtml(o.couponCode || '')}</span><span>-฿${Number(o.discount).toLocaleString()}</span></div>` : ''}
        </div>
        <div class="flex justify-between items-center pt-1 gap-2 flex-wrap">
          <div class="min-w-0">
            <p class="text-sm font-bold text-slate-900">รวม ฿${Number(o.total || 0).toLocaleString()}</p>
            ${o.note ? `<p class="text-[11px] text-slate-500 truncate">📝 ${escapeHtml(o.note)}</p>` : ''}
          </div>
          <div class="flex gap-1.5">
            ${o.needsReschedule && isActive ? `<button onclick="app.openRescheduleModal('${o.id}')" class="text-xs font-semibold px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white">📅 เลือกวันรับใหม่</button>` : ''}
            <button onclick="app.reorder('${o.id}')" class="text-xs font-semibold px-3 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white">🔁 สั่งซ้ำ</button>
          </div>
        </div>
      </div>`;
  }).join('');
}

// ---------- แสดงผลหลังบ้าน: จัดของ / ถังขยะ / กำไร / โค้ด / สต็อก ----------
function renderPickingList() {
  const box = document.getElementById('admin-tab-picking');
  if (!box) return;

  const activeOrders = state.orders.filter(o => !o.needsReschedule && !o.isTrashed && (o.status === 'pending' || o.status === 'confirmed'));
  const confirmedOrders = activeOrders.filter(o => o.status === 'confirmed');
  const pendingOrders = activeOrders.filter(o => o.status === 'pending');
  const packedCount = activeOrders.filter(o => o.packed).length;

  const totals = {};
  let confirmedMoney = 0;
  confirmedOrders.forEach(o => { confirmedMoney += Number(o.total || 0); });
  activeOrders.forEach(o => {
    (o.items || []).forEach(it => {
      totals[it.name] = (totals[it.name] || 0) + Number(it.qty || 0);
    });
  });

  const todayKey = 'picked_' + state.currentDateKey;
  const pickedMap = JSON.parse(localStorage.getItem(todayKey) || '{}');
  const entries = Object.entries(totals).sort((a, b) => b[1] - a[1]);

  box.innerHTML = `
    <div class="grid grid-cols-3 gap-2.5">
      <div class="bg-white p-3.5 rounded-2xl border">
        <p class="text-[11px] text-slate-500">ล็อตนี้ (ยืนยัน/รอตรวจ)</p>
        <p class="text-xl sm:text-2xl font-bold text-slate-900">
          <span class="text-blue-600">${confirmedOrders.length}</span>
          <span class="text-sm text-slate-400">/</span>
          <span class="text-amber-600">${pendingOrders.length}</span>
        </p>
      </div>
      <div class="bg-white p-3.5 rounded-2xl border">
        <p class="text-[11px] text-slate-500">จัดใส่ถุงแล้ว</p>
        <p class="text-xl sm:text-2xl font-bold text-violet-600">${packedCount}/${activeOrders.length}</p>
      </div>
      <div class="bg-white p-3.5 rounded-2xl border">
        <p class="text-[11px] text-slate-500">ยอดที่ยืนยันแล้ว</p>
        <p class="text-xl sm:text-2xl font-bold text-emerald-600">฿${confirmedMoney.toLocaleString()}</p>
      </div>
    </div>

    ${pendingOrders.length > 0 ? `
      <div class="px-3.5 py-2.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs">
        ⚠️ มีออเดอร์ <strong>รอตรวจสลิป ${pendingOrders.length} บิล</strong> — ไปตรวจและกดยืนยันยอดในแท็บ <strong>📦 ออเดอร์</strong> ก่อนกดเสร็จสิ้นล็อตนะครับ
      </div>` : ''}

    <div class="bg-white p-4 rounded-2xl border space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="font-bold text-sm">📋 รวมของที่ต้องหยิบจากชั้นที่บ้าน</h3>
        ${confirmedOrders.length > 0 ? `
          <button onclick="app.completePickingLot()" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition">
            ✅ เสร็จสิ้นล็อตนี้ (${confirmedOrders.length} บิล)
          </button>` : ''}
      </div>

      ${entries.length === 0 ? '<p class="text-sm text-slate-400 py-4 text-center">ยังไม่มีรายการที่ต้องจัดของครับ</p>' :
        entries.map(([name, qty]) => {
          const checked = !!pickedMap[name];
          return `
            <label class="flex items-center justify-between p-3 rounded-xl border ${checked ? 'bg-emerald-50 border-emerald-200 line-through text-slate-400' : 'bg-slate-50'} cursor-pointer">
              <div class="flex items-center gap-3">
                <input type="checkbox" ${checked ? 'checked' : ''} onchange="app.togglePicked(this.dataset.name)" data-name="${escapeHtml(name)}" class="w-5 h-5 accent-emerald-600">
                <span class="text-sm font-medium">${escapeHtml(name)}</span>
              </div>
              <span class="font-bold text-orange-600 text-base">x ${qty}</span>
            </label>`;
        }).join('')}

      ${confirmedOrders.length > 0
        ? `<button onclick="app.completePickingLot()" class="w-full mt-2 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition">
            ✅ เสร็จสิ้นล็อตนี้ — ย้าย ${confirmedOrders.length} บิลที่ยืนยันแล้วไปหมวด "สำเร็จ"
          </button>`
        : (activeOrders.length > 0
            ? `<button disabled class="w-full mt-2 py-3 rounded-2xl bg-slate-100 text-slate-400 text-xs font-medium cursor-not-allowed">
                กรุณากดยืนยันสลิปในแท็บ "📦 ออเดอร์" ก่อนกดเสร็จสิ้นล็อต
              </button>`
            : '')
      }
    </div>`;
}

function renderAdminTrash() {
  const sumEl = document.getElementById('admin-trash-summary');
  const listEl = document.getElementById('admin-trash-list');
  if (!listEl) return;

  const trashed = state.orders
    .filter(o => !!o.isTrashed)
    .sort((a, b) => (b.trashedAtMs || 0) - (a.trashedAtMs || 0));

  sumEl.textContent = `มี ${trashed.length} บิลในถังขยะ · ลบถาวรอัตโนมัติเมื่อครบ ${RETENTION_DAYS} วัน`;

  if (!trashed.length) {
    listEl.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ถังขยะว่างเปล่าครับ</div>';
    return;
  }

  listEl.innerHTML = trashed.map(o => {
    const st = statusMap[o.status] || statusMap.pending;
    const daysLeft = getDaysRemaining(o.trashedAtMs);
    const timeStr = o.createdAt?.toDate ? o.createdAt.toDate().toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '-';
    return `
      <div class="bg-white rounded-2xl border border-rose-200/80 p-4 space-y-2.5 opacity-90">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-bold text-sm text-slate-700 line-through">${escapeHtml(o.orderCode || o.id.slice(0, 6))}</span>
              <span class="text-[11px] px-2 py-0.5 rounded-full font-medium ${st.cls}">${st.label}</span>
              ${o.deliveryDate ? `<span class="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">📅 ${formatThaiDate(o.deliveryDate)}</span>` : ''}
              <span class="text-[11px] px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 font-medium">⏳ ลบถาวรใน ${daysLeft} วัน</span>
            </div>
            <p class="font-semibold text-sm mt-1 text-slate-700">${escapeHtml(o.customerName)} · ${escapeHtml(o.room)}</p>
            <p class="text-xs text-slate-400">🕒 สั่งเมื่อ ${timeStr}</p>
          </div>
          <span class="font-bold text-base text-slate-600">฿${Number(o.total || 0).toLocaleString()}</span>
        </div>
        <div class="bg-slate-50 rounded-xl p-2 text-xs space-y-0.5 text-slate-500">
          ${(o.items || []).map(it => `<div class="flex justify-between"><span>${escapeHtml(it.name)} x ${it.qty}</span><span>฿${(it.price * it.qty).toLocaleString()}</span></div>`).join('')}
        </div>
        <div class="flex flex-wrap gap-2 pt-1">
          <button onclick="app.restoreOrder('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-medium">♻️ กู้คืนออเดอร์</button>
          <button onclick="app.permanentDeleteOrder('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-medium">❌ ลบถาวรทันที</button>
        </div>
      </div>`;
  }).join('');
}

function renderAdminDashboard() {
  const box = document.getElementById('admin-tab-dashboard');
  if (!box) return;

  const period = state.dashboardPeriod;
  const todayKey = state.currentDateKey;
  const nonTrashed = state.orders.filter(o => !o.isTrashed);

  const verifiedOrders = nonTrashed.filter(o => o.status === 'confirmed' || o.status === 'delivered');
  const pendingOrders = nonTrashed.filter(o => o.status === 'pending');
  const pendingSum = pendingOrders.reduce((s, o) => s + Number(o.total || 0), 0);

  const filtered = verifiedOrders.filter(o => {
    if (period === 'all') return true;
    const diff = dateKeyDiffDays(todayKey, getOrderDateKey(o));
    if (period === 'today') return diff === 0;
    if (period === '7d') return diff >= 0 && diff < 7;
    if (period === '30d') return diff >= 0 && diff < 30;
    return true;
  });

  const nameToId = {};
  state.products.forEach(p => { nameToId[p.name] = p.id; });

  let revenue = 0;
  let totalCost = 0;
  let totalDiscount = 0;
  let totalItemsSold = 0;
  let missingCostCount = 0;
  const productStats = {};

  filtered.forEach(o => {
    revenue += Number(o.total || 0);
    totalDiscount += Number(o.discount || 0);
    (o.items || []).forEach(it => {
      const qty = Number(it.qty || 0);
      const pid = it.productId || nameToId[it.name];
      const hasCost = pid && state.productCosts[pid] !== undefined && state.productCosts[pid] !== '';
      const unitCost = hasCost ? Number(state.productCosts[pid] || 0) : 0;
      if (!hasCost) missingCostCount++;

      totalItemsSold += qty;
      totalCost += unitCost * qty;

      if (!productStats[it.name]) productStats[it.name] = { name: it.name, qty: 0, revenue: 0 };
      productStats[it.name].qty += qty;
      productStats[it.name].revenue += Number(it.price || 0) * qty;
    });
  });

  const profit = revenue - totalCost;
  const marginPct = revenue > 0 ? ((profit / revenue) * 100).toFixed(1) : '0.0';
  const topProducts = Object.values(productStats).sort((a, b) => b.qty - a.qty).slice(0, 5);
  const maxTopQty = topProducts[0]?.qty || 1;

  const last7 = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(todayKey + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - i);
    const dk = d.toISOString().slice(0, 10);
    const dayOrders = verifiedOrders.filter(o => getOrderDateKey(o) === dk);
    const dayRev = dayOrders.reduce((s, o) => s + Number(o.total || 0), 0);
    last7.push({ dk, label: dk.slice(5).replace('-', '/'), count: dayOrders.length, rev: dayRev });
  }
  const maxDayRev = Math.max(1, ...last7.map(x => x.rev));

  const periodBtns = [
    ['today', 'วันนี้'], ['7d', '7 วันล่าสุด'], ['30d', '30 วันล่าสุด'], ['all', 'ทั้งหมด']
  ].map(([k, lbl]) => `
    <button onclick="app.setDashboardPeriod('${k}')" class="px-3 py-1.5 rounded-full text-xs font-medium ${period === k ? 'bg-slate-900 text-white' : 'bg-white border text-slate-600'}">${lbl}</button>
  `).join('');

  box.innerHTML = `
    <div class="flex items-center justify-between flex-wrap gap-2">
      <h3 class="font-bold text-sm text-slate-900">📊 สรุปยอดขาย & กำไรสุทธิ</h3>
      <div class="flex gap-1.5 flex-wrap">${periodBtns}</div>
    </div>

    <div class="px-3.5 py-2.5 rounded-2xl bg-blue-50 border border-blue-200 text-blue-900 text-xs">
      🛡️ <strong>นับเฉพาะบิลที่ยืนยันสลิปแล้วเท่านั้น</strong>
      ${pendingOrders.length > 0
        ? ` — ตอนนี้ยังมี <strong>${pendingOrders.length} บิลรอตรวจสลิป (฿${pendingSum.toLocaleString()})</strong> ที่ยังไม่ถูกนับเป็นรายได้`
        : ' — ไม่มีบิลค้างตรวจสลิป'}
    </div>

    ${missingCostCount > 0 ? `
      <div class="px-3.5 py-2.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs">
        💡 มีสินค้าบางรายการยังไม่ได้ใส่ <strong>"ราคาทุน"</strong> — กดไปกรอกในแท็บ <strong>🏷️ สต็อก</strong> เพื่อให้คำนวณกำไรสุทธิได้เป๊ะครับ
      </div>` : ''}

    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
      <div class="bg-white p-4 rounded-2xl border">
        <p class="text-xs text-slate-500">รายได้จริง (ยืนยันแล้ว)</p>
        <p class="text-xl sm:text-2xl font-bold text-orange-600 mt-0.5">฿${revenue.toLocaleString()}</p>
        <p class="text-[11px] text-slate-400 mt-0.5">${filtered.length} บิล · ${totalItemsSold} ชิ้น</p>
      </div>
      <div class="bg-white p-4 rounded-2xl border">
        <p class="text-xs text-slate-500">ต้นทุนรวม</p>
        <p class="text-xl sm:text-2xl font-bold text-slate-700 mt-0.5">฿${Number(totalCost.toFixed(2)).toLocaleString()}</p>
        <p class="text-[11px] text-slate-400 mt-0.5">เฉพาะบิลที่ยืนยันแล้ว</p>
      </div>
      <div class="bg-white p-4 rounded-2xl border border-emerald-200 bg-emerald-50/30">
        <p class="text-xs text-emerald-700 font-medium">กำไรสุทธิ</p>
        <p class="text-xl sm:text-2xl font-bold ${profit >= 0 ? 'text-emerald-600' : 'text-rose-600'} mt-0.5">฿${Number(profit.toFixed(2)).toLocaleString()}</p>
        <p class="text-[11px] text-emerald-700 mt-0.5">อัตรากำไร ${marginPct}%</p>
      </div>
      <div class="bg-white p-4 rounded-2xl border">
        <p class="text-xs text-slate-500">ส่วนลดที่ใช้ไป</p>
        <p class="text-xl sm:text-2xl font-bold text-violet-600 mt-0.5">฿${totalDiscount.toLocaleString()}</p>
        <p class="text-[11px] text-slate-400 mt-0.5">จากโค้ดส่วนลดทั้งหมด</p>
      </div>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
      <div class="bg-white p-4 rounded-2xl border space-y-3">
        <h4 class="font-bold text-sm">🏆 Top 5 สินค้าขายดี</h4>
        ${topProducts.length === 0 ? '<p class="text-xs text-slate-400 py-4 text-center">ยังไม่มีข้อมูลยอดขายที่ยืนยันแล้วในช่วงเวลานี้</p>' :
          topProducts.map((tp, idx) => {
            const pct = Math.round((tp.qty / maxTopQty) * 100);
            return `
              <div class="space-y-1">
                <div class="flex justify-between text-xs">
                  <span class="font-medium text-slate-800 truncate">${idx + 1}. ${escapeHtml(tp.name)}</span>
                  <span class="shrink-0 text-slate-600 font-semibold">${tp.qty} ชิ้น · ฿${tp.revenue.toLocaleString()}</span>
                </div>
                <div class="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div class="h-full bg-orange-500 rounded-full" style="width:${pct}%"></div>
                </div>
              </div>`;
          }).join('')}
      </div>

      <div class="bg-white p-4 rounded-2xl border space-y-2.5">
        <h4 class="font-bold text-sm">📅 รายได้รายวัน (7 วันล่าสุด)</h4>
        <div class="space-y-2">
          ${last7.map(d => {
            const pct = d.rev > 0 ? Math.max(4, Math.round((d.rev / maxDayRev) * 100)) : 0;
            return `
              <div class="flex items-center gap-2 text-xs">
                <span class="w-12 text-slate-500 shrink-0">${d.label}</span>
                <div class="flex-1 h-4 bg-slate-100 rounded-lg overflow-hidden">
                  <div class="h-full bg-emerald-500 rounded-lg transition-all" style="width:${pct}%"></div>
                </div>
                <span class="w-24 text-right font-medium text-slate-700 shrink-0">฿${d.rev.toLocaleString()} (${d.count})</span>
              </div>`;
          }).join('')}
        </div>
      </div>
    </div>`;
}

function renderAdminCoupons() {
  const box = document.getElementById('admin-coupons-list');
  if (!box) return;
  if (!state.coupons.length) {
    box.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ยังไม่มีโค้ดส่วนลด ลองสร้างโค้ดเปิดร้านด้านบนได้เลยครับ</div>';
    return;
  }
  box.innerHTML = state.coupons.map(c => {
    const valText = c.type === 'percent' ? `ลด ${c.value}%` : `ลด ฿${c.value}`;
    const minText = Number(c.minSpend || 0) > 0 ? `ขั้นต่ำ ฿${c.minSpend}` : 'ไม่มีขั้นต่ำ';
    const maxText = Number(c.maxUses || 0) > 0 ? `ใช้แล้ว ${Number(c.usedCount || 0)}/${c.maxUses}` : `ใช้แล้ว ${Number(c.usedCount || 0)} ครั้ง`;
    return `
      <div class="bg-white rounded-2xl border p-3.5 flex items-center justify-between gap-2 ${c.active ? '' : 'opacity-60'}">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-bold text-sm px-2.5 py-0.5 rounded-lg bg-orange-100 text-orange-700 tracking-wide">${escapeHtml(c.code || c.id)}</span>
            <span class="font-semibold text-sm text-slate-900">${valText}</span>
            <span class="text-[11px] px-2 py-0.5 rounded-full ${c.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}">${c.active ? 'เปิดใช้งาน' : 'ปิดอยู่'}</span>
          </div>
          <p class="text-xs text-slate-500 mt-1">${minText} · ${maxText}</p>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button onclick="app.toggleCouponActive('${c.id}')" class="text-xs px-2.5 py-1.5 rounded-xl ${c.active ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'} font-medium">${c.active ? 'ปิด' : 'เปิด'}</button>
          <button onclick="app.deleteCoupon('${c.id}')" class="text-xs px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-600">ลบ</button>
        </div>
      </div>`;
  }).join('');
}

function renderAdminStock() {
  const box = document.getElementById('admin-stock-list');
  if (!box) return;
  if (!state.products.length) {
    box.innerHTML = '<div class="bg-white rounded-2xl border p-6 text-center text-sm text-slate-400">ยังไม่มีสินค้า กดปุ่ม "✨ ลงสินค้าตัวอย่าง" ด้านบนเพื่อเริ่มต้นได้เลยครับ</div>';
    return;
  }
  box.innerHTML = state.products.map(p => {
    const cost = state.productCosts[p.id];
    const hasCost = cost !== undefined && cost !== '';
    const unitProfit = hasCost ? (Number(p.price) - Number(cost)) : null;
    return `
      <div class="bg-white rounded-2xl border p-3 flex items-center justify-between gap-2.5">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-12 h-12 rounded-xl bg-orange-50/70 border border-slate-100 flex items-center justify-center overflow-hidden text-2xl shrink-0">
            ${renderProductThumb(p)}
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <p class="font-semibold text-sm truncate">${escapeHtml(p.name)}</p>
              ${p.badge ? `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${getBadgeStyle(p.badge)}">${escapeHtml(p.badge)}</span>` : ''}
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              ${escapeHtml(p.category)} · ขาย ฿${p.price}
              ${hasCost ? `· <span class="text-emerald-700">ทุน ฿${cost} (กำไร ฿${Number(unitProfit.toFixed(2))})</span>` : '· <span class="text-amber-600">ยังไม่ลงทุน</span>'}
              · คงเหลือ <strong class="${p.stock <= 3 ? 'text-rose-600' : 'text-emerald-600'}">${p.stock}</strong>
            </p>
          </div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button onclick="app.adjustStock('${p.id}', -1)" class="w-7 h-8 rounded-lg bg-slate-100 font-bold">-</button>
          <button onclick="app.adjustStock('${p.id}', 1)" class="w-7 h-8 rounded-lg bg-slate-100 font-bold">+</button>
          <button onclick="app.adjustStock('${p.id}', 5)" class="px-2 h-8 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-bold">+5</button>
          <button onclick="app.editProduct('${p.id}')" class="px-2.5 h-8 rounded-lg bg-blue-50 text-blue-700 text-xs">แก้</button>
          <button onclick="app.deleteProduct('${p.id}')" class="px-2.5 h-8 rounded-lg bg-rose-50 text-rose-600 text-xs">ลบ</button>
        </div>
      </div>`;
  }).join('');
}

// ---------- ฟังก์ชันที่ผูกกับปุ่มใน HTML (window.app) ----------
window.app = {
  // ---------- ระบบปฏิทินวันจัดส่ง & เลื่อนวันหยุดกะทันหัน ----------
  shiftCalMonth(calKey, delta) {
    state.calOffset[calKey] = (state.calOffset[calKey] || 0) + delta;
    renderAllCalendars();
  },

  selectCheckoutDate(dateKey) {
    state.selectedDeliveryDate = dateKey;
    renderAllCalendars();
  },

  setOrderDateFilter(dateKey) {
    state.orderDateFilter = dateKey;
    this.renderAdminOrders();
  },

  async toggleAdminDeliveryDate(dateKey) {
    if (!state.isAdmin || isWeekendKey(dateKey)) return;
    const current = [...(state.settings.closedDeliveryDates || [])];
    const isCurrentlyClosed = current.includes(dateKey);

    if (isCurrentlyClosed) {
      const next = current.filter(d => d !== dateKey);
      await setDoc(doc(db, 'settings', 'shop'), { closedDeliveryDates: next }, { merge: true });
      return;
    }

    const affected = state.orders.filter(o =>
      !o.isTrashed && !o.needsReschedule && o.deliveryDate === dateKey &&
      (o.status === 'pending' || o.status === 'confirmed')
    );

    if (affected.length > 0) {
      if (confirm(`วัน ${formatThaiDate(dateKey)} มีออเดอร์นัดส่งอยู่ ${affected.length} บิล\n\nกด OK เพื่อ "งดส่งวันนี้ + ส่งบิลกลับให้ลูกค้าเลือกวันใหม่"`)) {
        await this.cancelDeliveryDate(dateKey);
      }
      return;
    }

    await setDoc(doc(db, 'settings', 'shop'), { closedDeliveryDates: [...current, dateKey] }, { merge: true });
  },

  async cancelSelectedDeliveryDate() {
    if (state.orderDateFilter === 'all' || state.orderDateFilter === 'reschedule') return;
    await this.cancelDeliveryDate(state.orderDateFilter);
  },

  async cancelDeliveryDate(dateKey) {
    const affected = state.orders.filter(o =>
      !o.isTrashed && !o.needsReschedule && o.deliveryDate === dateKey &&
      (o.status === 'pending' || o.status === 'confirmed')
    );
    if (!confirm(`ยืนยันงดส่งวัน ${formatThaiDate(dateKey)}?\n• ระบบจะปิดวันนี้บนปฏิทินอัตโนมัติ\n• ส่งคืน ${affected.length} บิลให้ลูกค้าเลือกวันรับใหม่ (ภายใน 7 วัน)`)) return;

    try {
      const closed = new Set(state.settings.closedDeliveryDates || []);
      closed.add(dateKey);
      await setDoc(doc(db, 'settings', 'shop'), { closedDeliveryDates: [...closed] }, { merge: true });

      for (const o of affected) {
        await updateDoc(doc(db, 'orders', o.id), {
          needsReschedule: true,
          rescheduleFrom: dateKey,
          deliveryDate: '',
          packed: false
        });
      }
      state.orderDateFilter = 'all';
      alert(`ยกเลิกการจัดส่งวัน ${formatThaiDate(dateKey)} และแจ้งลูกค้าทั้ง ${affected.length} บิลเรียบร้อยครับ!`);
    } catch (err) {
      alert('ยกเลิกไม่สำเร็จ: ' + err.message);
    }
  },

  openRescheduleModal(orderId) {
    const o = state.myOrders.find(x => x.id === orderId);
    if (!o) return;
    state.rescheduleOrderId = orderId;
    state.calOffset.reschedule = 0;
    state.rescheduleDate = getFirstAvailableDeliveryDate(state.currentDateKey, state.settings.closedDeliveryDates);
    document.getElementById('reschedule-order-info').textContent =
      `บิล ${o.orderCode} (วันเดิม ${formatThaiDate(o.rescheduleFrom)} งดจัดส่ง)`;
    document.getElementById('reschedule-modal').classList.remove('hidden');
    renderAllCalendars();
  },

  closeRescheduleModal() {
    state.rescheduleOrderId = null;
    document.getElementById('reschedule-modal').classList.add('hidden');
  },

  selectRescheduleDate(dateKey) {
    state.rescheduleDate = dateKey;
    renderAllCalendars();
  },

  async confirmReschedule() {
    if (!state.rescheduleOrderId || !state.rescheduleDate) {
      return alert('กรุณาเลือกวันจัดส่งใหม่ก่อนครับ');
    }
    if (!isSelectableDeliveryDate(state.rescheduleDate, state.currentDateKey, state.settings.closedDeliveryDates)) {
      return alert('วันที่เลือกไม่เปิดให้บริการแล้ว กรุณาเลือกวันอื่นครับ');
    }
    try {
      await updateDoc(doc(db, 'orders', state.rescheduleOrderId), {
        deliveryDate: state.rescheduleDate,
        needsReschedule: false,
        rescheduledAt: serverTimestamp()
      });
      alert(`เปลี่ยนวันรับของเป็น ${formatThaiDate(state.rescheduleDate)} เรียบร้อยแล้วครับ!`);
      this.closeRescheduleModal();
    } catch (err) {
      alert('บันทึกวันใหม่ไม่สำเร็จ: ' + err.message);
    }
  },

  // ---------- หน้าร้าน & ตะกร้า ----------
  selectCategoryByIndex(idx) {
    state.selectedCategory = state.displayCategories[idx] || 'ทั้งหมด';
    renderCategories();
    this.renderProducts();
  },

  renderProducts() {
    const kw = (document.getElementById('search-input')?.value || '').trim().toLowerCase();
    const list = state.products.filter(p =>
      (state.selectedCategory === 'ทั้งหมด' || p.category === state.selectedCategory) &&
      (!kw || (p.name || '').toLowerCase().includes(kw))
    );
    const grid = document.getElementById('products-grid');
    if (!grid) return;
    if (!list.length) {
      grid.innerHTML = '<div class="col-span-full text-center py-12 text-slate-400 text-sm">ไม่พบสินค้าในหมวดนี้</div>';
      return;
    }
    const avail = getShopAvailability();
    grid.innerHTML = list.map(p => {
      const inCart = state.cart[p.id] || 0;
      const out = p.stock <= 0;
      return `
        <div class="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col justify-between gap-2 ${out ? 'opacity-60' : ''}">
          <div>
            ${renderProductMedia(p, 'h-32')}
            <p class="font-semibold text-sm text-slate-900 mt-2 line-clamp-2">${escapeHtml(p.name)}</p>
            <div class="flex items-center justify-between mt-1">
              <span class="font-bold text-orange-600">฿${p.price}</span>
              <span class="text-[11px] ${out ? 'text-rose-500 font-semibold' : 'text-slate-400'}">${out ? 'หมดแล้ว' : `เหลือ ${p.stock}`}</span>
            </div>
          </div>
          ${out || !avail.canOrder
            ? `<button disabled class="w-full py-2 rounded-xl bg-slate-100 text-slate-400 text-xs font-medium">${out ? 'สินค้าหมด' : avail.badgeText}</button>`
            : inCart === 0
              ? `<button onclick="app.changeCart('${p.id}', 1)" class="w-full py-2 rounded-xl bg-orange-50 hover:bg-orange-500 hover:text-white text-orange-600 text-xs font-semibold transition">+ ใส่ตะกร้า</button>`
              : `<div class="flex items-center justify-between bg-orange-500 text-white rounded-xl p-1">
                  <button onclick="app.changeCart('${p.id}', -1)" class="w-7 h-7 rounded-lg bg-white/20 font-bold">-</button>
                  <span class="font-bold text-sm">${inCart}</span>
                  <button onclick="app.changeCart('${p.id}', 1)" class="w-7 h-7 rounded-lg bg-white/20 font-bold">+</button>
                </div>`
          }
        </div>`;
    }).join('');
  },

  changeCart(id, delta) {
    const p = state.products.find(x => x.id === id);
    if (!p) return;
    const next = (state.cart[id] || 0) + delta;
    if (next <= 0) delete state.cart[id];
    else if (next <= p.stock) state.cart[id] = next;
    else alert(`สินค้าเหลือแค่ ${p.stock} ชิ้นครับ`);
    this.renderProducts();
    updateCartBar();
  },

  // ---------- กล่องรีเควสต์ ----------
  openRequestModal() {
    renderRequestsModal();
    document.getElementById('request-modal').classList.remove('hidden');
  },
  closeRequestModal() {
    document.getElementById('request-modal').classList.add('hidden');
  },
  async submitRequest(e) {
    e.preventDefault();
    if (!state.user) {
      alert('กรุณาเข้าสู่ระบบสมาชิกก่อนส่งรีเควสต์ครับ');
      this.closeRequestModal();
      this.openMemberAuth();
      return;
    }
    const nameInput = document.getElementById('req-item-name');
    const noteInput = document.getElementById('req-item-note');
    const name = nameInput.value.trim();
    if (!name) return;
    try {
      await addDoc(collection(db, 'requests'), {
        name,
        note: noteInput.value.trim(),
        userId: state.user.uid,
        authorName: state.userProfile?.nickname || (state.isAdmin ? 'เจ้าของร้าน' : 'นักเรียน'),
        authorRoom: state.userProfile?.classRoom || '',
        voters: [state.user.uid],
        voteCount: 1,
        status: 'open',
        createdAt: serverTimestamp()
      });
      nameInput.value = '';
      noteInput.value = '';
    } catch (err) {
      alert('ส่งรีเควสต์ไม่สำเร็จ: ' + err.message);
    }
  },
  async toggleRequestVote(reqId) {
    if (!state.user) {
      alert('กรุณาเข้าสู่ระบบสมาชิกก่อนกดโหวตครับ');
      this.closeRequestModal();
      this.openMemberAuth();
      return;
    }
    const reqRef = doc(db, 'requests', reqId);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(reqRef);
        if (!snap.exists()) return;
        const voters = Array.isArray(snap.data().voters) ? [...snap.data().voters] : [];
        const idx = voters.indexOf(state.user.uid);
        if (idx >= 0) voters.splice(idx, 1);
        else voters.push(state.user.uid);
        tx.update(reqRef, { voters, voteCount: voters.length });
      });
    } catch (err) {
      alert('โหวตไม่สำเร็จ: ' + err.message);
    }
  },
  async setRequestStatus(reqId, status) {
    await updateDoc(doc(db, 'requests', reqId), { status });
  },
  async deleteRequest(reqId) {
    if (confirm('ลบรายการรีเควสต์นี้?')) await deleteDoc(doc(db, 'requests', reqId));
  },

  // ---------- สั่งซ้ำบิลเดิม ----------
  reorder(orderId) {
    const avail = getShopAvailability();
    if (!avail.canOrder) return alert(`ไม่สามารถสั่งซ้ำได้ตอนนี้ (${avail.badgeText})`);
    const order = state.myOrders.find(x => x.id === orderId);
    if (!order || !Array.isArray(order.items) || !order.items.length) return;

    let addedItems = 0;
    const unavailable = [];
    const adjusted = [];
    for (const it of order.items) {
      const p = state.products.find(x => x.id === it.productId) || state.products.find(x => x.name === it.name);
      if (!p || p.stock <= 0) {
        unavailable.push(it.name);
        continue;
      }
      const desired = (state.cart[p.id] || 0) + Number(it.qty || 1);
      if (desired > p.stock) {
        state.cart[p.id] = p.stock;
        adjusted.push(`${p.name} (ใส่ได้สูงสุด ${p.stock} ชิ้น)`);
      } else {
        state.cart[p.id] = desired;
      }
      addedItems++;
    }

    this.renderProducts();
    updateCartBar();
    if (addedItems === 0) return alert('ขออภัยครับ สินค้าในบิลนี้หมดสต็อกหรือเลิกขายทั้งหมดแล้ว');
    this.closeMyOrders();
    this.showStorefront();

    const notes = [];
    if (adjusted.length) notes.push('• ปรับจำนวนตามสต็อกจริง: ' + adjusted.join(', '));
    if (unavailable.length) notes.push('• สินค้าหมดแล้ว (ไม่ได้เพิ่ม): ' + unavailable.join(', '));
    alert(notes.length
      ? `เพิ่มสินค้าจากบิล ${order.orderCode || ''} ลงตะกร้าแล้วครับ\n\n${notes.join('\n')}`
      : `เพิ่มสินค้าครบทุกรายการจากบิล ${order.orderCode || ''} ลงตะกร้าแล้วครับ กดแถบตะกร้าด้านล่างเพื่อเลือกวันรับและชำระเงินได้เลย!`);
  },

  // ---------- ระบบสมาชิก & เปลี่ยนรหัสผ่านเอง ----------
  openMemberAuth() {
    document.getElementById('member-auth-error').classList.add('hidden');
    document.getElementById('member-auth-modal').classList.remove('hidden');
  },
  closeMemberAuth() {
    state.pendingCheckout = false;
    document.getElementById('member-auth-modal').classList.add('hidden');
  },
  switchAuthMode(mode) {
    state.authMode = mode;
    const isReg = mode === 'register';
    document.getElementById('auth-tab-login').className = isReg ? 'py-1.5 rounded-lg text-slate-500' : 'py-1.5 rounded-lg bg-white text-slate-900 shadow-sm';
    document.getElementById('auth-tab-register').className = isReg ? 'py-1.5 rounded-lg bg-white text-slate-900 shadow-sm' : 'py-1.5 rounded-lg text-slate-500';
    document.getElementById('member-auth-submit').textContent = isReg ? 'สมัครสมาชิกใหม่' : 'เข้าสู่ระบบ';
    document.getElementById('member-forgot-pw-btn').classList.toggle('hidden', isReg);
    document.getElementById('member-auth-error').classList.add('hidden');
  },
  async forgotPassword() {
    const emailInput = document.getElementById('member-email').value.trim();
    const email = emailInput || prompt('กรอกอีเมลที่ใช้สมัครสมาชิก เพื่อรับลิงก์ตั้งรหัสผ่านใหม่:')?.trim();
    if (!email) return;
    try {
      await sendPasswordResetEmail(auth, email);
      alert(`ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่ ${email} แล้วครับ\n(หากไม่พบในกล่องขาเข้า ลองเช็กในโฟลเดอร์ Spam / จดหมายขยะ นะครับ)`);
    } catch (err) {
      alert('ส่งอีเมลไม่สำเร็จ: ' + err.message);
    }
  },
  async loginWithGoogle() {
    const errEl = document.getElementById('member-auth-error');
    errEl.classList.add('hidden');
    try {
      await signInWithPopup(auth, googleProvider);
      document.getElementById('member-auth-modal').classList.add('hidden');
    } catch (err) {
      if (err.code === 'auth/popup-closed-by-user') return;
      errEl.textContent = 'เปิดหน้าต่าง Google ไม่ได้ (หากเปิดลิงก์จากในแชท IG/LINE ให้กดเปิดใน Chrome/Safari หรือสมัครด้วยอีเมลด้านล่างแทนครับ)';
      errEl.classList.remove('hidden');
    }
  },
  async submitMemberAuth(e) {
    e.preventDefault();
    const errEl = document.getElementById('member-auth-error');
    const btn = document.getElementById('member-auth-submit');
    const email = document.getElementById('member-email').value.trim();
    const pass = document.getElementById('member-password').value;
    errEl.classList.add('hidden');
    btn.disabled = true;

    try {
      if (state.authMode === 'register') await createUserWithEmailAndPassword(auth, email, pass);
      else await signInWithEmailAndPassword(auth, email, pass);
      document.getElementById('member-auth-modal').classList.add('hidden');
    } catch (err) {
      const msgMap = {
        'auth/email-already-in-use': 'อีเมลนี้สมัครสมาชิกไปแล้ว กรุณากดแท็บ "เข้าสู่ระบบ" ครับ',
        'auth/invalid-credential': 'อีเมลหรือรหัสผ่านไม่ถูกต้องครับ',
        'auth/wrong-password': 'รหัสผ่านไม่ถูกต้องครับ',
        'auth/user-not-found': 'ยังไม่มีบัญชีนี้ กรุณากดแท็บ "สมัครสมาชิกใหม่" ครับ',
        'auth/weak-password': 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษรครับ'
      };
      errEl.textContent = msgMap[err.code] || ('เกิดข้อผิดพลาด: ' + err.message);
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  },
  openProfileModal(isFirstTime = false, startInEdit = false) {
    const hasProfile = !!state.userProfile;
    document.getElementById('profile-close-btn').classList.toggle('hidden', isFirstTime && !hasProfile);
    document.getElementById('profile-password-section').classList.add('hidden');

    if (!hasProfile || startInEdit) {
      this.enterProfileEditMode();
    } else {
      document.getElementById('profile-modal-title').textContent = '👤 โปรไฟล์ของฉัน';
      document.getElementById('profile-modal-subtitle').textContent = 'ข้อมูลส่วนตัวสำหรับสั่งซื้อสินค้า';
      renderProfileView();
      document.getElementById('profile-view-section').classList.remove('hidden');
      document.getElementById('profile-edit-section').classList.add('hidden');
    }
    document.getElementById('profile-modal').classList.remove('hidden');
  },
  openChangePasswordSection() {
    if (!state.user) return;
    document.getElementById('profile-modal-title').textContent = '🔐 เปลี่ยนรหัสผ่าน';
    document.getElementById('profile-modal-subtitle').textContent = `บัญชี: ${state.user.email || '-'}`;
    document.getElementById('profile-view-section').classList.add('hidden');
    document.getElementById('profile-edit-section').classList.add('hidden');
    document.getElementById('profile-password-section').classList.remove('hidden');

    const hasPasswordProvider = (state.user.providerData || []).some(p => p.providerId === 'password');
    document.getElementById('pw-google-notice').classList.toggle('hidden', hasPasswordProvider);
    document.getElementById('pw-change-form').classList.toggle('hidden', !hasPasswordProvider);
    document.getElementById('pw-change-form').reset();
    document.getElementById('pw-change-error').classList.add('hidden');
  },
  async changeOwnPassword(e) {
    e.preventDefault();
    if (!state.user) return;
    const errEl = document.getElementById('pw-change-error');
    const btn = document.getElementById('pw-change-submit');
    const currentPw = document.getElementById('pw-current').value;
    const newPw = document.getElementById('pw-new').value;
    const confirmPw = document.getElementById('pw-confirm').value;
    errEl.classList.add('hidden');

    if (newPw !== confirmPw) {
      errEl.textContent = 'รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกันครับ';
      errEl.classList.remove('hidden');
      return;
    }

    btn.disabled = true;
    btn.textContent = 'กำลังอัปเดตรหัสผ่าน...';
    try {
      const cred = EmailAuthProvider.credential(state.user.email, currentPw);
      await reauthenticateWithCredential(state.user, cred);
      await updatePassword(state.user, newPw);
      alert('เปลี่ยนรหัสผ่านเรียบร้อยแล้วครับ!');
      this.openProfileModal(false, false);
    } catch (err) {
      const msgMap = {
        'auth/wrong-password': 'รหัสผ่านปัจจุบันไม่ถูกต้องครับ',
        'auth/invalid-credential': 'รหัสผ่านปัจจุบันไม่ถูกต้องครับ',
        'auth/weak-password': 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษรครับ',
        'auth/too-many-requests': 'ลองผิดหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่ครับ'
      };
      errEl.textContent = msgMap[err.code] || ('เปลี่ยนรหัสผ่านไม่สำเร็จ: ' + err.message);
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'บันทึกรหัสผ่านใหม่';
    }
  },
  async sendOwnPasswordResetEmail() {
    if (!state.user?.email) return;
    try {
      await sendPasswordResetEmail(auth, state.user.email);
      alert(`ส่งลิงก์ตั้งรหัสผ่านไปที่ ${state.user.email} แล้วครับ (เช็กใน Inbox หรือ Spam ได้เลย)`);
    } catch (err) {
      alert('ส่งอีเมลไม่สำเร็จ: ' + err.message);
    }
  },
  enterProfileEditMode() {
    const p = state.userProfile;
    state.avatarDraft = undefined;
    document.getElementById('prof-avatar-input').value = '';
    const needInvite = !p && !state.isAdmin && !!(state.settings.inviteCode || '').trim();
    document.getElementById('profile-invite-wrap').classList.toggle('hidden', !needInvite);
    document.getElementById('prof-invite').required = needInvite;
    document.getElementById('prof-invite').value = '';

    document.getElementById('profile-modal-title').textContent = p ? '✏️ แก้ไขข้อมูลส่วนตัว' : '📝 ลงทะเบียนนักเรียนพิริยาลัยฯ';
    document.getElementById('profile-modal-subtitle').textContent = 'ข้อมูลนี้จะถูกกรอกให้อัตโนมัติทุกครั้งที่สั่งซื้อ';
    document.getElementById('profile-cancel-edit-btn').classList.toggle('hidden', !p);
    document.getElementById('profile-logout-edit-btn').classList.toggle('hidden', !!p);

    const currentPhoto = p?.photoData || '';
    document.getElementById('prof-edit-avatar').innerHTML = renderAvatarContent(currentPhoto, '👤');
    document.getElementById('prof-remove-avatar-btn').classList.toggle('hidden', !currentPhoto);

    if (p) {
      document.getElementById('prof-nickname').value = p.nickname || '';
      document.getElementById('prof-firstname').value = p.firstName || '';
      document.getElementById('prof-grade').value = p.grade || 'ม.5';
      document.getElementById('prof-room').value = p.room || '';
      document.getElementById('prof-student-id').value = p.studentId || '';
      document.getElementById('prof-contact').value = p.contact || '';
    }
    document.getElementById('profile-view-section').classList.add('hidden');
    document.getElementById('profile-password-section').classList.add('hidden');
    document.getElementById('profile-edit-section').classList.remove('hidden');
  },
  cancelProfileEdit() {
    if (!state.userProfile) return;
    if (state.pendingCheckout) {
      state.pendingCheckout = false;
      this.closeProfileModal();
      return;
    }
    this.openProfileModal(false, false);
  },
  async handleAvatarSelect(e) {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const compressed = await compressAvatar(file);
      state.avatarDraft = compressed;
      document.getElementById('prof-edit-avatar').innerHTML = renderAvatarContent(compressed, '👤');
      document.getElementById('prof-remove-avatar-btn').classList.remove('hidden');
    } catch {
      alert('อ่านไฟล์รูปไม่สำเร็จ กรุณาลองเลือกรูปใหม่ครับ');
    }
  },
  removeAvatar() {
    state.avatarDraft = '';
    document.getElementById('prof-avatar-input').value = '';
    document.getElementById('prof-edit-avatar').innerHTML = '👤';
    document.getElementById('prof-remove-avatar-btn').classList.add('hidden');
  },
  closeProfileModal() {
    state.pendingCheckout = false;
    document.getElementById('profile-modal').classList.add('hidden');
  },
  async saveProfile(e) {
    e.preventDefault();
    if (!state.user) return;
    const wasNew = !state.userProfile;
    const requiredCode = (state.settings.inviteCode || '').trim().toUpperCase();
    if (wasNew && !state.isAdmin && requiredCode) {
      const typed = document.getElementById('prof-invite').value.trim().toUpperCase();
      if (typed !== requiredCode) return alert('รหัสลับนักเรียนพิริยาลัยฯ ไม่ถูกต้องครับ กรุณาสอบถามรหัสจากเจ้าของร้าน');
    }
    const grade = document.getElementById('prof-grade').value;
    const room = document.getElementById('prof-room').value.trim();
    const data = {
      nickname: document.getElementById('prof-nickname').value.trim(),
      firstName: document.getElementById('prof-firstname').value.trim(),
      grade,
      room,
      classRoom: `${grade}/${room}`,
      studentId: document.getElementById('prof-student-id').value.trim(),
      contact: document.getElementById('prof-contact').value.trim(),
      email: state.user.email || '',
      updatedAt: serverTimestamp()
    };
    if (state.avatarDraft !== undefined) data.photoData = state.avatarDraft;
    if (wasNew) data.createdAt = serverTimestamp();

    try {
      await setDoc(doc(db, 'users', state.user.uid), data, { merge: true });
      state.avatarDraft = undefined;
      if (wasNew || state.pendingCheckout) {
        document.getElementById('profile-modal').classList.add('hidden');
      } else {
        state.userProfile = { ...(state.userProfile || {}), ...data };
        this.openProfileModal(false, false);
      }
    } catch (err) {
      alert('บันทึกข้อมูลไม่สำเร็จ: ' + err.message);
    }
  },
  async logoutMember() {
    await signOut(auth);
    document.getElementById('profile-modal').classList.add('hidden');
  },
  openMyOrders() {
    document.getElementById('my-orders-modal').classList.remove('hidden');
  },
  closeMyOrders() {
    document.getElementById('my-orders-modal').classList.add('hidden');
  },

  // ---------- ชำระเงิน & โค้ดส่วนลด ----------
  openCheckout() {
    const avail = getShopAvailability();
    if (!avail.canOrder) return alert(`ไม่สามารถสั่งซื้อได้ตอนนี้ (${avail.badgeText})`);
    if (!state.user) { state.pendingCheckout = true; this.openMemberAuth(); return; }
    if (!state.userProfile) { state.pendingCheckout = true; this.openProfileModal(true, true); return; }

    const hasItems = Object.entries(state.cart).some(([id, qty]) => qty > 0 && state.products.find(x => x.id === id));
    if (!hasItems) return;

    state.appliedCoupon = null;
    document.getElementById('coupon-input').value = '';
    document.getElementById('coupon-input').disabled = false;
    document.getElementById('coupon-apply-btn').classList.remove('hidden');
    document.getElementById('coupon-clear-btn').classList.add('hidden');
    document.getElementById('coupon-status').classList.add('hidden');

    const u = state.userProfile;
    document.getElementById('checkout-member-info').textContent =
      `${u.nickname} (${u.firstName}) · ${u.classRoom} · รหัส ${u.studentId} · ${u.contact}`;
    document.getElementById('checkout-pickup-text').textContent = state.settings.pickupLocation || 'ห้อง ม.5/1';

    refreshCheckoutSummary();
    document.getElementById('checkout-modal').classList.remove('hidden');

    state.calOffset.checkout = 0;
    state.selectedDeliveryDate = getFirstAvailableDeliveryDate(state.currentDateKey, state.settings.closedDeliveryDates);
    renderAllCalendars();
  },
  async applyCoupon() {
    const code = document.getElementById('coupon-input').value.trim().toUpperCase();
    const statusEl = document.getElementById('coupon-status');
    statusEl.classList.remove('hidden');
    if (!code) {
      statusEl.className = 'text-xs text-rose-600';
      statusEl.textContent = 'กรุณากรอกรหัสโค้ดก่อนครับ';
      return;
    }

    let subtotal = 0;
    for (const [id, qty] of Object.entries(state.cart)) {
      const p = state.products.find(x => x.id === id);
      if (p && qty > 0) subtotal += p.price * qty;
    }

    try {
      const snap = await getDoc(doc(db, 'coupons', code));
      if (!snap.exists()) {
        statusEl.className = 'text-xs text-rose-600';
        statusEl.textContent = 'ไม่พบโค้ดส่วนลดนี้ครับ';
        return;
      }
      const c = { id: snap.id, ...snap.data() };
      if (!c.active) {
        statusEl.className = 'text-xs text-rose-600';
        statusEl.textContent = 'โค้ดส่วนลดนี้ปิดใช้งานแล้วครับ';
        return;
      }
      if (Number(c.maxUses || 0) > 0 && Number(c.usedCount || 0) >= Number(c.maxUses)) {
        statusEl.className = 'text-xs text-rose-600';
        statusEl.textContent = 'โค้ดส่วนลดนี้ถูกใช้ครบสิทธิ์แล้วครับ';
        return;
      }
      if (subtotal < Number(c.minSpend || 0)) {
        statusEl.className = 'text-xs text-rose-600';
        statusEl.textContent = `โค้ดนี้ใช้ได้เมื่อสั่งขั้นต่ำ ฿${Number(c.minSpend).toLocaleString()} ครับ`;
        return;
      }

      state.appliedCoupon = c;
      const disc = calculateCouponDiscount(c, subtotal);
      document.getElementById('coupon-input').disabled = true;
      document.getElementById('coupon-apply-btn').classList.add('hidden');
      document.getElementById('coupon-clear-btn').classList.remove('hidden');
      statusEl.className = 'text-xs text-emerald-700 font-medium';
      statusEl.textContent = `✅ ใช้โค้ด ${c.code} สำเร็จ! ลดไป ฿${disc.toLocaleString()} (อัปเดต QR แล้ว)`;
      refreshCheckoutSummary();
    } catch (err) {
      statusEl.className = 'text-xs text-rose-600';
      statusEl.textContent = 'ตรวจโค้ดไม่ได้: ' + err.message;
    }
  },
  clearCoupon() {
    state.appliedCoupon = null;
    document.getElementById('coupon-input').disabled = false;
    document.getElementById('coupon-input').value = '';
    document.getElementById('coupon-apply-btn').classList.remove('hidden');
    document.getElementById('coupon-clear-btn').classList.add('hidden');
    document.getElementById('coupon-status').classList.add('hidden');
    refreshCheckoutSummary();
  },
  editProfileFromCheckout() {
    this.closeCheckout();
    state.pendingCheckout = true;
    this.openProfileModal(false, true);
  },
  closeCheckout() {
    document.getElementById('checkout-modal').classList.add('hidden');
  },
  async handleSlipSelect(e) {
    const file = e.target.files[0];
    if (!file) return;
    try {
      state.slipBase64 = await compressImage(file);
      const preview = document.getElementById('slip-preview');
      preview.src = state.slipBase64;
      preview.classList.remove('hidden');
    } catch {
      alert('อ่านไฟล์รูปไม่สำเร็จ กรุณาลองเลือกรูปใหม่ครับ');
    }
  },
  async submitOrder(e) {
    e.preventDefault();
    const avail = getShopAvailability();
    if (!avail.canOrder) return alert(`ไม่สามารถสั่งซื้อได้ตอนนี้ (${avail.badgeText})`);
    if (!state.user || !state.userProfile) return alert('กรุณาเข้าสู่ระบบสมาชิกก่อนสั่งซื้อครับ');

    if (!state.selectedDeliveryDate || !isSelectableDeliveryDate(state.selectedDeliveryDate, state.currentDateKey, state.settings.closedDeliveryDates)) {
      return alert('กรุณาเลือกวันจัดส่งที่เปิดให้บริการภายใน 7 วันก่อนครับ');
    }

    const slipRequired = document.getElementById('slip-input').required;
    if (slipRequired && !state.slipBase64) return alert('กรุณาแนบรูปสลิปโอนเงินก่อนครับ');

    const btn = document.getElementById('submit-order-btn');
    btn.disabled = true;
    btn.textContent = 'กำลังตรวจสอบสต็อก โควตา & ส่วนลด...';

    try {
      const cartEntries = Object.entries(state.cart).filter(([, qty]) => qty > 0);
      const orderTotalQty = cartEntries.reduce((sum, [, qty]) => sum + Number(qty), 0);
      const orderCode = 'ORD-' + Math.random().toString(36).substring(2, 6).toUpperCase();
      const todayKey = getBangkokNow().dateKey;
      const chosenDeliveryDate = state.selectedDeliveryDate;
      const u = state.userProfile;
      const noteVal = document.getElementById('cust-note').value.trim();
      const pickupVal = state.settings.pickupLocation || 'ห้อง ม.5/1';
      const couponId = state.appliedCoupon?.id || null;

      let finalSubtotal = 0;
      let finalDiscount = 0;
      let finalTotal = 0;
      let savedOrderItems = [];

      await runTransaction(db, async (tx) => {
        const statRef = doc(db, 'dailyStats', todayKey);
        const statSnap = await tx.get(statRef);
        const curOrders = statSnap.exists() ? Number(statSnap.data().orderCount || 0) : 0;
        const curItems = statSnap.exists() ? Number(statSnap.data().itemCount || 0) : 0;

        const orderCap = Number(state.settings.dailyOrderCap || 0);
        const itemCap = Number(state.settings.dailyItemCap || 0);
        if (orderCap > 0 && curOrders + 1 > orderCap) {
          throw new Error(`โควตาออเดอร์วันนี้เต็มครบ ${orderCap} บิลแล้วครับ`);
        }
        if (itemCap > 0 && curItems + orderTotalQty > itemCap) {
          throw new Error(`โควตาจำนวนชิ้นวันนี้เหลือแค่ ${Math.max(0, itemCap - curItems)} ชิ้นแล้วครับ`);
        }

        let couponRef = null;
        let couponData = null;
        if (couponId) {
          couponRef = doc(db, 'coupons', couponId);
          const cpSnap = await tx.get(couponRef);
          if (!cpSnap.exists() || !cpSnap.data().active) {
            throw new Error('โค้ดส่วนลดนี้ไม่สามารถใช้งานได้แล้ว');
          }
          couponData = cpSnap.data();
          if (Number(couponData.maxUses || 0) > 0 && Number(couponData.usedCount || 0) >= Number(couponData.maxUses)) {
            throw new Error('โค้ดส่วนลดนี้ถูกใช้ครบสิทธิ์พอดีครับ กรุณากดยกเลิกโค้ดแล้วลองใหม่');
          }
        }

        const snaps = [];
        for (const [prodId, qty] of cartEntries) {
          const pRef = doc(db, 'products', prodId);
          const pSnap = await tx.get(pRef);
          if (!pSnap.exists()) throw new Error('ไม่พบสินค้าบางรายการแล้ว');
          const pData = pSnap.data();
          if (pData.stock < qty) throw new Error(`"${pData.name}" เหลือแค่ ${pData.stock} ชิ้นแล้วครับ`);
          snaps.push({ ref: pRef, data: pData, qty, id: prodId });
        }

        const orderItems = [];
        for (const s of snaps) {
          finalSubtotal += s.data.price * s.qty;
          orderItems.push({ productId: s.id, name: s.data.name, price: s.data.price, qty: s.qty });
        }
        if (couponData) {
          if (finalSubtotal < Number(couponData.minSpend || 0)) {
            throw new Error(`ยอดสั่งซื้อไม่ถึงขั้นต่ำ ฿${couponData.minSpend} ของโค้ดส่วนลดครับ`);
          }
          finalDiscount = calculateCouponDiscount(couponData, finalSubtotal);
        }
        finalTotal = Math.max(0, finalSubtotal - finalDiscount);
        if (finalTotal > 0 && !state.slipBase64) throw new Error('กรุณาแนบรูปสลิปโอนเงินก่อนครับ');
        savedOrderItems = orderItems;

        for (const s of snaps) tx.update(s.ref, { stock: s.data.stock - s.qty });
        if (statSnap.exists()) tx.update(statRef, { orderCount: curOrders + 1, itemCount: curItems + orderTotalQty });
        else tx.set(statRef, { orderCount: 1, itemCount: orderTotalQty });
        if (couponRef && couponData) tx.update(couponRef, { usedCount: Number(couponData.usedCount || 0) + 1 });

        const orderRef = doc(collection(db, 'orders'));
        tx.set(orderRef, {
          orderCode,
          dateKey: todayKey,
          deliveryDate: chosenDeliveryDate,
          needsReschedule: false,
          userId: state.user.uid,
          customerName: u.nickname,
          firstName: u.firstName,
          studentId: u.studentId,
          room: u.classRoom,
          contact: u.contact,
          pickup: pickupVal,
          note: noteVal,
          items: orderItems,
          subtotal: finalSubtotal,
          discount: finalDiscount,
          couponCode: couponId || '',
          total: finalTotal,
          slipData: finalTotal > 0 ? state.slipBase64 : '',
          packed: false,
          isTrashed: false,
          status: finalTotal === 0 ? 'confirmed' : 'pending',
          createdAt: serverTimestamp()
        });
      });

      if (state.discordWebhookUrl) {
        const extraNote = [noteVal, finalDiscount > 0 ? `ใช้โค้ด ${couponId} (-฿${finalDiscount})` : ''].filter(Boolean).join(' · ');
        sendDiscordNotification(state.discordWebhookUrl, {
          shopName: state.settings.shopName,
          orderCode,
          customerName: u.nickname,
          firstName: u.firstName,
          studentId: u.studentId,
          room: u.classRoom,
          contact: u.contact,
          pickup: `${pickupVal} (นัดรับ ${formatThaiDate(chosenDeliveryDate)})`,
          note: extraNote,
          items: savedOrderItems,
          total: finalTotal
        }).catch(() => {});
      }

      state.cart = {};
      state.slipBase64 = '';
      state.appliedCoupon = null;
      document.getElementById('checkout-form').reset();
      document.getElementById('slip-preview').classList.add('hidden');
      this.closeCheckout();
      this.renderProducts();
      updateCartBar();

      document.getElementById('success-order-code').textContent = orderCode;
      document.getElementById('success-order-summary').textContent =
        `นัดรับ ${formatThaiDate(chosenDeliveryDate)} · ยอดสุทธิ ฿${finalTotal.toLocaleString()}${finalDiscount > 0 ? ` (ลดไป ฿${finalDiscount})` : ''} · ${finalTotal === 0 ? 'ยืนยันอัตโนมัติ' : 'รอตรวจสลิป'}`;
      document.getElementById('success-modal').classList.remove('hidden');
    } catch (err) {
      alert('ไม่สามารถสั่งซื้อได้: ' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'ยืนยันการสั่งซื้อ';
    }
  },
  closeSuccess() {
    document.getElementById('success-modal').classList.add('hidden');
  },

  // ---------- หลังบ้าน ----------
  openAdmin() {
    if (state.isAdmin) {
      document.getElementById('storefront-view').classList.add('hidden');
      document.getElementById('cart-bar').classList.add('hidden');
      document.getElementById('admin-view').classList.remove('hidden');
      renderAllCalendars();
    } else {
      document.getElementById('login-error').classList.add('hidden');
      document.getElementById('login-modal').classList.remove('hidden');
    }
  },
  closeLogin() {
    document.getElementById('login-modal').classList.add('hidden');
  },
  async handleAdminLogin(e) {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    const btn = document.getElementById('login-submit-btn');
    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = 'กำลังเข้าสู่ระบบ...';
    try {
      const cred = await signInWithEmailAndPassword(
        auth,
        document.getElementById('admin-email').value.trim(),
        document.getElementById('admin-password').value
      );
      if (cred.user.uid !== ADMIN_UID) {
        errEl.textContent = 'บัญชีนี้ไม่มีสิทธิ์แอดมิน (เช็ก ADMIN_UID ใน config.js ครับ)';
        errEl.classList.remove('hidden');
        return;
      }
      this.closeLogin();
      document.getElementById('storefront-view').classList.add('hidden');
      document.getElementById('cart-bar').classList.add('hidden');
      document.getElementById('admin-view').classList.remove('hidden');
      renderAllCalendars();
    } catch {
      errEl.textContent = 'อีเมลหรือรหัสผ่านไม่ถูกต้องครับ';
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'เข้าสู่ระบบ';
    }
  },
  showStorefront() {
    document.getElementById('admin-view').classList.add('hidden');
    document.getElementById('storefront-view').classList.remove('hidden');
    updateCartBar();
    renderAllCalendars();
  },
  async logoutAdmin() {
    await signOut(auth);
    this.showStorefront();
  },

  switchAdminTab(tab) {
    state.adminTab = tab;
    ['picking', 'orders', 'completed', 'trash', 'stock', 'dashboard', 'coupons', 'requests', 'members', 'settings'].forEach(t => {
      document.getElementById('admin-tab-' + t).classList.toggle('hidden', t !== tab);
      const btn = document.getElementById('tab-btn-' + t);
      btn.className = t === tab
        ? 'py-2.5 px-1 rounded-xl bg-orange-500 text-white'
        : 'py-2.5 px-1 rounded-xl bg-white border text-slate-600';
    });
    if (tab === 'dashboard') renderAdminDashboard();
    if (tab === 'completed') this.renderAdminCompleted();
    if (tab === 'trash') renderAdminTrash();
  },

  setDashboardPeriod(p) {
    state.dashboardPeriod = p;
    renderAdminDashboard();
  },

  togglePicked(name) {
    const key = 'picked_' + state.currentDateKey;
    const map = JSON.parse(localStorage.getItem(key) || '{}');
    map[name] = !map[name];
    localStorage.setItem(key, JSON.stringify(map));
    renderPickingList();
  },

  // ---------- ปิดล็อตในหน้าจัดของ -> ย้ายไปแท็บสำเร็จ ----------
  async completePickingLot() {
    const activeOrders = state.orders.filter(o => !o.needsReschedule && !o.isTrashed && (o.status === 'pending' || o.status === 'confirmed'));
    const confirmedOrders = activeOrders.filter(o => o.status === 'confirmed');
    const pendingOrders = activeOrders.filter(o => o.status === 'pending');

    if (!confirmedOrders.length) {
      return alert('ยังไม่มีออเดอร์ที่ยืนยันสลิปแล้วในล็อตนี้ครับ กรุณาไปกด "ยืนยันยอด" ในแท็บออเดอร์ก่อน');
    }

    const msg = pendingOrders.length > 0
      ? `ยืนยันเสร็จสิ้นล็อตนี้สำหรับบิลที่ยืนยันสลิปแล้ว ${confirmedOrders.length} บิล?\n\n• ทั้งหมดจะย้ายเข้าแท็บ "✅ สำเร็จ" (เก็บไว้ 30 วัน)\n• บิลที่ยังรอตรวจสลิปอีก ${pendingOrders.length} บิล จะยังค้างรอตรวจอยู่ครับ`
      : `ยืนยันเสร็จสิ้นล็อตนี้ทั้งหมด ${confirmedOrders.length} บิล?\n\n• ทั้งหมดจะเปลี่ยนเป็น "รับของแล้ว" และย้ายไปแท็บ "✅ สำเร็จ" (เก็บไว้ 30 วัน)`;
    if (!confirm(msg)) return;

    const lotLabel = 'ล็อต ' + new Date().toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' });
    const nowMs = Date.now();
    try {
      for (const o of confirmedOrders) {
        await updateDoc(doc(db, 'orders', o.id), {
          status: 'delivered',
          packed: true,
          completedAtMs: nowMs,
          completedLot: lotLabel
        });
      }
      localStorage.removeItem('picked_' + state.currentDateKey);
      alert(`ปิดล็อตเรียบร้อย! ย้าย ${confirmedOrders.length} บิลไปไว้ในแท็บ "✅ สำเร็จ" แล้วครับ`);
    } catch (err) {
      alert('ปิดล็อตไม่สำเร็จ: ' + err.message);
    }
  },

  // ---------- แท็บออเดอร์แยกตามวันจัดส่ง ----------
  setOrderFilter(f) {
    state.orderFilter = f;
    this.renderAdminOrders();
  },

  renderAdminOrders() {
    const summaryEl = document.getElementById('admin-orders-summary');
    const filtersEl = document.getElementById('admin-orders-filters');
    const listEl = document.getElementById('admin-orders-list');
    if (!listEl) return;

    const visibleOrders = state.orders.filter(o => !o.isTrashed && o.status !== 'delivered');
    const activeOrders = visibleOrders.filter(o => !o.needsReschedule && (o.status === 'pending' || o.status === 'confirmed'));
    const packedActive = activeOrders.filter(o => o.packed).length;
    summaryEl.textContent = `กำลังดำเนินการ ${activeOrders.length} บิล · จัดใส่ถุงแล้ว ${packedActive}/${activeOrders.length} บิล`;

    filtersEl.innerHTML = [
      ['all', 'ทั้งหมด'], ['pending', 'รอตรวจสลิป'], ['confirmed', 'ยืนยันแล้ว'],
      ['unpacked', 'ยังไม่จัดถุง'], ['packed', '🛍️ พร้อมส่งมอบ'], ['cancelled', 'ยกเลิก']
    ].map(([k, lbl]) => `
      <button onclick="app.setOrderFilter('${k}')" class="px-3 py-1.5 rounded-full text-xs font-medium shrink-0 transition ${state.orderFilter === k ? 'bg-slate-900 text-white' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'}">${lbl}</button>
    `).join('');

    const countMap = getDeliveryCountMap();
    const deliveryDates = Object.keys(countMap).sort();
    const reschedCount = visibleOrders.filter(o => o.needsReschedule && (o.status === 'pending' || o.status === 'confirmed')).length;
    if (state.orderDateFilter !== 'all' && state.orderDateFilter !== 'reschedule' && !countMap[state.orderDateFilter]) {
      state.orderDateFilter = 'all';
    }

    const datesEl = document.getElementById('admin-orders-dates');
    if (datesEl) {
      const pills = [
        `<button onclick="app.setOrderDateFilter('all')" class="px-3 py-1.5 rounded-xl text-xs font-medium shrink-0 ${state.orderDateFilter === 'all' ? 'bg-orange-500 text-white' : 'bg-orange-50 text-orange-700'}">📅 ทุกวัน (${activeOrders.length})</button>`,
        ...deliveryDates.map(dk => `
          <button onclick="app.setOrderDateFilter('${dk}')" class="px-3 py-1.5 rounded-xl text-xs font-medium shrink-0 ${state.orderDateFilter === dk ? 'bg-orange-500 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-700 hover:bg-orange-50'}">
            🗓️ ${formatThaiDate(dk)} (${countMap[dk]})
          </button>`),
        ...(reschedCount > 0 ? [`<button onclick="app.setOrderDateFilter('reschedule')" class="px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 ${state.orderDateFilter === 'reschedule' ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700 border border-rose-200'}">⏳ รอลูกค้าเปลี่ยนวัน (${reschedCount})</button>`] : [])
      ];
      datesEl.innerHTML = pills.join('');
    }

    const cancelBar = document.getElementById('admin-date-cancel-bar');
    if (cancelBar) {
      const showCancel = state.orderDateFilter !== 'all' && state.orderDateFilter !== 'reschedule' && countMap[state.orderDateFilter] > 0;
      cancelBar.classList.toggle('hidden', !showCancel);
      if (showCancel) {
        document.getElementById('admin-date-cancel-text').textContent =
          `🗓️ รายการนัดส่งวัน ${formatThaiDate(state.orderDateFilter)} (${countMap[state.orderDateFilter]} บิล)`;
      }
    }

    const kw = (document.getElementById('admin-orders-search')?.value || '').trim().toLowerCase();
    const filtered = visibleOrders.filter(o => {
      const isActive = o.status === 'pending' || o.status === 'confirmed';
      let matchDate = true;
      if (state.orderDateFilter === 'reschedule') matchDate = !!o.needsReschedule && isActive;
      else if (state.orderDateFilter !== 'all') matchDate = !o.needsReschedule && o.deliveryDate === state.orderDateFilter && isActive;

      let matchFilter = true;
      if (state.orderFilter === 'unpacked') matchFilter = isActive && !o.packed;
      else if (state.orderFilter === 'packed') matchFilter = isActive && !!o.packed;
      else if (state.orderFilter !== 'all') matchFilter = o.status === state.orderFilter;

      const matchKw = !kw ||
        (o.orderCode || '').toLowerCase().includes(kw) ||
        (o.customerName || '').toLowerCase().includes(kw) ||
        (o.firstName || '').toLowerCase().includes(kw) ||
        (o.room || '').toLowerCase().includes(kw) ||
        (o.studentId || '').toLowerCase().includes(kw);

      return matchDate && matchFilter && matchKw;
    });

    if (!filtered.length) {
      listEl.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ไม่มีออเดอร์ค้างอยู่ในหมวดนี้ (รายการที่เสร็จแล้วอยู่ในแท็บ "✅ สำเร็จ")</div>';
      return;
    }

    listEl.innerHTML = filtered.map(o => {
      const st = statusMap[o.status] || statusMap.pending;
      const isActive = o.status === 'pending' || o.status === 'confirmed';
      const timeStr = o.createdAt?.toDate ? o.createdAt.toDate().toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : 'เมื่อสักครู่';
      return `
        <div class="bg-white rounded-2xl border ${o.needsReschedule ? 'border-rose-300 bg-rose-50/30' : (isActive && o.packed ? 'border-violet-300 ring-1 ring-violet-100' : 'border-slate-200')} p-4 space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="font-bold text-sm text-orange-600">${escapeHtml(o.orderCode || o.id.slice(0, 6))}</span>
                <span class="text-[11px] px-2 py-0.5 rounded-full font-medium ${st.cls}">${st.label}</span>
                ${o.needsReschedule
                  ? `<span class="text-[11px] px-2 py-0.5 rounded-full font-semibold bg-rose-100 text-rose-700">⏳ รอเปลี่ยนวัน</span>`
                  : (o.deliveryDate ? `<span class="text-[11px] px-2 py-0.5 rounded-full font-medium bg-orange-50 text-orange-700">📅 ${formatThaiDate(o.deliveryDate)}</span>` : '')}
                ${isActive && !o.needsReschedule && o.packed ? `<span class="text-[11px] px-2 py-0.5 rounded-full font-semibold bg-violet-100 text-violet-700">🛍️ จัดใส่ถุงแล้ว</span>` : ''}
              </div>
              <p class="font-semibold text-sm mt-1">
                ${escapeHtml(o.customerName)} ${o.firstName ? `(${escapeHtml(o.firstName)})` : ''} · ${escapeHtml(o.room)}
                ${o.studentId ? `<span class="text-xs font-normal text-slate-400">· รหัส ${escapeHtml(o.studentId)}</span>` : ''}
              </p>
              <p class="text-xs text-slate-500">💬 ${escapeHtml(o.contact)} · 🕒 ${timeStr}</p>
              ${o.note ? `<p class="text-xs text-amber-700 mt-0.5">📝 ${escapeHtml(o.note)}</p>` : ''}
            </div>
            <div class="text-right">
              <span class="font-bold text-lg text-slate-900">฿${Number(o.total || 0).toLocaleString()}</span>
              ${o.discount > 0 ? `<p class="text-[11px] text-emerald-700">โค้ด ${escapeHtml(o.couponCode)} (-฿${o.discount})</p>` : ''}
            </div>
          </div>
          <div class="bg-slate-50 rounded-xl p-2.5 text-xs space-y-1">
            ${(o.items || []).map(it => `<div class="flex justify-between"><span>${escapeHtml(it.name)} x ${it.qty}</span><span>฿${(it.price * it.qty).toLocaleString()}</span></div>`).join('')}
          </div>
          <div class="flex flex-wrap items-center gap-2 pt-1">
            ${o.slipData ? `<button onclick="app.viewSlip('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 font-medium">🧾 ดูสลิป</button>` : ''}
            ${o.status === 'pending' ? `<button onclick="app.updateOrderStatus('${o.id}', 'confirmed')" class="text-xs px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white">✅ ยืนยันยอด</button>` : ''}
            ${isActive && !o.needsReschedule ? `<button onclick="app.toggleOrderPacked('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl font-medium ${o.packed ? 'bg-violet-100 text-violet-800 border border-violet-300' : 'bg-violet-600 hover:bg-violet-700 text-white'}">${o.packed ? '↩️ ยกเลิกติ๊กถุง' : '🛍️ จัดใส่ถุงแล้ว'}</button>` : ''}
            ${o.status === 'confirmed' && !o.needsReschedule ? `<button onclick="app.updateOrderStatus('${o.id}', 'delivered')" class="text-xs px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white">🎒 มารับของแล้ว</button>` : ''}
            ${o.status !== 'cancelled' ? `<button onclick="app.cancelOrder('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-rose-50 text-rose-600 border border-rose-200">ยกเลิก & คืนสต็อก</button>` : ''}
            <button onclick="app.moveOrderToTrash('${o.id}')" class="ml-auto text-xs px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-rose-100 text-slate-600 hover:text-rose-700">🗑️ ลบ</button>
          </div>
        </div>`;
    }).join('');
  },

  // ---------- แท็บรายการที่สำเร็จ (รีเซ็ตทุก 30 วัน) ----------
  renderAdminCompleted() {
    const sumEl = document.getElementById('admin-completed-summary');
    const listEl = document.getElementById('admin-completed-list');
    if (!listEl) return;

    const completed = state.orders
      .filter(o => !o.isTrashed && o.status === 'delivered')
      .sort((a, b) => (b.completedAtMs || b.createdAt?.toMillis?.() || 0) - (a.completedAtMs || a.createdAt?.toMillis?.() || 0));

    const totalSum = completed.reduce((s, o) => s + Number(o.total || 0), 0);
    sumEl.textContent = `ทั้งหมด ${completed.length} บิล (ยอดรวม ฿${totalSum.toLocaleString()}) · รีเซ็ตอัตโนมัติเมื่อครบ ${RETENTION_DAYS} วัน`;

    const kw = (document.getElementById('admin-completed-search')?.value || '').trim().toLowerCase();
    const filtered = completed.filter(o =>
      !kw ||
      (o.orderCode || '').toLowerCase().includes(kw) ||
      (o.customerName || '').toLowerCase().includes(kw) ||
      (o.firstName || '').toLowerCase().includes(kw) ||
      (o.room || '').toLowerCase().includes(kw) ||
      (o.completedLot || '').toLowerCase().includes(kw)
    );

    if (!filtered.length) {
      listEl.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ยังไม่มีรายการที่สำเร็จครับ</div>';
      return;
    }

    listEl.innerHTML = filtered.map(o => {
      const doneMs = o.completedAtMs || o.createdAt?.toMillis?.() || Date.now();
      const daysLeft = getDaysRemaining(doneMs);
      const timeStr = o.createdAt?.toDate ? o.createdAt.toDate().toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '-';
      return `
        <div class="bg-white rounded-2xl border border-emerald-200/80 p-4 space-y-2.5">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="font-bold text-sm text-emerald-700">${escapeHtml(o.orderCode || o.id.slice(0, 6))}</span>
                <span class="text-[11px] px-2 py-0.5 rounded-full font-medium bg-emerald-100 text-emerald-800">✅ สำเร็จ</span>
                ${o.deliveryDate ? `<span class="text-[11px] px-2 py-0.5 rounded-full bg-orange-50 text-orange-700">📅 ${formatThaiDate(o.deliveryDate)}</span>` : ''}
                ${o.completedLot ? `<span class="text-[11px] px-2 py-0.5 rounded-full font-medium bg-blue-50 text-blue-700">📦 ${escapeHtml(o.completedLot)}</span>` : ''}
                <span class="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">⏳ เหลือ ${daysLeft} วัน</span>
              </div>
              <p class="font-semibold text-sm mt-1">${escapeHtml(o.customerName)} ${o.firstName ? `(${escapeHtml(o.firstName)})` : ''} · ${escapeHtml(o.room)}</p>
              <p class="text-xs text-slate-500">💬 ${escapeHtml(o.contact)} · 🕒 สั่งเมื่อ ${timeStr}</p>
            </div>
            <span class="font-bold text-lg text-slate-900">฿${Number(o.total || 0).toLocaleString()}</span>
          </div>
          <div class="bg-slate-50 rounded-xl p-2.5 text-xs space-y-1">
            ${(o.items || []).map(it => `<div class="flex justify-between"><span>${escapeHtml(it.name)} x ${it.qty}</span><span>฿${(it.price * it.qty).toLocaleString()}</span></div>`).join('')}
          </div>
          <div class="flex flex-wrap items-center gap-2 pt-1">
            ${o.slipData ? `<button onclick="app.viewSlip('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 font-medium">🧾 ดูสลิป</button>` : ''}
            <button onclick="app.revertCompletedOrder('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 font-medium">↩️ ย้ายกลับหน้าออเดอร์</button>
            <button onclick="app.moveOrderToTrash('${o.id}')" class="ml-auto text-xs px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600">🗑️ ย้ายลงถังขยะ</button>
          </div>
        </div>`;
    }).join('');
  },

  async revertCompletedOrder(orderId) {
    if (!confirm('ย้ายออเดอร์นี้กลับไปหน้า "📦 ออเดอร์" (สถานะยืนยันยอดแล้ว)?')) return;
    await updateDoc(doc(db, 'orders', orderId), { status: 'confirmed', completedAtMs: null, completedLot: '' });
  },

  async clearAllCompleted() {
    const completed = state.orders.filter(o => !o.isTrashed && o.status === 'delivered');
    if (!completed.length) return alert('ไม่มีรายการให้ล้างครับ');
    if (!confirm(`ย้ายรายการที่สำเร็จทั้งหมด ${completed.length} บิล ลงถังขยะ? (รายได้ของบิลที่ย้ายลงถังขยะจะถูกนำออกจากหน้ากำไรด้วย)`)) return;
    const nowMs = Date.now();
    for (const o of completed) {
      await updateDoc(doc(db, 'orders', o.id), { isTrashed: true, trashedAtMs: nowMs });
    }
  },

  // ---------- ถังขยะ ----------
  async moveOrderToTrash(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    const warn = (o.status === 'pending' || o.status === 'confirmed')
      ? '\n\n⚠️ หมายเหตุ: การย้ายลงถังขยะจะไม่คืนสต็อกอัตโนมัติ (หากเป็นบิลปลอมที่ต้องการคืนสต็อก กรุณากด "ยกเลิก & คืนสต็อก" ก่อนแล้วค่อยลบนะครับ)'
      : '';
    if (!confirm(`ย้ายออเดอร์ ${o.orderCode} ลงถังขยะ? (เก็บไว้ 30 วันก่อนลบถาวรอัตโนมัติ)${warn}`)) return;
    await updateDoc(doc(db, 'orders', orderId), { isTrashed: true, trashedAtMs: Date.now() });
  },

  async restoreOrder(orderId) {
    await updateDoc(doc(db, 'orders', orderId), { isTrashed: false, trashedAtMs: null });
  },

  async permanentDeleteOrder(orderId) {
    if (!confirm('ลบออเดอร์นี้ถาวรทันที? (ไม่สามารถกู้คืนได้อีก)')) return;
    await deleteDoc(doc(db, 'orders', orderId));
  },

  async emptyTrash() {
    const trashed = state.orders.filter(o => !!o.isTrashed);
    if (!trashed.length) return alert('ถังขยะว่างอยู่แล้วครับ');
    if (!confirm(`ลบออเดอร์ทั้งหมด ${trashed.length} บิล ในถังขยะออกถาวรทันที?`)) return;
    for (const o of trashed) {
      await deleteDoc(doc(db, 'orders', o.id));
    }
  },

  async toggleOrderPacked(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    await updateDoc(doc(db, 'orders', orderId), { packed: !o.packed });
  },
  viewSlip(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o?.slipData) return;
    document.getElementById('slip-modal-img').src = o.slipData;
    document.getElementById('slip-modal').classList.remove('hidden');
  },
  async updateOrderStatus(orderId, status) {
    const payload = { status };
    if (status === 'delivered') {
      payload.completedAtMs = Date.now();
      payload.packed = true;
    }
    await updateDoc(doc(db, 'orders', orderId), payload);
  },
  async cancelOrder(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o || o.status === 'cancelled') return;
    if (!confirm(`ยืนยันยกเลิกออเดอร์ ${o.orderCode} และคืนสต็อก + โควตารายวันทั้งหมด?`)) return;

    await updateDoc(doc(db, 'orders', orderId), { status: 'cancelled', needsReschedule: false });
    for (const it of (o.items || [])) {
      try { await updateDoc(doc(db, 'products', it.productId), { stock: increment(it.qty) }); } catch {}
    }

    if (o.dateKey) {
      const totalQty = (o.items || []).reduce((sum, it) => sum + Number(it.qty || 0), 0);
      const statRef = doc(db, 'dailyStats', o.dateKey);
      try {
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(statRef);
          if (!snap.exists()) return;
          tx.update(statRef, {
            orderCount: Math.max(0, Number(snap.data().orderCount || 0) - 1),
            itemCount: Math.max(0, Number(snap.data().itemCount || 0) - totalQty)
          });
        });
      } catch {}
    }

    if (o.couponCode) {
      const cpRef = doc(db, 'coupons', o.couponCode);
      try {
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(cpRef);
          if (!snap.exists()) return;
          tx.update(cpRef, { usedCount: Math.max(0, Number(snap.data().usedCount || 0) - 1) });
        });
      } catch {}
    }
  },

  // ---------- แอดมินดู/แก้ไขข้อมูลส่วนตัวสมาชิก & รีเซ็ตรหัสผ่าน ----------
  renderAdminMembers() {
    const countEl = document.getElementById('admin-members-count');
    const listEl = document.getElementById('admin-members-list');
    if (!listEl) return;

    const kw = (document.getElementById('admin-members-search')?.value || '').trim().toLowerCase();
    const list = state.members.filter(m =>
      !kw ||
      (m.nickname || '').toLowerCase().includes(kw) ||
      (m.firstName || '').toLowerCase().includes(kw) ||
      (m.classRoom || '').toLowerCase().includes(kw) ||
      (m.studentId || '').toLowerCase().includes(kw) ||
      (m.email || '').toLowerCase().includes(kw)
    );
    countEl.textContent = `ทั้งหมด ${state.members.length} คน`;

    if (!list.length) {
      listEl.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ยังไม่มีรายชื่อสมาชิกครับ</div>';
      return;
    }
    listEl.innerHTML = list.map(m => `
      <div class="bg-white rounded-2xl border p-3.5 flex items-center justify-between gap-2.5">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-10 h-10 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center overflow-hidden shrink-0 text-lg border border-orange-200">
            ${renderAvatarContent(m.photoData, '👤')}
          </div>
          <div class="min-w-0">
            <p class="font-semibold text-sm text-slate-900 truncate">
              ${escapeHtml(m.nickname)} (${escapeHtml(m.firstName)})
              <span class="text-xs font-medium px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 ml-1">${escapeHtml(m.classRoom)}</span>
            </p>
            <p class="text-xs text-slate-500 mt-0.5 truncate">รหัส ${escapeHtml(m.studentId)} · ${escapeHtml(m.contact)} · ${escapeHtml(m.email)}</p>
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button onclick="app.openAdminMemberModal('${m.id}')" class="text-xs px-2.5 py-1.5 rounded-xl bg-blue-50 text-blue-700 hover:bg-blue-100 font-medium">👁️ ดู/แก้</button>
          <button onclick="app.deleteMember('${m.id}')" class="text-xs px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-100">ลบ</button>
        </div>
      </div>`).join('');
  },

  openAdminMemberModal(uid) {
    const m = state.members.find(x => x.id === uid);
    if (!m) return;
    state.editingMemberEmail = m.email || '';

    const memberOrders = state.orders.filter(o => !o.isTrashed && o.userId === uid && (o.status === 'confirmed' || o.status === 'delivered'));
    const totalSpent = memberOrders.reduce((s, o) => s + Number(o.total || 0), 0);

    document.getElementById('adm-mem-uid').value = m.id;
    document.getElementById('adm-mem-avatar').innerHTML = renderAvatarContent(m.photoData, '👤');
    document.getElementById('adm-mem-email').textContent = m.email || 'ไม่มีข้อมูลอีเมล';
    document.getElementById('adm-mem-stats').textContent = `สั่งซื้อสำเร็จแล้ว ${memberOrders.length} บิล · ยอดรวม ฿${totalSpent.toLocaleString()}`;
    document.getElementById('adm-mem-remove-photo-btn').classList.toggle('hidden', !(m.photoData && m.photoData.startsWith('data:image/')));

    document.getElementById('adm-mem-nickname').value = m.nickname || '';
    document.getElementById('adm-mem-firstname').value = m.firstName || '';
    document.getElementById('adm-mem-grade').value = m.grade || 'ม.5';
    document.getElementById('adm-mem-room').value = m.room || '';
    document.getElementById('adm-mem-student-id').value = m.studentId || '';
    document.getElementById('adm-mem-contact').value = m.contact || '';

    document.getElementById('admin-member-modal').classList.remove('hidden');
  },

  closeAdminMemberModal() {
    document.getElementById('admin-member-modal').classList.add('hidden');
  },

  async saveAdminMemberEdit(e) {
    e.preventDefault();
    const uid = document.getElementById('adm-mem-uid').value;
    if (!uid) return;
    const grade = document.getElementById('adm-mem-grade').value;
    const room = document.getElementById('adm-mem-room').value.trim();
    try {
      await updateDoc(doc(db, 'users', uid), {
        nickname: document.getElementById('adm-mem-nickname').value.trim(),
        firstName: document.getElementById('adm-mem-firstname').value.trim(),
        grade,
        room,
        classRoom: `${grade}/${room}`,
        studentId: document.getElementById('adm-mem-student-id').value.trim(),
        contact: document.getElementById('adm-mem-contact').value.trim(),
        updatedAt: serverTimestamp()
      });
      alert('บันทึกการแก้ไขข้อมูลสมาชิกเรียบร้อยครับ!');
      this.closeAdminMemberModal();
    } catch (err) {
      alert('แก้ไขไม่สำเร็จ: ' + err.message);
    }
  },

  async adminClearMemberAvatar() {
    const uid = document.getElementById('adm-mem-uid').value;
    if (!uid || !confirm('ลบรูปโปรไฟล์ของสมาชิกคนนี้?')) return;
    try {
      await updateDoc(doc(db, 'users', uid), { photoData: '' });
      document.getElementById('adm-mem-avatar').innerHTML = '👤';
      document.getElementById('adm-mem-remove-photo-btn').classList.add('hidden');
    } catch (err) {
      alert('ลบรูปไม่สำเร็จ: ' + err.message);
    }
  },

  async adminSendPasswordReset() {
    if (!state.editingMemberEmail) return alert('สมาชิกคนนี้ไม่มีข้อมูลอีเมลในระบบครับ');
    if (!confirm(`ส่งลิงก์รีเซ็ตรหัสผ่านไปที่อีเมล ${state.editingMemberEmail}?`)) return;
    try {
      await sendPasswordResetEmail(auth, state.editingMemberEmail);
      alert(`ส่งลิงก์รีเซ็ตรหัสผ่านไปที่ ${state.editingMemberEmail} เรียบร้อยแล้วครับ! แจ้งให้เพื่อนเปิดดูในกล่องขาเข้าหรือ Spam ได้เลย`);
    } catch (err) {
      alert('ส่งลิงก์ไม่สำเร็จ: ' + err.message);
    }
  },

  async deleteMember(uid) {
    if (!confirm('ลบข้อมูลสมาชิกคนนี้ออกจากระบบ?')) return;
    await deleteDoc(doc(db, 'users', uid));
  },

  // ---------- โค้ดส่วนลด ----------
  async saveCoupon(e) {
    e.preventDefault();
    const code = document.getElementById('cp-code').value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!code) return alert('กรุณาตั้งรหัสโค้ดเป็นภาษาอังกฤษหรือตัวเลขครับ');
    const type = document.getElementById('cp-type').value;
    const value = Number(document.getElementById('cp-value').value);
    if (type === 'percent' && value > 100) return alert('ส่วนลดเปอร์เซ็นต์ต้องไม่เกิน 100% ครับ');

    try {
      await setDoc(doc(db, 'coupons', code), {
        code,
        type,
        value,
        minSpend: Math.max(0, Number(document.getElementById('cp-min').value || 0)),
        maxUses: Math.max(0, Number(document.getElementById('cp-max').value || 0)),
        usedCount: 0,
        active: true,
        createdAt: serverTimestamp()
      });
      document.getElementById('coupon-form').reset();
      alert(`สร้างโค้ด ${code} เรียบร้อยครับ!`);
    } catch (err) {
      alert('สร้างโค้ดไม่สำเร็จ: ' + err.message);
    }
  },
  async toggleCouponActive(code) {
    const c = state.coupons.find(x => x.id === code);
    if (c) await updateDoc(doc(db, 'coupons', code), { active: !c.active });
  },
  async deleteCoupon(code) {
    if (confirm(`ลบโค้ดส่วนลด "${code}"?`)) await deleteDoc(doc(db, 'coupons', code));
  },

  // ---------- ประเภทสินค้า ----------
  async addCategory(e) {
    e.preventDefault();
    const input = document.getElementById('new-cat-name');
    const name = input.value.trim();
    if (!name) return;
    if (name === 'ทั้งหมด' || state.settings.categories.includes(name)) return alert('มีประเภทสินค้านี้อยู่แล้วครับ');
    try {
      await setDoc(doc(db, 'settings', 'shop'), { categories: [...state.settings.categories, name] }, { merge: true });
      input.value = '';
    } catch (err) {
      alert('เพิ่มหมวดหมู่ไม่สำเร็จ: ' + err.message);
    }
  },
  async renameCategory(idx) {
    const oldName = state.settings.categories[idx];
    if (!oldName) return;
    const newName = prompt('เปลี่ยนชื่อประเภทสินค้า:', oldName)?.trim();
    if (!newName || newName === oldName) return;
    if (newName === 'ทั้งหมด' || state.settings.categories.includes(newName)) return alert('ชื่อประเภทนี้ซ้ำกับที่มีอยู่แล้วครับ');
    try {
      const next = [...state.settings.categories];
      next[idx] = newName;
      await setDoc(doc(db, 'settings', 'shop'), { categories: next }, { merge: true });
      for (const p of state.products.filter(p => p.category === oldName)) {
        await updateDoc(doc(db, 'products', p.id), { category: newName });
      }
    } catch (err) {
      alert('เปลี่ยนชื่อไม่สำเร็จ: ' + err.message);
    }
  },
  async deleteCategory(idx) {
    const cats = state.settings.categories;
    if (cats.length <= 1) return alert('ต้องเหลือประเภทสินค้าไว้อย่างน้อย 1 ประเภทครับ');
    const target = cats[idx];
    const next = cats.filter((_, i) => i !== idx);
    const fallback = next.includes('อื่นๆ') ? 'อื่นๆ' : next[0];
    const affected = state.products.filter(p => p.category === target);
    const msg = affected.length > 0
      ? `ลบประเภท "${target}"?\n(สินค้า ${affected.length} รายการในหมวดนี้จะถูกย้ายไปที่ "${fallback}" อัตโนมัติ)`
      : `ยืนยันลบประเภท "${target}"?`;
    if (!confirm(msg)) return;
    try {
      await setDoc(doc(db, 'settings', 'shop'), { categories: next }, { merge: true });
      for (const p of affected) await updateDoc(doc(db, 'products', p.id), { category: fallback });
    } catch (err) {
      alert('ลบหมวดหมู่ไม่สำเร็จ: ' + err.message);
    }
  },

  // ---------- สินค้า & ราคาทุน ----------
  async handleProductImageSelect(e) {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const compressed = await compressProductImage(file);
      state.productImageDraft = compressed;
      document.getElementById('prod-img-preview').innerHTML = `<img src="${compressed}" class="w-full h-full object-cover" alt="">`;
      document.getElementById('prod-remove-img-btn').classList.remove('hidden');
    } catch {
      alert('อ่านไฟล์รูปไม่สำเร็จ กรุณาลองเลือกรูปใหม่ครับ');
    }
  },
  removeProductImage() {
    state.productImageDraft = '';
    document.getElementById('prod-img-input').value = '';
    document.getElementById('prod-img-preview').innerHTML = '📷';
    document.getElementById('prod-remove-img-btn').classList.add('hidden');
  },
  async saveProduct(e) {
    e.preventDefault();
    const id = document.getElementById('prod-id').value;
    const costRaw = document.getElementById('prod-cost').value.trim();
    const data = {
      name: document.getElementById('prod-name').value.trim(),
      category: document.getElementById('prod-category').value,
      badge: document.getElementById('prod-badge').value,
      price: Number(document.getElementById('prod-price').value),
      stock: Number(document.getElementById('prod-stock').value),
      icon: document.getElementById('prod-icon').value.trim() || '📦'
    };
    if (state.productImageDraft !== undefined) data.photoData = state.productImageDraft;
    else if (!id) data.photoData = '';

    try {
      let prodId = id;
      if (id) {
        await updateDoc(doc(db, 'products', id), data);
      } else {
        const ref = await addDoc(collection(db, 'products'), data);
        prodId = ref.id;
      }
      if (costRaw !== '') {
        await setDoc(doc(db, 'settings', 'costs'), { [prodId]: Number(costRaw) }, { merge: true });
      }
      this.resetProductForm();
    } catch (err) {
      alert('บันทึกไม่สำเร็จ: ' + err.message);
    }
  },
  editProduct(id) {
    const p = state.products.find(x => x.id === id);
    if (!p) return;
    state.productImageDraft = undefined;
    document.getElementById('prod-img-input').value = '';
    document.getElementById('prod-id').value = p.id;
    document.getElementById('prod-name').value = p.name;

    const catSelect = document.getElementById('prod-category');
    if (![...catSelect.options].some(o => o.value === p.category)) {
      const opt = document.createElement('option');
      opt.value = p.category;
      opt.textContent = p.category;
      catSelect.appendChild(opt);
    }
    catSelect.value = p.category;
    document.getElementById('prod-badge').value = p.badge || '';
    document.getElementById('prod-price').value = p.price;
    document.getElementById('prod-cost').value = state.productCosts[p.id] ?? '';
    document.getElementById('prod-stock').value = p.stock;
    document.getElementById('prod-icon').value = p.icon || '';

    const previewEl = document.getElementById('prod-img-preview');
    const removeBtn = document.getElementById('prod-remove-img-btn');
    if (p.photoData && p.photoData.startsWith('data:image/')) {
      previewEl.innerHTML = `<img src="${p.photoData}" class="w-full h-full object-cover" alt="">`;
      removeBtn.classList.remove('hidden');
    } else {
      previewEl.innerHTML = '📷';
      removeBtn.classList.add('hidden');
    }
    document.getElementById('product-form-title').textContent = '✏️ แก้ไขสินค้า';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },
  resetProductForm() {
    document.getElementById('product-form').reset();
    document.getElementById('prod-id').value = '';
    state.productImageDraft = undefined;
    document.getElementById('prod-img-input').value = '';
    document.getElementById('prod-img-preview').innerHTML = '📷';
    document.getElementById('prod-remove-img-btn').classList.add('hidden');
    document.getElementById('product-form-title').textContent = '➕ เพิ่มสินค้าใหม่';
  },
  async adjustStock(id, delta) {
    const p = state.products.find(x => x.id === id);
    if (p) await updateDoc(doc(db, 'products', id), { stock: Math.max(0, p.stock + delta) });
  },
  async deleteProduct(id) {
    if (confirm('ลบสินค้านี้ออกจากร้าน?')) await deleteDoc(doc(db, 'products', id));
  },
  async seedSampleProducts() {
    if (!confirm('เพิ่มสินค้าตัวอย่าง 6 รายการลงฐานข้อมูล?')) return;
    const samples = [
      { name: 'มาม่าหมูสับ (ซอง)', category: 'มาม่าดิบ', badge: '🔥 ขายดี', price: 8, cost: 5.5, stock: 20, icon: '🍜', photoData: '' },
      { name: 'ไวไวรสปรุงสำเร็จ', category: 'มาม่าดิบ', badge: '', price: 8, cost: 5.5, stock: 15, icon: '🥢', photoData: '' },
      { name: 'เลย์รสมันฝรั่งแท้ (ซองเล็ก)', category: 'ขนมขบเคี้ยว', badge: '⭐ แนะนำ', price: 12, cost: 9, stock: 12, icon: '🥔', photoData: '' },
      { name: 'ปาร์ตี้รสคาราเมล', category: 'ขนมขบเคี้ยว', badge: '✨ มาใหม่', price: 10, cost: 7.5, stock: 10, icon: '🍿', photoData: '' },
      { name: 'ปากกาลูกลื่นน้ำเงิน 0.5', category: 'เครื่องเขียน', badge: '', price: 10, cost: 6, stock: 15, icon: '🖊️', photoData: '' },
      { name: 'ลิควิดเทปลบคำผิด', category: 'เครื่องเขียน', badge: '', price: 25, cost: 18, stock: 8, icon: '📎', photoData: '' }
    ];
    try {
      const costUpdates = {};
      for (const item of samples) {
        const { cost, ...prodData } = item;
        const ref = await addDoc(collection(db, 'products'), prodData);
        costUpdates[ref.id] = cost;
      }
      await setDoc(doc(db, 'settings', 'costs'), costUpdates, { merge: true });
      alert('ลงสินค้าตัวอย่างพร้อมราคาทุนเรียบร้อยครับ!');
    } catch (err) {
      alert('เพิ่มไม่ได้: ' + err.message);
    }
  },

  // ---------- ตั้งค่าร้าน & Discord ----------
  async testDiscordWebhook() {
    const url = document.getElementById('set-discord-webhook').value.trim();
    if (!url) return alert('กรุณาวางลิงก์ Discord Webhook URL ก่อนกดทดสอบครับ');
    try {
      const ok = await sendDiscordNotification(url, {
        shopName: state.settings.shopName,
        orderCode: 'TEST-001',
        customerName: 'ทดสอบระบบ',
        firstName: 'แอดมิน',
        studentId: '00000',
        room: 'ม.5/1',
        contact: 'ทดสอบแจ้งเตือน',
        pickup: state.settings.pickupLocation || 'ห้อง ม.5/1',
        note: 'หากเห็นข้อความนี้แสดงว่าเชื่อมต่อ Discord สำเร็จ 100%!',
        items: [{ name: 'มาม่าหมูสับ (ทดสอบ)', price: 8, qty: 2 }],
        total: 16
      });
      alert(ok ? 'ส่งข้อความทดสอบเข้า Discord สำเร็จ! เช็กในห้องแชทได้เลยครับ' : 'ส่งไม่สำเร็จ กรุณาเช็กลิงก์ Webhook อีกครั้งครับ');
    } catch {
      alert('เชื่อมต่อ Discord ไม่ได้ กรุณาตรวจสอบลิงก์ Webhook ครับ');
    }
  },
  async saveSettings(e) {
    e.preventDefault();
    try {
      await setDoc(doc(db, 'settings', 'shop'), {
        shopName: document.getElementById('set-shop-name').value.trim(),
        pickupLocation: document.getElementById('set-pickup-location').value.trim(),
        inviteCode: document.getElementById('set-invite-code').value.trim().toUpperCase(),
        promptpayId: document.getElementById('set-promptpay-id').value.trim(),
        promptpayName: document.getElementById('set-promptpay-name').value.trim(),
        cutoffNote: document.getElementById('set-cutoff-note').value.trim(),
        isOpen: document.getElementById('set-is-open').checked,
        autoCutoffEnabled: document.getElementById('set-auto-cutoff').checked,
        openTime: document.getElementById('set-open-time').value || '06:00',
        cutoffTime: document.getElementById('set-cutoff-time').value || '21:00',
        dailyOrderCap: Math.max(0, Number(document.getElementById('set-daily-order-cap').value || 0)),
        dailyItemCap: Math.max(0, Number(document.getElementById('set-daily-item-cap').value || 0))
      }, { merge: true });

      await setDoc(doc(db, 'settings', 'integrations'), {
        discordWebhookUrl: document.getElementById('set-discord-webhook').value.trim()
      }, { merge: true });

      alert('บันทึกการตั้งค่าทั้งหมดเรียบร้อยครับ!');
    } catch (err) {
      alert('บันทึกไม่ได้: ' + err.message);
    }
  }
};

// ---------- เริ่มการทำงาน Real-time Listeners และนาฬิกา ----------
subscribeDailyStats(state.currentDateKey);
renderAllCalendars();

setInterval(() => {
  const nowKey = getBangkokNow().dateKey;
  if (nowKey !== state.currentDateKey) {
    subscribeDailyStats(nowKey);
    renderAllCalendars();
  }
  updateLiveAvailabilityUI();
}, 1000);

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

onSnapshot(collection(db, 'products'), (snap) => {
  state.products = snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.category || '').localeCompare(b.category || '', 'th') || (a.name || '').localeCompare(b.name || '', 'th'));
  renderCategories();
  renderAdminCategories();
  window.app.renderProducts();
  renderAdminStock();
  updateCartBar();
}, (err) => {
  document.getElementById('products-grid').innerHTML =
    `<div class="col-span-full text-center py-10 text-rose-500 text-sm">เชื่อมต่อฐานข้อมูลไม่ได้ (${escapeHtml(err.message)})</div>`;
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
  state.discordWebhookUrl = '';

  renderRequestsModal();

  if (!state.user) {
    updateMemberHeaderUI();
    renderAllCalendars();
    return;
  }

  state.unsubs.integrations = onSnapshot(doc(db, 'settings', 'integrations'), (snap) => {
    state.discordWebhookUrl = snap.exists() ? (snap.data().discordWebhookUrl || '') : '';
    const input = document.getElementById('set-discord-webhook');
    if (input) input.value = state.discordWebhookUrl;
  });

  state.unsubs.profile = onSnapshot(doc(db, 'users', state.user.uid), (snap) => {
    state.userProfile = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    updateMemberHeaderUI();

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