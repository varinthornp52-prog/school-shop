import {
  collection, doc, getDoc, addDoc, updateDoc, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./config.js";
import {
  escapeHtml,
  generatePromptPayPayload,
  compressImage,
  getBangkokNow,
  sendDiscordNotification
} from "./utils.js";
import {
  isSelectableDeliveryDate,
  getFirstAvailableDeliveryDate,
  formatThaiDate
} from "./calendar.js";
import {
  state,
  reqStatusMap,
  getProductCapacity,
  getProductShuffleWeight,
  renderProductMedia,
  roundMoney,
  calculateCouponDiscount,
  calculateEarnedStamps,
  getShopAvailability,
  updateCartBar,
  renderAllCalendars
} from "./state.js";
import {
  getUserWishlist,
  getProductRatingStats,
  renderProductDetailModal
} from "./engagement.js";
import { updateMemberHeaderUI, renderMyOrders } from "./member.js";
import { openImageCropper } from "./cropper.js";
import {
  isFlashSaleActive,
  getEffectivePrice,
  renderFlashSaleBanner,
  calculateMultiBuyDiscount,
  renderCheckoutProgressBar,
  renderCheckoutAddons
} from "./growth.js";

const SEVEN_DAYS_MS = 7 * 86400 * 1000;

const SPECIAL_SHELVES = [
  { key: 'แนะนำ', title: '⭐ สินค้าแนะนำ', accent: 'text-amber-700', bg: 'bg-amber-50/70 border-amber-200' },
  { key: 'ขายดี', title: '🔥 สินค้าขายดี', accent: 'text-rose-700', bg: 'bg-rose-50/70 border-rose-200' },
  { key: 'มาใหม่', title: '✨ สินค้ามาใหม่', accent: 'text-emerald-700', bg: 'bg-emerald-50/70 border-emerald-200' },
  { key: 'พิเศษ', title: '💸 ราคาพิเศษ', accent: 'text-violet-700', bg: 'bg-violet-50/70 border-violet-200' }
];

function getGridColumns() {
  const w = window.innerWidth || 1024;
  if (w < 640) return 3;
  if (w < 768) return 4;
  return 5;
}

function getSpecialTagRank(p) {
  const badge = p?.badge || '';
  const idx = SPECIAL_SHELVES.findIndex(s => badge.includes(s.key));
  return idx >= 0 ? idx : 99;
}

function hasPromo(p) {
  const isComboTarget = !!state.settings.comboPromoEnabled && state.settings.comboPromoProductId === p?.id;
  return isFlashSaleActive(p) || isComboTarget || (p?.badge || '').includes('พิเศษ');
}

function calculateComboPromoDiscount(cartItems, subtotal) {
  const s = state.settings;
  if (!s.comboPromoEnabled || !s.comboPromoProductId) return 0;
  const hasTarget = cartItems.some(it => it.id === s.comboPromoProductId && Number(it.qty) > 0);
  const minSpend = roundMoney(s.comboPromoMinSpend || 0);
  const disc = roundMoney(s.comboPromoDiscount || 0);
  if (!hasTarget || subtotal <= minSpend || disc <= 0) return 0;
  return Math.min(disc, subtotal);
}

function sortProductsForStore(list, prioritizeSpecialTag = false) {
  const sortMode = state.searchFilters?.sort || 'default';
  if (sortMode !== 'default') {
    return [...list].sort((a, b) => {
      if (sortMode === 'price_asc') return getEffectivePrice(a) - getEffectivePrice(b);
      if (sortMode === 'price_desc') return getEffectivePrice(b) - getEffectivePrice(a);
      if (sortMode === 'newest') {
        const tA = a.createdAt?.toMillis?.() || 0;
        const tB = b.createdAt?.toMillis?.() || 0;
        if (tA !== tB) return tB - tA;
        return ((b.badge || '').includes('มาใหม่') ? 1 : 0) - ((a.badge || '').includes('มาใหม่') ? 1 : 0);
      }
      if (sortMode === 'oldest') {
        const tA = a.createdAt?.toMillis?.() || 0;
        const tB = b.createdAt?.toMillis?.() || 0;
        return tA - tB;
      }
      if (sortMode === 'bestseller') {
        const bA = (a.badge || '').includes('ขายดี') ? 1 : 0;
        const bB = (b.badge || '').includes('ขายดี') ? 1 : 0;
        if (bA !== bB) return bB - bA;
        return Number(b.soldCount || 0) - Number(a.soldCount || 0);
      }
      return 0;
    });
  }

  return [...list].sort((a, b) => {
    if (prioritizeSpecialTag) {
      const tagA = getSpecialTagRank(a);
      const tagB = getSpecialTagRank(b);
      if (tagA !== tagB) return tagA - tagB;
    }
    const tierA = a.displayMode === 'pin' ? 0 : (a.displayMode === 'top' ? 1 : 2);
    const tierB = b.displayMode === 'pin' ? 0 : (b.displayMode === 'top' ? 1 : 2);
    if (tierA !== tierB) return tierA - tierB;
    if (tierA === 0) {
      const pinDiff = Number(a.pinOrder || 99) - Number(b.pinOrder || 99);
      if (pinDiff !== 0) return pinDiff;
    }
    return getProductShuffleWeight(a.id) - getProductShuffleWeight(b.id);
  });
}

function buildProductCardHTML(p, { avail, isExp, wishlist, isShelf = false }) {
  const inCart = state.cart[p.id] || 0;
  const out = p.stock <= 0;
  const isFav = !isExp && wishlist.includes(p.id);
  const rating = isExp ? { avg: 0, count: 0 } : getProductRatingStats(p.id);
  const isFlash = isFlashSaleActive(p);
  const effPrice = getEffectivePrice(p);
  const isCombo = (p.badge || '').includes('คอมโบ');
  const isMystery = (p.badge || '').includes('ถุงสุ่ม');
  const cardTheme = isFlash
    ? 'bg-rose-50/40 border-rose-300'
    : (isMystery
        ? 'bg-fuchsia-50/40 border-fuchsia-300'
        : (isCombo ? 'bg-orange-50/40 border-orange-300' : 'bg-white border-slate-200'));

  // ป้ายเปอร์เซ็นต์ส่วนลด Flash Sale (Rule of 100)
  const discountPct = (isFlash && Number(p.price) > 0)
    ? Math.round(((Number(p.price) - effPrice) / Number(p.price)) * 100)
    : 0;
  const flashPctBadge = discountPct > 0
    ? `<span class="absolute top-1.5 left-1.5 z-10 px-1.5 py-0.5 rounded-lg bg-rose-600 text-white text-[10px] font-extrabold shadow-sm">-${discountPct}%</span>`
    : '';

  const clickAttr = isExp ? '' : `class="cursor-pointer" onclick="app.openProductModal('${p.id}')"`;
  const wishlistBtn = isExp ? '' : `
    <button type="button" onclick="event.stopPropagation(); app.toggleWishlist('${p.id}')" title="บันทึกของโปรด"
      class="absolute top-1.5 right-1.5 z-10 w-6 h-6 rounded-full bg-white/90 hover:bg-white shadow-sm flex items-center justify-center text-xs transition">
      ${isFav ? '❤️' : '🤍'}
    </button>`;

  // แถวดาวรีวิว + ยอดขายจริง (Bandwagon Effect)
  const soldNum = Number(p.soldCount || 0);
  const ratingRow = isExp ? '' : `
    <div class="flex items-center justify-between mt-0.5 text-[10px] gap-1">
      ${rating.count > 0
        ? `<span class="text-amber-500 font-semibold">★ ${rating.avg.toFixed(1)} <span class="text-slate-400 font-normal">(${rating.count})</span></span>`
        : `<span class="text-slate-400 truncate">☆ รีวิว</span>`}
      ${soldNum > 0 ? `<span class="text-[10px] text-slate-400 shrink-0">ขายแล้ว ${soldNum}</span>` : ''}
    </div>`;

  const priceHtml = isFlash
    ? `<div class="flex items-baseline gap-1 min-w-0">
        <span class="font-bold text-xs sm:text-sm text-rose-600">⚡฿${effPrice}</span>
        <span class="text-[10px] text-slate-400 line-through">฿${p.price}</span>
      </div>`
    : `<span class="font-bold text-xs sm:text-sm text-orange-600">฿${p.price}</span>`;

  // ป้ายสต็อกใกล้หมด (Scarcity / FOMO)
  const stockBadge = out
    ? '<span class="text-[10px] text-rose-500 font-semibold shrink-0">หมด</span>'
    : (p.stock <= 3
        ? `<span class="text-[10px] px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700 font-bold shrink-0">🔥 เหลือ ${p.stock}!</span>`
        : `<span class="text-[10px] text-slate-400 shrink-0">เหลือ ${p.stock}</span>`);

  const restockVoters = Array.isArray(p.restockVoters) ? p.restockVoters : [];
  const restockCount = Number(p.restockCount || restockVoters.length);
  const votedRestock = !!state.user && restockVoters.includes(state.user.uid);

  let actionBtnHtml = '';
  if (out) {
    actionBtnHtml = isExp
      ? `<button disabled class="w-full py-1.5 rounded-xl bg-slate-100 text-slate-400 text-[10px] sm:text-xs font-medium">หมด</button>`
      : `<button type="button" onclick="app.toggleRestockVote('${p.id}')" class="w-full py-1.5 rounded-xl text-[10px] sm:text-xs font-semibold transition truncate px-1 ${votedRestock ? 'bg-amber-500 text-white' : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'}">
          ${votedRestock ? `✅ รอของ (${restockCount})` : `🔔 อยากได้!${restockCount > 0 ? ` (${restockCount})` : ''}`}
        </button>`;
  } else if (!avail.canOrder) {
    actionBtnHtml = `<button disabled class="w-full py-1.5 rounded-xl bg-slate-100 text-slate-400 text-[10px] sm:text-xs font-medium truncate px-1">${avail.badgeText}</button>`;
  } else if (inCart === 0) {
    actionBtnHtml = `<button onclick="app.changeCart('${p.id}', 1)" class="w-full py-1.5 rounded-xl ${isFlash ? 'bg-rose-50 hover:bg-rose-600 text-rose-600' : 'bg-orange-50 hover:bg-orange-500 text-orange-600'} hover:text-white text-[11px] sm:text-xs font-semibold transition">+ ใส่ตะกร้า</button>`;
  } else {
    actionBtnHtml = `<div class="flex items-center justify-between ${isFlash ? 'bg-rose-600' : 'bg-orange-500'} text-white rounded-xl p-0.5">
      <button onclick="app.changeCart('${p.id}', -1)" class="w-6 h-6 rounded-lg bg-white/20 font-bold text-xs">-</button>
      <span class="font-bold text-xs">${inCart}</span>
      <button onclick="app.changeCart('${p.id}', 1)" class="w-6 h-6 rounded-lg bg-white/20 font-bold text-xs">+</button>
    </div>`;
  }

  const sizeCls = isShelf ? 'w-[122px] sm:w-[144px] shrink-0' : '';

  return `
    <div class="product-card ${sizeCls} rounded-2xl border p-2 flex flex-col justify-between gap-1.5 transition hover:shadow-sm ${cardTheme} ${out ? 'opacity-80' : ''}">
      <div ${clickAttr}>
        <div class="relative">
          ${renderProductMedia(p, 'aspect-square')}
          ${flashPctBadge}
          ${wishlistBtn}
        </div>
        <p class="font-semibold text-[11px] sm:text-xs text-slate-900 mt-1.5 line-clamp-2 leading-snug">${escapeHtml(p.name)}</p>
        <div class="flex items-center justify-between mt-1 gap-1">
          ${priceHtml}
          ${stockBadge}
        </div>
        ${ratingRow}
      </div>
      ${actionBtnHtml}
    </div>`;
}

function canDeleteOwnRequest(r, myUid) {
  if (!myUid || r.userId !== myUid || r.isDeleted) return false;
  const votes = Number(r.voteCount || (r.voters || []).length);
  if (votes > 5) return false;
  const createdMs = r.createdAt?.toMillis?.();
  if (createdMs && (Date.now() - createdMs >= SEVEN_DAYS_MS)) return false;
  return true;
}

// ---------- ควบคุมหน้าตาโหมดสั่งด่วน ----------
export function applyExpressModeUI() {
  const isExp = !!state.expressMode;
  if (isExp && state.selectedCategory === '❤️ ของโปรด') {
    state.selectedCategory = 'ทั้งหมด';
  }

  document.getElementById('express-mode-banner')?.classList.toggle('hidden', !isExp);
  document.getElementById('storefront-sidebar')?.classList.toggle('hidden', isExp);
  document.getElementById('request-open-btn')?.classList.toggle('hidden', isExp);
  document.getElementById('bag-open-btn')?.classList.toggle('hidden', isExp || !state.user);

  const gridLayout = document.getElementById('storefront-layout-grid');
  if (gridLayout) {
    gridLayout.className = isExp
      ? 'grid grid-cols-1 gap-4 items-start'
      : 'grid grid-cols-1 lg:grid-cols-[1fr_290px] gap-4 items-start';
  }

  if (isExp) {
    document.getElementById('product-detail-modal')?.classList.add('hidden');
    document.getElementById('request-modal')?.classList.add('hidden');
    state.activeProductModalId = null;
  }

  updateMemberHeaderUI();
  renderMacroCategories();
  renderCategories();
  renderMyOrders();
  window.app?.renderProducts();
  updateCartBar();
}

// ---------- แสดงผลหมวดใหญ่ & หมวดย่อยหน้าร้าน ----------
export function renderMacroCategories() {
  const macros = ['ทั้งหมด', ...(state.settings.macroCategories || ['อาหารและขนม', 'ของใช้ส่วนตัว', 'เครื่องเขียน', 'อาหารสัตว์', 'อื่นๆ'])];
  if (!macros.includes(state.selectedMacroCategory)) state.selectedMacroCategory = 'ทั้งหมด';
  const el = document.getElementById('macro-category-tabs');
  if (!el) return;
  el.innerHTML = macros.map((m, idx) => `
    <button onclick="app.selectMacroCategory(${idx})"
      class="px-3.5 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition ${state.selectedMacroCategory === m ? 'bg-orange-500 text-white shadow-sm' : 'bg-orange-50/70 text-orange-800 border border-orange-200 hover:bg-orange-100'}">
      ${m === 'ทั้งหมด' ? '🗂️ ทุกหมวดใหญ่' : escapeHtml(m)}
    </button>
  `).join('');
}

export function renderCategories() {
  const wishlist = getUserWishlist();
  const catSet = new Set([
    ...(state.settings.categories || []),
    ...state.products.map(p => p.category).filter(Boolean)
  ]);

  state.displayCategories = state.expressMode
    ? ['ทั้งหมด', '🪙 ≤ 5฿', ...catSet]
    : ['ทั้งหมด', '🪙 ≤ 5฿', '❤️ ของโปรด', ...catSet];

  if (!state.displayCategories.includes(state.selectedCategory)) {
    state.selectedCategory = 'ทั้งหมด';
  }
  const tabsEl = document.getElementById('category-tabs');
  if (!tabsEl) return;
  tabsEl.innerHTML = state.displayCategories.map((c, idx) => {
    const label = c === '❤️ ของโปรด' && wishlist.length > 0 ? `❤️ ของโปรด (${wishlist.length})` : c;
    const isFavTab = c === '❤️ ของโปรด';
    const isCheapTab = c === '🪙 ≤ 5฿';
    const activeCls = isFavTab
      ? 'bg-rose-500 text-white'
      : (isCheapTab ? 'bg-amber-500 text-white' : 'bg-slate-900 text-white');
    const inactiveCls = isFavTab
      ? 'bg-rose-50 border border-rose-200 text-rose-600'
      : (isCheapTab ? 'bg-amber-50 border border-amber-200 text-amber-800 font-semibold' : 'bg-white border border-slate-200 text-slate-600');
    return `
      <button onclick="app.selectCategoryByIndex(${idx})"
        class="px-4 py-1.5 rounded-full text-xs font-medium shrink-0 transition ${state.selectedCategory === c ? activeCls : inactiveCls}">
        ${escapeHtml(label)}
      </button>`;
  }).join('');
}

export function renderRequestsModal() {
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
    const allowSelfDelete = canDeleteOwnRequest(r, myUid);
    const hasPhoto = r.photoData && typeof r.photoData === 'string' && r.photoData.startsWith('data:image/');
    const thumbHtml = hasPhoto
      ? `<button type="button" onclick="app.viewRequestImage('${r.id}')" title="กดเพื่อขยายรูป"
          class="w-14 h-14 rounded-xl border border-slate-200 bg-white overflow-hidden shrink-0 hover:ring-2 hover:ring-violet-400 transition">
          <img src="${r.photoData}" class="w-full h-full object-contain" alt="${escapeHtml(r.name)}">
        </button>`
      : '';

    return `
      <div class="border rounded-2xl p-3 flex items-center justify-between gap-3 ${r.status === 'added' ? 'bg-emerald-50/40 border-emerald-200' : 'bg-white'}">
        <div class="flex items-center gap-3 min-w-0 flex-1">
          ${thumbHtml}
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <p class="font-semibold text-sm text-slate-900">${escapeHtml(r.name)}</p>
              <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full ${st.cls}">${st.label}</span>
            </div>
            ${r.note ? `<p class="text-xs text-slate-500 mt-0.5">${escapeHtml(r.note)}</p>` : ''}
            <div class="flex items-center gap-2 mt-1 flex-wrap">
              <p class="text-[11px] text-slate-400">เสนอโดย ${escapeHtml(r.authorName || 'นักเรียน')} ${r.authorRoom ? `(${escapeHtml(r.authorRoom)})` : ''}</p>
              ${allowSelfDelete ? `<button type="button" onclick="app.deleteOwnRequest('${r.id}')" class="text-[11px] text-rose-500 hover:underline font-medium">🗑️ ลบโพสต์นี้</button>` : ''}
            </div>
          </div>
        </div>
        <button onclick="app.toggleRequestVote('${r.id}')" class="shrink-0 flex flex-col items-center justify-center min-w-[54px] py-1.5 px-2.5 rounded-xl border transition ${voted ? 'bg-violet-600 text-white border-violet-600 shadow-sm' : 'bg-slate-50 hover:bg-violet-50 text-slate-700 border-slate-200'}">
          <span class="text-xs leading-none">${voted ? '❤️' : '👍'}</span>
          <span class="text-xs font-bold mt-0.5">${Number(r.voteCount || voters.length)}</span>
        </button>
      </div>`;
  }).join('');
}

