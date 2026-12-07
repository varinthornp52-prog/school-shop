import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./config.js";
import { escapeHtml, getBangkokNow, formatCountdown } from "./utils.js";
import {
  isSelectableDeliveryDate,
  getFirstAvailableDeliveryDate,
  formatThaiDate,
  buildCalendarHTML
} from "./calendar.js";
import { getThemeConfig } from "./themes.js";

export const RETENTION_DAYS = 30;
export const RETENTION_MS = RETENTION_DAYS * 86400 * 1000;

function loadLocalWishlist() {
  try {
    const parsed = JSON.parse(localStorage.getItem('shop_wishlist') || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const state = {
  user: null,
  userProfile: null,
  isAdmin: false,
  expressMode: false,
  authMode: 'login',
  pendingCheckout: false,
  avatarDraft: undefined,
  productImageDraft: undefined,
  requestImageDraft: '',
  budgetDraft: [],
  editingMemberEmail: '',
  purgedIds: new Set(),
  productShuffleWeights: {},
  products: [],
  productCosts: {},
  orders: [],
  myOrders: [],
  members: [],
  requests: [],
  allRequests: [],
  coupons: [],
  reviews: [],
  leaderboard: null,
  hiddenLeaderboardUids: new Set(),
  localWishlist: loadLocalWishlist(),
  activeProductModalId: null,
  reviewRatingDraft: 5,
  appliedCoupon: null,
  useStampDiscount: false,
  cancelModalOrderId: null,
  cancelModalMode: 'cancel',
  refundMethodDraft: 'promptpay',
  adminCancelOrderId: null,
  adminRefundOrderId: null,
  adminRefundSlipBase64: '',
  myChat: null,
  allChats: [],
  activeAdminChatUid: null,
  redeemingBagItemId: null,
  bagRedeemDate: '',
  cart: {},
  selectedCategory: 'ทั้งหมด',
  selectedMacroCategory: 'ทั้งหมด',
  searchFilters: {
    sort: 'default',
    minPrice: '',
    maxPrice: '',
    promoOnly: false
  },
  pickingItemChecks: {},
  displayCategories: ['ทั้งหมด'],
  slipBase64: '',
  adminTab: 'picking',
  orderFilter: 'all',
  orderDateFilter: 'all',
  selectedDeliveryDate: '',
  rescheduleOrderId: null,
  rescheduleDate: '',
  calOffset: { store: 0, admin: 0, checkout: 0, reschedule: 0, bagRedeem: 0 },
  dashboardPeriod: '7d',
  currentDateKey: getBangkokNow().dateKey,
  dailyStats: { orderCount: 0, itemCount: 0, capacityCount: 0 },
  discordWebhookUrl: '',
  lastCanOrder: null,
  unsubs: {
    orders: null,
    members: null,
    profile: null,
    myOrders: null,
    dailyStats: null,
    leaderboard: null,
    costs: null,
    coupons: null,
    myChat: null,
    allChats: null
  },
  settings: {
    shopName: 'ร้านชำห้อง 5/1',
    theme: 'default',
    announcementText: '',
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
    dailyCapacityCap: 250,
    stampEnabled: true,
    stampBahtPerPoint: 20,
    stampRedeemTarget: 10,
    stampRedeemDiscount: 15,
    budgetRandomizerEnabled: true,
    multiBuyEnabled: false,
    multiBuyMinQty: 3,
    multiBuyDiscount: 2,
    multiBuyMinItemPrice: 0,
    multiBuyMinSpend: 0,
    freeGiftEnabled: false,
    freeGiftMinSpend: 30,
    freeGiftProductId: '',
    freeGiftText: 'ลูกอมฟรี 1 เม็ด',
    addonMaxPrice: 10,
    referralEnabled: true,
    referralBonusStamps: 2,
    referralMaxPerUser: 5,
    closedDeliveryDates: [],
    categories: ['มาม่าดิบ', 'ขนมขบเคี้ยว', 'เครื่องเขียน', 'เซตคอมโบ & ถุงสุ่ม', 'อื่นๆ'],
    macroCategories: ['อาหารและขนม', 'ของใช้ส่วนตัว', 'เครื่องเขียน', 'อาหารสัตว์', 'อื่นๆ']
  }
};

export const statusMap = {
  pending: { label: 'รอตรวจสลิป', cls: 'bg-amber-100 text-amber-800' },
  confirmed: { label: 'ยืนยันยอดแล้ว', cls: 'bg-blue-100 text-blue-800' },
  delivered: { label: 'รับของแล้ว', cls: 'bg-emerald-100 text-emerald-800' },
  cancelled: { label: 'ยกเลิกแล้ว', cls: 'bg-rose-100 text-rose-700' }
};

export const refundStatusMap = {
  need_info: { label: '⚠️ รอส่งเลขบัญชีคืนเงิน', cls: 'bg-rose-600 text-white' },
  requested: { label: '💸 รอแอดมินโอนคืน', cls: 'bg-amber-100 text-amber-800' },
  completed: { label: '✅ คืนเงินเรียบร้อย', cls: 'bg-emerald-100 text-emerald-700' }
};

export const reqStatusMap = {
  open: { label: 'รอพิจารณา', cls: 'bg-slate-100 text-slate-600' },
  planned: { label: '🔥 กำลังหามาลง', cls: 'bg-amber-100 text-amber-800' },
  added: { label: '✅ ลงขายแล้ว!', cls: 'bg-emerald-100 text-emerald-700' }
};

// คำนวณความจุสินค้า (มาตรฐาน: เยลลี่พิซซ่า = 2 หน่วย)
export function getProductCapacity(p) {
  if (!p) return 5;
  if (p.capacity !== undefined && p.capacity !== '' && Number(p.capacity) > 0) {
    return Number(p.capacity);
  }
  const text = `${p.name || ''} ${p.category || ''}`.toLowerCase();
  if (/เยลลี่|ปีโป้|ลูกอม|หมากฝรั่ง|กัมมี่|พิซซ่า/.test(text)) return 2;
  if (/ปากกา|ดินสอ|ยางลบ|ลิควิด|ไม้บรรทัด|เครื่องเขียน/.test(text)) return 3;
  if (/มาม่า|ไวไว|ยำยำ|บะหมี่/.test(text)) return 6;
  if (/เลย์|ปาร์ตี้|เทสโต|โปเต้|คอนเน่|โดริโทส|ขนมขบเคี้ยว|ถุงใหญ่/.test(text)) return 25;
  if (/คอมโบ|ถุงสุ่ม/.test(text)) return 25;
  if (/น้ำ|นม|เครื่องดื่ม|ขวด|กล่อง/.test(text)) return 15;
  return 5;
}

export function getProductShuffleWeight(id) {
  if (state.productShuffleWeights[id] === undefined) {
    state.productShuffleWeights[id] = Math.random();
  }
  return state.productShuffleWeights[id];
}

export function clearUserListeners() {
  ['orders', 'members', 'profile', 'myOrders', 'costs', 'coupons', 'myChat', 'allChats'].forEach(k => {
    if (state.unsubs[k]) {
      state.unsubs[k]();
      state.unsubs[k] = null;
    }
  });
}

export function parseTimeToSeconds(hhmm, fallbackSec) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return fallbackSec;
  return Number(m[1]) * 3600 + Number(m[2]) * 60;
}

export function toBangkokDateKey(dateObj) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(dateObj);
  const m = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${m.year}-${m.month}-${m.day}`;
}

export function getOrderDateKey(order) {
  if (order.dateKey) return order.dateKey;
  if (order.createdAt?.toDate) return toBangkokDateKey(order.createdAt.toDate());
  return state.currentDateKey;
}

export function dateKeyDiffDays(todayKey, targetKey) {
  const a = new Date(todayKey + 'T00:00:00Z');
  const b = new Date(targetKey + 'T00:00:00Z');
  return Math.round((a - b) / 86400000);
}

export function getDaysRemaining(timestampMs) {
  if (!timestampMs) return RETENTION_DAYS;
  const elapsedDays = Math.floor((Date.now() - timestampMs) / 86400000);
  return Math.max(0, RETENTION_DAYS - elapsedDays);
}

export function renderAvatarContent(photoData, fallbackIcon) {
  if (photoData && typeof photoData === 'string' && photoData.startsWith('data:image/')) {
    return `<img src="${photoData}" class="w-full h-full object-cover" alt="profile">`;
  }
  if (!fallbackIcon || fallbackIcon === '👤') {
    return getThemeConfig(state.settings.theme).memberFallbackIcon || '👤';
  }
  return fallbackIcon;
}

export function getBadgeStyle(badge) {
  if (!badge) return '';
  if (badge.includes('ขายดี')) return 'bg-rose-500 text-white';
  if (badge.includes('มาใหม่')) return 'bg-emerald-500 text-white';
  if (badge.includes('แนะนำ')) return 'bg-amber-500 text-white';
  if (badge.includes('พิเศษ')) return 'bg-violet-600 text-white';
  if (badge.includes('คอมโบ')) return 'bg-orange-600 text-white';
  if (badge.includes('ถุงสุ่ม')) return 'bg-fuchsia-600 text-white';
  return 'bg-slate-800 text-white';
}

export function renderProductMedia(p, heightClass = 'aspect-square') {
  const isDetail = heightClass === 'h-48' || heightClass === 'detail';
  const frameCls = isDetail
    ? 'w-full h-64 sm:h-72 rounded-2xl'
    : 'w-full aspect-square rounded-xl';

  const badgeHtml = p.badge
    ? `<span class="absolute top-1.5 left-1.5 z-10 text-[9px] sm:text-[10px] font-semibold px-1.5 sm:px-2 py-0.5 rounded-full shadow-sm ${getBadgeStyle(p.badge)}">${escapeHtml(p.badge)}</span>`
    : '';

  let mediaHtml = '';
  if (p.photoData && typeof p.photoData === 'string' && p.photoData.startsWith('data:image/')) {
    mediaHtml = `<div class="${frameCls} bg-white border border-slate-100 flex items-center justify-center overflow-hidden">
      <img src="${p.photoData}" class="w-full h-full object-contain" alt="${escapeHtml(p.name)}">
    </div>`;
  } else if (p.icon && /^https?:\/\//i.test(p.icon.trim())) {
    mediaHtml = `<div class="${frameCls} bg-white border border-slate-100 flex items-center justify-center overflow-hidden">
      <img src="${escapeHtml(p.icon.trim())}" class="w-full h-full object-contain" alt="${escapeHtml(p.name)}">
    </div>`;
  } else {
    mediaHtml = `<div class="${frameCls} bg-orange-50/70 flex items-center justify-center ${isDetail ? 'text-6xl' : 'text-4xl sm:text-5xl'}">${escapeHtml(p.icon || '📦')}</div>`;
  }
  return `<div class="relative">${badgeHtml}${mediaHtml}</div>`;
}

export function renderProductThumb(p) {
  if (p.photoData && typeof p.photoData === 'string' && p.photoData.startsWith('data:image/')) {
    return `<img src="${p.photoData}" class="w-full h-full object-contain bg-white" alt="">`;
  }
  if (p.icon && /^https?:\/\//i.test(p.icon.trim())) {
    return `<img src="${escapeHtml(p.icon.trim())}" class="w-full h-full object-contain bg-white" alt="">`;
  }
  return escapeHtml(p.icon || '📦');
}

export function roundMoney(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export function calculateCouponDiscount(coupon, subtotal) {
  if (!coupon || subtotal <= 0) return 0;
  const val = Number(coupon.value || 0);
  const raw = coupon.type === 'percent' ? roundMoney((subtotal * val) / 100) : roundMoney(val);
  return roundMoney(Math.min(subtotal, Math.max(0, raw)));
}

export function calculateEarnedStamps(amount) {
  if (state.settings.stampEnabled === false) return 0;
  const bahtPer = Math.max(0.01, roundMoney(state.settings.stampBahtPerPoint || 20));
  return Math.floor((Math.max(0, Number(amount || 0)) + 1e-9) / bahtPer);
}

export function getDeliveryCountMap() {
  const map = {};
  state.orders.forEach(o => {
    if (!o.isTrashed && !o.needsReschedule && (o.status === 'pending' || o.status === 'confirmed') && o.deliveryDate) {
      map[o.deliveryDate] = (map[o.deliveryDate] || 0) + 1;
    }
  });
  return map;
}

export function renderAllCalendars() {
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
    if (state.expressMode) {
      state.selectedDeliveryDate = getFirstAvailableDeliveryDate(today, closed);
      const expLbl = document.getElementById('checkout-express-date-label');
      if (expLbl) expLbl.textContent = state.selectedDeliveryDate ? formatThaiDate(state.selectedDeliveryDate) : 'ไม่มีวันว่างใน 7 วันนี้';
    } else {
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

export function getShopAvailability() {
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
  const capLimit = Number(s.dailyCapacityCap || 0);
  if (orderCap > 0 && stats.orderCount >= orderCap) {
    return {
      canOrder: false,
      badgeText: 'โควตาบิลเต็มแล้ว',
      badgeClass: 'bg-amber-100 text-amber-800',
      closedTitle: '🎒 โควตาออเดอร์วันนี้เต็มแล้ว:',
      closedDesc: ` วันนี้รับครบ ${orderCap} บิลแล้ว กลับมาสั่งใหม่รอบพรุ่งนี้นะครับ`,
      countdownText
    };
  }
  if (capLimit > 0 && Number(stats.capacityCount || 0) >= capLimit) {
    return {
      canOrder: false,
      badgeText: 'ความจุวันนี้เต็มแล้ว',
      badgeClass: 'bg-amber-100 text-amber-800',
      closedTitle: '🎒 ความจุกระเป๋าวันนี้เต็มแล้ว:',
      closedDesc: ` วันนี้รับครบ ${capLimit} หน่วยแล้ว เดี๋ยวหิ้วไปโรงเรียนไม่ไหว กลับมาสั่งใหม่รอบพรุ่งนี้นะครับ`,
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

export function updateCartBar() {
  let totalQty = 0;
  let totalPrice = 0;
  for (const [id, qty] of Object.entries(state.cart)) {
    const p = state.products.find(x => x.id === id);
    if (!p || qty <= 0) { delete state.cart[id]; continue; }
    if (qty > p.stock) state.cart[id] = p.stock;
    const isFlash = Number(p.flashSalePrice || 0) > 0
      && Number(p.flashSalePrice) < Number(p.price || 0)
      && Number(p.flashSaleEnd || 0) > Date.now()
      && Number(p.stock || 0) > 0;
    const unitPrice = isFlash ? roundMoney(p.flashSalePrice) : roundMoney(p.price);
    totalQty += state.cart[id];
    totalPrice = roundMoney(totalPrice + state.cart[id] * unitPrice);
  }
  const bar = document.getElementById('cart-bar');
  const avail = getShopAvailability();
  if (totalQty > 0 && avail.canOrder && !document.getElementById('storefront-view').classList.contains('hidden')) {
    bar.classList.remove('hidden');
    document.getElementById('cart-count-badge').textContent = totalQty;
    document.getElementById('cart-total-text').textContent = `฿${roundMoney(totalPrice).toLocaleString()}`;
  } else {
    bar.classList.add('hidden');
  }
}

export function updateLiveAvailabilityUI(forceRenderProducts = false) {
  const avail = getShopAvailability();
  const s = state.settings;
  const stats = state.dailyStats;

  const badge = document.getElementById('header-status-badge');
  const closedBanner = document.getElementById('closed-banner');
  if (badge.textContent !== avail.badgeText) badge.textContent = avail.badgeText;
  const nextBadgeCls = `text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0 ${avail.badgeClass}`;
  if (badge.className !== nextBadgeCls) badge.className = nextBadgeCls;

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
    if (countdownPill.textContent !== avail.countdownText) countdownPill.textContent = avail.countdownText;
    countdownPill.classList.remove('hidden');
  } else {
    countdownPill.classList.add('hidden');
  }

  const orderCap = Number(s.dailyOrderCap || 0);
  const capLimit = Number(s.dailyCapacityCap || 0);
  const quotaParts = [];
  if (orderCap > 0) quotaParts.push(`เหลือ ${Math.max(0, orderCap - stats.orderCount)}/${orderCap} บิล`);
  if (capLimit > 0) quotaParts.push(`ความจุเหลือ ${Math.max(0, capLimit - Number(stats.capacityCount || 0))}/${capLimit} หน่วย`);

  if (quotaParts.length) {
    const quotaText = `🎒 โควตาวันนี้: ${quotaParts.join(' · ')}`;
    if (quotaPill.textContent !== quotaText) quotaPill.textContent = quotaText;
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

export function subscribeDailyStats(dateKey) {
  if (state.unsubs.dailyStats) state.unsubs.dailyStats();
  state.currentDateKey = dateKey;
  state.unsubs.dailyStats = onSnapshot(doc(db, 'dailyStats', dateKey), (snap) => {
    state.dailyStats = snap.exists()
      ? {
          orderCount: Number(snap.data().orderCount || 0),
          itemCount: Number(snap.data().itemCount || 0),
          capacityCount: Number(snap.data().capacityCount || 0)
        }
      : { orderCount: 0, itemCount: 0, capacityCount: 0 };
    updateLiveAvailabilityUI();
  });
}