function refreshCheckoutSummary() {
  const isExp = !!state.expressMode;
  const itemsEl = document.getElementById('checkout-items');
  let subtotal = 0;
  const cartItems = [];
  const rows = [];

  for (const [id, qty] of Object.entries(state.cart)) {
    const p = state.products.find(x => x.id === id);
    if (!p || qty <= 0) continue;
    const unitPrice = getEffectivePrice(p);
    const lineTotal = roundMoney(unitPrice * qty);
    subtotal = roundMoney(subtotal + lineTotal);
    cartItems.push({ id, price: unitPrice, qty: Number(qty) });

    rows.push(`<div class="flex justify-between py-1 border-b border-slate-100">
      <span>
        ${escapeHtml(p.name)}
        ${isFlashSaleActive(p) ? '<span class="text-[10px] text-rose-600 font-semibold">⚡Flash</span>' : ''}
        <span class="text-slate-400">x ${qty}</span>
      </span>
      <span class="font-medium">฿${lineTotal.toLocaleString()}</span>
    </div>`);
  }
  itemsEl.innerHTML = rows.join('');

  renderCheckoutProgressBar(subtotal, cartItems);
  renderCheckoutAddons();

  const multiBuyDiscount = calculateMultiBuyDiscount(cartItems, subtotal);
  const afterMultiBuy = roundMoney(Math.max(0, subtotal - multiBuyDiscount));

  const comboPromoDiscount = calculateComboPromoDiscount(cartItems, subtotal);
  const afterComboPromo = roundMoney(Math.max(0, afterMultiBuy - comboPromoDiscount));

  let couponDiscount = 0;
  if (isExp) {
    state.appliedCoupon = null;
  } else if (state.appliedCoupon) {
    const minSpend = Number(state.appliedCoupon.minSpend || 0);
    if (subtotal < minSpend) state.appliedCoupon = null;
    else couponDiscount = calculateCouponDiscount(state.appliedCoupon, afterComboPromo);
  }
  const finalTotal = roundMoney(Math.max(0, afterComboPromo - couponDiscount));

  document.getElementById('checkout-stamp-box')?.classList.add('hidden');
  state.useStampDiscount = false;

  const hasAnyDiscount = multiBuyDiscount > 0 || comboPromoDiscount > 0 || couponDiscount > 0;
  document.getElementById('checkout-subtotal-row').classList.toggle('hidden', !hasAnyDiscount);
  if (hasAnyDiscount) document.getElementById('checkout-subtotal').textContent = `฿${subtotal.toLocaleString()}`;

  document.getElementById('checkout-itembulk-row')?.classList.add('hidden');

  const cbRow = document.getElementById('checkout-combopromo-row');
  if (cbRow) {
    cbRow.classList.toggle('hidden', comboPromoDiscount <= 0);
    if (comboPromoDiscount > 0) {
      const targetProd = state.products.find(x => x.id === state.settings.comboPromoProductId);
      const tName = targetProd ? targetProd.name : 'สินค้าที่ร่วมรายการ';
      document.getElementById('checkout-combopromo-label').textContent = `🎁 โปรพ่วง (${tName} · เกิน ฿${state.settings.comboPromoMinSpend})`;
      document.getElementById('checkout-combopromo-discount').textContent = `-฿${comboPromoDiscount.toLocaleString()}`;
    }
  }

  const mbRow = document.getElementById('checkout-multibuy-row');
  if (mbRow) {
    mbRow.classList.toggle('hidden', multiBuyDiscount <= 0);
    if (multiBuyDiscount > 0) {
      document.getElementById('checkout-multibuy-label').textContent = `🛍️ ส่วนลดซื้อเหมา (ครบ ${state.settings.multiBuyMinQty} ชิ้น)`;
      document.getElementById('checkout-multibuy-discount').textContent = `-฿${multiBuyDiscount.toLocaleString()}`;
    }
  }

  const discRow = document.getElementById('checkout-discount-row');
  if (couponDiscount > 0 && state.appliedCoupon) {
    discRow.classList.remove('hidden');
    const desc = state.appliedCoupon.type === 'percent' ? `${state.appliedCoupon.value}%` : `฿${state.appliedCoupon.value}`;
    document.getElementById('checkout-discount-label').textContent = `ส่วนลดโค้ด (${state.appliedCoupon.code} · ${desc})`;
    document.getElementById('checkout-discount').textContent = `-฿${couponDiscount.toLocaleString()}`;
  } else {
    discRow.classList.add('hidden');
  }

  document.getElementById('checkout-stamp-discount-row')?.classList.add('hidden');
  document.getElementById('checkout-total').textContent = `฿${finalTotal.toLocaleString()}`;

  const stampEnabled = !isExp && state.settings.stampEnabled !== false;
  const earnNote = document.getElementById('checkout-earn-stamps-note');
  if (earnNote) {
    const earn = calculateEarnedStamps(finalTotal);
    if (stampEnabled && earn > 0) {
      earnNote.textContent = `★ บิลนี้จะได้รับแต้มสะสมเพิ่ม +${earn} ดวง (เข้าบัญชีเมื่อแอดมินยืนยันสลิป)`;
      earnNote.classList.remove('hidden');
    } else {
      earnNote.classList.add('hidden');
    }
  }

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

// ---------- คำสั่งหน้าร้าน & การสั่งซื้อ ----------
export const storeActions = {
  refreshCheckoutModal() {
    if (!document.getElementById('checkout-modal')?.classList.contains('hidden')) {
      refreshCheckoutSummary();
    }
  },

  enterExpressMode() {
    if (state.user) return;
    state.expressMode = true;
    applyExpressModeUI();
  },

  enterExpressModeFromAuth() {
    const shouldOpenCheckout = !!state.pendingCheckout;
    state.pendingCheckout = false;
    document.getElementById('member-auth-modal')?.classList.add('hidden');
    this.enterExpressMode();
    if (shouldOpenCheckout && Object.keys(state.cart).length > 0) {
      this.openCheckout();
    }
  },

  exitExpressMode() {
    state.expressMode = false;
    applyExpressModeUI();
  },

  shiftCalMonth(calKey, delta) {
    state.calOffset[calKey] = (state.calOffset[calKey] || 0) + delta;
    if (calKey === 'bagRedeem') this.renderBagRedeemCalendar?.();
    else renderAllCalendars();
  },

  selectCheckoutDate(dateKey) {
    state.selectedDeliveryDate = dateKey;
    renderAllCalendars();
  },

  toggleStampRedeem() {
    state.useStampDiscount = false;
    refreshCheckoutSummary();
  },

  selectMacroCategory(idx) {
    const macros = ['ทั้งหมด', ...(state.settings.macroCategories || ['อาหารและขนม', 'ของใช้ส่วนตัว', 'เครื่องเขียน', 'อาหารสัตว์', 'อื่นๆ'])];
    state.selectedMacroCategory = macros[idx] || 'ทั้งหมด';
    renderMacroCategories();
    this.renderProducts();
  },

  selectCategoryByIndex(idx) {
    state.selectedCategory = state.displayCategories[idx] || 'ทั้งหมด';
    renderCategories();
    this.renderProducts();
  },

  toggleSearchFilterPanel() {
    document.getElementById('search-filter-panel')?.classList.toggle('hidden');
  },

  applySearchFilters() {
    state.searchFilters = {
      sort: document.getElementById('filter-sort')?.value || 'default',
      minPrice: document.getElementById('filter-min-price')?.value || '',
      maxPrice: document.getElementById('filter-max-price')?.value || '',
      promoOnly: !!document.getElementById('filter-promo-only')?.checked
    };
    this.renderProducts();
  },

  resetSearchFilters() {
    state.searchFilters = { sort: 'default', minPrice: '', maxPrice: '', promoOnly: false };
    const sEl = document.getElementById('filter-sort');
    const minEl = document.getElementById('filter-min-price');
    const maxEl = document.getElementById('filter-max-price');
    const pEl = document.getElementById('filter-promo-only');
    if (sEl) sEl.value = 'default';
    if (minEl) minEl.value = '';
    if (maxEl) maxEl.value = '';
    if (pEl) pEl.checked = false;
    this.renderProducts();
  },

  async toggleRestockVote(prodId) {
    if (state.expressMode) return;
    if (!state.user) {
      alert('กรุณาเข้าสู่ระบบสมาชิกก่อนกดแจ้งเตือนของเข้าครับ');
      this.openMemberAuth();
      return;
    }
    const pRef = doc(db, 'products', prodId);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(pRef);
        if (!snap.exists()) return;
        const voters = Array.isArray(snap.data().restockVoters) ? [...snap.data().restockVoters] : [];
        const idx = voters.indexOf(state.user.uid);
        if (idx >= 0) voters.splice(idx, 1);
        else voters.push(state.user.uid);
        tx.update(pRef, { restockVoters: voters, restockCount: voters.length });
      });
    } catch (err) {
      alert('บันทึกไม่สำเร็จ: ' + err.message);
    }
  },

  renderProducts() {
    renderFlashSaleBanner();

    const kw = (document.getElementById('search-input')?.value || '').trim().toLowerCase();
    const isExp = !!state.expressMode;
    const wishlist = isExp ? [] : getUserWishlist();
    const f = state.searchFilters || { sort: 'default', minPrice: '', maxPrice: '', promoOnly: false };
    const minP = f.minPrice !== '' ? Number(f.minPrice) : null;
    const maxP = f.maxPrice !== '' ? Number(f.maxPrice) : null;

    const filtered = state.products.filter(p => {
      if (state.selectedMacroCategory !== 'ทั้งหมด') {
        const pMacro = p.macroCategory || 'อาหารและขนม';
        if (pMacro !== state.selectedMacroCategory) return false;
      }

      let matchCat = true;
      if (!isExp && state.selectedCategory === '❤️ ของโปรด') matchCat = wishlist.includes(p.id);
      else if (state.selectedCategory === '🪙 ≤ 5฿') matchCat = getEffectivePrice(p) <= 5;
      else if (state.selectedCategory !== 'ทั้งหมด') matchCat = p.category === state.selectedCategory;
      if (!matchCat) return false;

      if (kw) {
        const matchKw =
          (p.name || '').toLowerCase().includes(kw) ||
          (p.description || '').toLowerCase().includes(kw) ||
          (p.badge || '').toLowerCase().includes(kw);
        if (!matchKw) return false;
      }

      const effPrice = getEffectivePrice(p);
      if (minP !== null && !Number.isNaN(minP) && effPrice < minP) return false;
      if (maxP !== null && !Number.isNaN(maxP) && effPrice > maxP) return false;
      if (f.promoOnly && !hasPromo(p)) return false;

      return true;
    });

    const container = document.getElementById('products-grid');
    if (!container) return;

    if (!filtered.length) {
      container.innerHTML = state.selectedCategory === '❤️ ของโปรด'
        ? '<div class="text-center py-12 text-slate-400 text-sm">ยังไม่มีของโปรดครับ กดปุ่ม 🤍 ที่มุมขวาบนของสินค้าเพื่อเซฟเก็บไว้ได้เลย!</div>'
        : '<div class="text-center py-12 text-slate-400 text-sm">ไม่พบสินค้าที่ตรงกับเงื่อนไขการค้นหา</div>';
      return;
    }

    const avail = getShopAvailability();
    const gridCls = 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2 sm:gap-2.5';
    const cardOpts = { avail, isExp, wishlist };

    const hasActiveFilter = f.sort !== 'default' || f.minPrice !== '' || f.maxPrice !== '' || f.promoOnly;
    const showShelves = state.selectedCategory === 'ทั้งหมด' && state.selectedMacroCategory === 'ทั้งหมด' && !kw && !hasActiveFilter;

    if (!showShelves) {
      const sortedCat = sortProductsForStore(filtered, f.sort === 'default');
      container.innerHTML = `<div class="${gridCls}">${sortedCat.map(p => buildProductCardHTML(p, cardOpts)).join('')}</div>`;
      return;
    }

    const sorted = sortProductsForStore(filtered, false);
    const activeShelves = SPECIAL_SHELVES
      .map(s => ({
        ...s,
        items: sorted.filter(p => (p.badge || '').includes(s.key))
      }))
      .filter(s => s.items.length > 0);

    if (!activeShelves.length) {
      container.innerHTML = `<div class="${gridCls}">${sorted.map(p => buildProductCardHTML(p, cardOpts)).join('')}</div>`;
      return;
    }

    const shelfIds = new Set();
    activeShelves.forEach(s => s.items.forEach(p => shelfIds.add(p.id)));
    const normalProducts = sorted.filter(p => !shelfIds.has(p.id));

    const buildShelfHTML = (shelf) => `
      <section class="shelf-box rounded-2xl border p-2.5 sm:p-3 ${shelf.bg} space-y-2">
        <div class="flex items-center justify-between px-0.5">
          <h3 class="font-bold text-xs sm:text-sm ${shelf.accent}">${shelf.title}</h3>
          <span class="text-[10px] text-slate-500">เลื่อนดู → (${shelf.items.length})</span>
        </div>
        <div class="flex gap-2 overflow-x-auto no-scrollbar pb-1">
          ${shelf.items.map(p => buildProductCardHTML(p, { ...cardOpts, isShelf: true })).join('')}
        </div>
      </section>`;

    const chunkSize = getGridColumns() * 2;
    const sections = [];
    let cursor = 0;

    for (let i = 0; i < activeShelves.length; i++) {
      sections.push(buildShelfHTML(activeShelves[i]));
      if (cursor < normalProducts.length) {
        const chunk = normalProducts.slice(cursor, cursor + chunkSize);
        cursor += chunk.length;
        sections.push(`<div class="${gridCls}">${chunk.map(p => buildProductCardHTML(p, cardOpts)).join('')}</div>`);
      }
    }

    if (cursor < normalProducts.length) {
      const rest = normalProducts.slice(cursor);
      sections.push(`<div class="${gridCls}">${rest.map(p => buildProductCardHTML(p, cardOpts)).join('')}</div>`);
    }

    container.innerHTML = sections.join('');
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
    if (!state.expressMode && state.activeProductModalId === id) renderProductDetailModal();
  },

  openRequestModal() {
    if (state.expressMode) return;
    renderRequestsModal();
    document.getElementById('request-modal').classList.remove('hidden');
  },

  closeRequestModal() {
    document.getElementById('request-modal').classList.add('hidden');
  },

  async handleRequestImageSelect(e) {
    const input = e.target;
    const file = input.files[0];
    if (!file) return;
    input.value = '';
    try {
      const cropped = await openImageCropper({
        file,
        shape: 'square',
        outputSize: 480,
        quality: 0.82,
        title: '✂️ จัดกรอบรูปสินค้าที่รีเควสต์',
        subtitle: 'ลากจัดตำแหน่งและซูมให้เห็นสินค้าได้ชัดเจน'
      });
      if (!cropped) return;
      state.requestImageDraft = cropped;
      document.getElementById('req-img-preview').innerHTML = `<img src="${cropped}" class="w-full h-full object-contain bg-white" alt="">`;
      document.getElementById('req-remove-img-btn').classList.remove('hidden');
    } catch {
      alert('อ่านไฟล์รูปไม่สำเร็จ กรุณาลองเลือกรูปใหม่ครับ');
    }
  },

  removeRequestImage() {
    state.requestImageDraft = '';
    const input = document.getElementById('req-img-input');
    if (input) input.value = '';
    const preview = document.getElementById('req-img-preview');
    if (preview) preview.innerHTML = '📷';
    document.getElementById('req-remove-img-btn')?.classList.add('hidden');
  },

  viewRequestImage(reqId) {
    const r = state.requests.find(x => x.id === reqId);
    if (!r?.photoData) return;
    document.getElementById('slip-modal-img').src = r.photoData;
    document.getElementById('slip-modal').classList.remove('hidden');
  },

  async deleteOwnRequest(reqId) {
    const r = state.requests.find(x => x.id === reqId);
    if (!r || !state.user) return;
    if (!canDeleteOwnRequest(r, state.user.uid)) {
      return alert('ไม่สามารถลบโพสต์นี้ได้แล้ว (เกิน 7 วัน หรือมีคนกดโหวตเกิน 5 คนแล้วครับ)');
    }
    if (!confirm(`ยืนยันลบรีเควสต์ "${r.name}"? (ยังสามารถดูประวัติย้อนหลังได้ในเมนูตั้งค่า)`)) return;
    try {
      await updateDoc(doc(db, 'requests', reqId), {
        isDeleted: true,
        deletedAt: serverTimestamp()
      });
    } catch (err) {
      alert('ลบไม่สำเร็จ: ' + err.message);
    }
  },

  async submitRequest(e) {
    e.preventDefault();
    if (state.expressMode) return;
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
        photoData: state.requestImageDraft || '',
        userId: state.user.uid,
        authorName: state.userProfile?.nickname || (state.isAdmin ? 'เจ้าของร้าน' : 'นักเรียน'),
        authorRoom: state.userProfile?.classRoom || '',
        voters: [state.user.uid],
        voteCount: 1,
        status: 'open',
        isDeleted: false,
        createdAt: serverTimestamp()
      });
      nameInput.value = '';
      noteInput.value = '';
      this.removeRequestImage();
    } catch (err) {
      alert('ส่งรีเควสต์ไม่สำเร็จ: ' + err.message);
    }
  },

  async toggleRequestVote(reqId) {
    if (state.expressMode) return;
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

  openCheckout() {
    const avail = getShopAvailability();
    if (!avail.canOrder) return alert(`ไม่สามารถสั่งซื้อได้ตอนนี้ (${avail.badgeText})`);

    const isExp = !!state.expressMode;
    if (!isExp) {
      if (!state.user) { state.pendingCheckout = true; this.openMemberAuth(); return; }
      if (!state.userProfile) { state.pendingCheckout = true; this.openProfileModal(true, true); return; }
    }

    const hasItems = Object.entries(state.cart).some(([id, qty]) => qty > 0 && state.products.find(x => x.id === id));
    if (!hasItems) return;

    state.appliedCoupon = null;
    state.useStampDiscount = false;
    state.slipBase64 = '';
    document.getElementById('checkout-form').reset();
    document.getElementById('slip-preview').classList.add('hidden');

    document.getElementById('coupon-input').value = '';
    document.getElementById('coupon-input').disabled = false;
    document.getElementById('coupon-apply-btn').classList.remove('hidden');
    document.getElementById('coupon-clear-btn').classList.add('hidden');
    document.getElementById('coupon-status').classList.add('hidden');

    const pickupLoc = state.settings.pickupLocation || 'ห้อง ม.5/1';
    document.getElementById('checkout-modal-title').textContent = isExp ? '⚡ สั่งด่วน & ชำระเงิน' : '🛒 สรุปรายการ & ชำระเงิน';
    document.getElementById('checkout-member-box').classList.toggle('hidden', isExp);
    document.getElementById('checkout-express-box').classList.toggle('hidden', !isExp);
    document.getElementById('checkout-calendar-section').classList.toggle('hidden', isExp);
    document.getElementById('checkout-coupon-section').classList.toggle('hidden', isExp);
    document.getElementById('checkout-note-wrap').classList.toggle('hidden', isExp);

    if (isExp) {
      document.getElementById('express-cust-name').value = '';
      document.getElementById('checkout-express-pickup-text').textContent = pickupLoc;
    } else {
      const u = state.userProfile;
      document.getElementById('checkout-member-info').textContent =
      `${u.nickname} (${u.firstName}) · ${u.classRoom} · โทร ${u.phone || '-'} · ${u.contact}`;
      document.getElementById('checkout-pickup-text').textContent = pickupLoc;
    }

    refreshCheckoutSummary();
    document.getElementById('checkout-modal').classList.remove('hidden');

    state.calOffset.checkout = 0;
    state.selectedDeliveryDate = getFirstAvailableDeliveryDate(state.currentDateKey, state.settings.closedDeliveryDates);
    renderAllCalendars();
  },

  async applyCoupon() {
    if (state.expressMode) return;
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
      if (p && qty > 0) subtotal = roundMoney(subtotal + getEffectivePrice(p) * qty);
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
    if (state.expressMode) return;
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

    const isExp = !!state.expressMode;
    let expressName = '';
    let chosenDeliveryDate = '';

    if (isExp) {
      const nameEl = document.getElementById('express-cust-name');
      expressName = (nameEl?.value || '').trim();
      if (!expressName) {
        alert('กรุณากรอกชื่อผู้สั่งก่อนยืนยันครับ');
        nameEl?.focus();
        return;
      }
      chosenDeliveryDate = getFirstAvailableDeliveryDate(state.currentDateKey, state.settings.closedDeliveryDates);
      if (!chosenDeliveryDate) {
        return alert('ขออภัยครับ ไม่มีวันเปิดจัดส่งที่ว่างภายใน 7 วันนี้');
      }
    } else {
      if (!state.user || !state.userProfile) return alert('กรุณาเข้าสู่ระบบสมาชิกก่อนสั่งซื้อครับ');
      chosenDeliveryDate = state.selectedDeliveryDate;
      if (!chosenDeliveryDate || !isSelectableDeliveryDate(chosenDeliveryDate, state.currentDateKey, state.settings.closedDeliveryDates)) {
        return alert('กรุณาเลือกวันจัดส่งที่เปิดให้บริการภายใน 7 วันก่อนครับ');
      }
    }

    const slipRequired = document.getElementById('slip-input').required;
    if (slipRequired && !state.slipBase64) return alert('กรุณาแนบรูปสลิปโอนเงินก่อนครับ');

    const btn = document.getElementById('submit-order-btn');
    btn.disabled = true;
    btn.textContent = 'กำลังตรวจสอบสต็อก & ความจุ...';

    try {
      const cartEntries = Object.entries(state.cart).filter(([, qty]) => qty > 0);
      const orderTotalQty = cartEntries.reduce((sum, [, qty]) => sum + Number(qty), 0);
      const orderCode = (isExp ? 'EXP-' : 'ORD-') + Math.random().toString(36).substring(2, 6).toUpperCase();
      const todayKey = getBangkokNow().dateKey;
      const u = isExp ? null : state.userProfile;
      const noteVal = isExp ? '' : document.getElementById('cust-note').value.trim();
      const pickupVal = state.settings.pickupLocation || 'ห้อง ม.5/1';
      const couponId = isExp ? null : (state.appliedCoupon?.id || null);

      let finalSubtotal = 0;
      let finalMultiBuyDiscount = 0;
      let finalComboPromoDiscount = 0;
      let finalDiscount = 0;
      let finalTotal = 0;
      let giftedToBagName = '';
      let savedOrderItems = [];

      await runTransaction(db, async (tx) => {
        const statRef = doc(db, 'dailyStats', todayKey);
        const statSnap = await tx.get(statRef);
        const curOrders = statSnap.exists() ? Number(statSnap.data().orderCount || 0) : 0;
        const curItems = statSnap.exists() ? Number(statSnap.data().itemCount || 0) : 0;
        const curCapacity = statSnap.exists() ? Number(statSnap.data().capacityCount || 0) : 0;

        const orderCap = Number(state.settings.dailyOrderCap || 0);
        const capLimit = Number(state.settings.dailyCapacityCap || 0);
        if (orderCap > 0 && curOrders + 1 > orderCap) {
          throw new Error(`โควตาออเดอร์วันนี้เต็มครบ ${orderCap} บิลแล้วครับ`);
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

        let userRef = null;
        let curUserBag = [];
        if (!isExp && state.user) {
          userRef = doc(db, 'users', state.user.uid);
          const uSnap = await tx.get(userRef);
          if (uSnap.exists()) {
            curUserBag = Array.isArray(uSnap.data().bag) ? [...uSnap.data().bag] : [];
          }
        }

        const snaps = [];
        let orderTotalCapacity = 0;
        for (const [prodId, qty] of cartEntries) {
          const pRef = doc(db, 'products', prodId);
          const pSnap = await tx.get(pRef);
          if (!pSnap.exists()) throw new Error('ไม่พบสินค้าบางรายการแล้ว');
          const pData = pSnap.data();
          if (pData.stock < qty) throw new Error(`"${pData.name}" เหลือแค่ ${pData.stock} ชิ้นแล้วครับ`);
          orderTotalCapacity += getProductCapacity(pData) * qty;
          snaps.push({ ref: pRef, data: pData, qty, id: prodId });
        }

        if (capLimit > 0 && curCapacity + orderTotalCapacity > capLimit) {
          throw new Error(`ความจุกระเป๋าวันนี้เหลือแค่ ${Math.max(0, capLimit - curCapacity)} หน่วย (ออเดอร์นี้ใช้ ${orderTotalCapacity} หน่วย) ครับ`);
        }

        const orderItems = [];
        const cartItemsForMulti = [];
        for (const s of snaps) {
          const unitPrice = getEffectivePrice(s.data);
          finalSubtotal = roundMoney(finalSubtotal + unitPrice * s.qty);
          orderItems.push({ productId: s.id, name: s.data.name, price: unitPrice, qty: s.qty });
          cartItemsForMulti.push({ id: s.id, price: unitPrice, qty: s.qty });
        }

        finalMultiBuyDiscount = calculateMultiBuyDiscount(cartItemsForMulti, finalSubtotal);
        const afterMultiBuy = roundMoney(Math.max(0, finalSubtotal - finalMultiBuyDiscount));

        finalComboPromoDiscount = calculateComboPromoDiscount(cartItemsForMulti, finalSubtotal);
        const afterComboPromo = roundMoney(Math.max(0, afterMultiBuy - finalComboPromoDiscount));

        if (couponData) {
          if (finalSubtotal < Number(couponData.minSpend || 0)) {
            throw new Error(`ยอดสั่งซื้อไม่ถึงขั้นต่ำ ฿${couponData.minSpend} ของโค้ดส่วนลดครับ`);
          }
          finalDiscount = calculateCouponDiscount(couponData, afterComboPromo);
        }

        finalTotal = roundMoney(Math.max(0, afterComboPromo - finalDiscount));
        if (finalTotal > 0 && !state.slipBase64) throw new Error('กรุณาแนบรูปสลิปโอนเงินก่อนครับ');
        savedOrderItems = orderItems;

        let bagChanged = false;
        if (couponId && curUserBag.length) {
          const beforeLen = curUserBag.length;
          curUserBag = curUserBag.filter(it => !(it.type === 'coupon' && it.code === couponId && (it.singleUse || Number(couponData?.maxUses || 0) === 1)));
          if (curUserBag.length !== beforeLen) bagChanged = true;
        }

        if (!isExp && userRef && state.settings.freeGiftEnabled && finalSubtotal >= Number(state.settings.freeGiftMinSpend || 0)) {
          const giftProd = state.settings.freeGiftProductId
            ? state.products.find(p => p.id === state.settings.freeGiftProductId)
            : null;
          if (giftProd) {
            giftedToBagName = giftProd.name;
            curUserBag.push({
              id: 'gift_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
              type: 'gift',
              productId: giftProd.id,
              name: giftProd.name,
              icon: giftProd.icon || '🎁',
              note: `ของแถมจากออเดอร์ ${orderCode}`,
              createdAtMs: Date.now()
            });
            bagChanged = true;
          }
        }

        for (const s of snaps) tx.update(s.ref, { stock: s.data.stock - s.qty });
        if (statSnap.exists()) {
          tx.update(statRef, {
            orderCount: curOrders + 1,
            itemCount: curItems + orderTotalQty,
            capacityCount: curCapacity + orderTotalCapacity
          });
        } else {
          tx.set(statRef, { orderCount: 1, itemCount: orderTotalQty, capacityCount: orderTotalCapacity });
        }
        if (couponRef && couponData) tx.update(couponRef, { usedCount: Number(couponData.usedCount || 0) + 1 });
        if (userRef && bagChanged) tx.update(userRef, { bag: curUserBag });

        const orderRef = doc(collection(db, 'orders'));
        tx.set(orderRef, {
          orderCode,
          isExpress: isExp,
          dateKey: todayKey,
          deliveryDate: chosenDeliveryDate,
          needsReschedule: false,
          userId: isExp ? '' : state.user.uid,
          customerName: isExp ? expressName : u.nickname,
          firstName: isExp ? '' : u.firstName,
          studentId: isExp ? '' : u.studentId,
          phone: isExp ? '' : (u.phone || ''),
          room: isExp ? 'โหมดสั่งด่วน' : u.classRoom,
          contact: isExp ? '-' : u.contact,
          pickup: pickupVal,
          note: noteVal,
          items: orderItems,
          capacityUsed: orderTotalCapacity,
          subtotal: finalSubtotal,
          comboPromoDiscount: finalComboPromoDiscount,
          multiBuyDiscount: finalMultiBuyDiscount,
          discount: finalDiscount,
          couponCode: couponId || '',
          stampDiscount: 0,
          stampsUsed: 0,
          stampsAwarded: 0,
          total: finalTotal,
          slipData: finalTotal > 0 ? state.slipBase64 : '',
          packed: false,
          isTrashed: false,
          stockRestored: false,
          refundStatus: 'none',
          status: finalTotal === 0 ? 'confirmed' : 'pending',
          createdAt: serverTimestamp()
        });
      });

      if (state.discordWebhookUrl) {
        const extraNote = [
          isExp ? '⚡ โหมดสั่งด่วน (ไม่สมัครสมาชิก)' : '',
          noteVal,
          giftedToBagName ? `🎒 ได้รับของแถมเข้ากระเป๋า: ${giftedToBagName}` : '',
          finalComboPromoDiscount > 0 ? `โปรพ่วงสินค้า (-฿${finalComboPromoDiscount})` : '',
          finalMultiBuyDiscount > 0 ? `ซื้อเหมา (-฿${finalMultiBuyDiscount})` : '',
          finalDiscount > 0 ? `ใช้โค้ด ${couponId} (-฿${finalDiscount})` : ''
        ].filter(Boolean).join(' · ');
        sendDiscordNotification(state.discordWebhookUrl, {
          shopName: state.settings.shopName,
          orderCode,
          customerName: isExp ? `⚡ ${expressName}` : u.nickname,
          firstName: isExp ? '' : u.firstName,
          studentId: isExp ? '-' : u.studentId,
          room: isExp ? 'โหมดสั่งด่วน' : u.classRoom,
          contact: isExp ? '-' : u.contact,
          pickup: `${pickupVal} (นัดรับ ${formatThaiDate(chosenDeliveryDate)})`,
          note: extraNote,
          items: savedOrderItems,
          total: finalTotal
        }).catch(() => {});
      }

      state.cart = {};
      state.slipBase64 = '';
      state.appliedCoupon = null;
      state.useStampDiscount = false;
      document.getElementById('checkout-form').reset();
      document.getElementById('slip-preview').classList.add('hidden');
      const expNameInput = document.getElementById('express-cust-name');
      if (expNameInput) expNameInput.value = '';
      this.closeCheckout();
      this.renderProducts();
      updateCartBar();

      const totalSaved = roundMoney(finalComboPromoDiscount + finalMultiBuyDiscount + finalDiscount);
      document.getElementById('success-express-warning')?.classList.toggle('hidden', !isExp);
      document.getElementById('success-pickup-note').textContent = isExp
        ? `มารับของวัน ${formatThaiDate(chosenDeliveryDate)} ที่ ${pickupVal} ได้เลยครับ`
        : `${giftedToBagName ? `🎁 ได้รับ "${giftedToBagName}" เข้ากระเป๋า (🎒) แล้ว! · ` : ''}มารับของตามวันที่เลือกที่ ${pickupVal} ได้เลยครับ`;
      document.getElementById('success-order-code').textContent = orderCode;
      document.getElementById('success-order-summary').textContent =
        `${isExp ? '⚡ สั่งด่วน · ' : ''}นัดรับ ${formatThaiDate(chosenDeliveryDate)} · ยอดสุทธิ ฿${finalTotal.toLocaleString()}${totalSaved > 0 ? ` (ประหยัด ฿${totalSaved})` : ''} · ${finalTotal === 0 ? 'ยืนยันอัตโนมัติ' : 'รอตรวจสลิป'}`;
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
  }
};