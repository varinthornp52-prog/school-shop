import {
  collection, doc, addDoc, setDoc, updateDoc, deleteDoc, getDoc, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./config.js";
import { escapeHtml, generatePromptPayPayload, compressImage, sendDiscordNotification } from "./utils.js";
import { isSelectableDeliveryDate, getFirstAvailableDeliveryDate, formatThaiDate, buildCalendarHTML } from "./calendar.js";
import { state, roundMoney, calculateCouponDiscount, getBadgeStyle, renderProductMedia, renderProductThumb, getShopAvailability } from "./state.js";
import { openImageCropper } from "./cropper.js";

state.preorderProducts = state.preorderProducts || [];
state.preorderCart = state.preorderCart || {};
state.preorderSelectedCat = 'ทั้งหมด';
state.preorderImageDraft = undefined;
state.preorderDeliveryDate = '';
state.preorderCoupon = null;
state.preorderSlipBase64 = '';

function getBangkokDateAndTime() {
  const bkk = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Bangkok' }));
  const y = bkk.getFullYear();
  const m = String(bkk.getMonth() + 1).padStart(2, '0');
  const d = String(bkk.getDate()).padStart(2, '0');
  const hh = String(bkk.getHours()).padStart(2, '0');
  const mm = String(bkk.getMinutes()).padStart(2, '0');
  return { dateKey: `${y}-${m}-${d}`, hhmm: `${hh}:${mm}` };
}

export function getPreorderShopCloseInfo(shopName) {
  const map = state.settings.preorderShopCloseTimes || {};
  const closeTime = (map[shopName] || '').trim();
  if (!closeTime) return { isClosed: false, closeTime: '' };
  const openTime = (state.settings.openTime || '06:00').trim();
  const { hhmm } = getBangkokDateAndTime();
  const isClosed = closeTime > openTime
    ? (hhmm >= closeTime || hhmm < openTime)
    : (hhmm >= closeTime && hhmm < openTime);
  return { isClosed, closeTime };
}

export function renderPreorderStore() {
  const catBox = document.getElementById('preorder-category-tabs');
  const grid = document.getElementById('preorder-products-grid');
  if (!grid) return;

  const shops = [...new Set([
    ...(state.settings.preorderCategories || []),
    ...state.preorderProducts.map(p => p.category).filter(Boolean)
  ])];
  const allCats = ['ทั้งหมด', ...shops];
  if (!allCats.includes(state.preorderSelectedCat)) state.preorderSelectedCat = 'ทั้งหมด';

  if (catBox) {
    catBox.innerHTML = allCats.map(c => `
      <button type="button" onclick="app.selectPreorderCategory('${escapeHtml(c)}')"
        class="px-3.5 py-1.5 rounded-full text-xs font-semibold shrink-0 transition ${state.preorderSelectedCat === c ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600'}">
        ${escapeHtml(c)}
      </button>`).join('');
  }

  const list = state.preorderProducts.filter(p =>
    state.preorderSelectedCat === 'ทั้งหมด' || p.category === state.preorderSelectedCat
  );

  if (!list.length) {
    grid.innerHTML = '<div class="text-center py-12 text-slate-400 text-sm">ยังไม่มีสินค้ารับหิ้วในหมวดนี้ครับ</div>';
    updatePreorderCartBar();
    return;
  }

  const avail = getShopAvailability();
  const grouped = {};
  list.forEach(p => {
    const shopName = p.category || 'ร้านทั่วไป';
    if (!grouped[shopName]) grouped[shopName] = [];
    grouped[shopName].push(p);
  });

  grid.innerHTML = Object.entries(grouped).map(([shopName, items]) => {
    const shopClose = getPreorderShopCloseInfo(shopName);
    const shopClosedNow = !avail.canOrder || shopClose.isClosed;
    const statusBadge = shopClose.closeTime
      ? (shopClose.isClosed
          ? `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">ปิดรับรอบนี้แล้ว (ปิด ${escapeHtml(shopClose.closeTime)} น.)</span>`
          : `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">เปิดรับถึง ${escapeHtml(shopClose.closeTime)} น.</span>`)
      : '';

    return `
      <section class="space-y-2">
        <div class="flex items-center justify-between flex-wrap gap-1 px-1">
          <div class="flex items-center gap-2 flex-wrap">
            <h3 class="font-bold text-sm text-slate-900">🏪 ${escapeHtml(shopName)}</h3>
            ${statusBadge}
          </div>
          <span class="text-[11px] text-slate-400">${items.length} รายการ</span>
        </div>
        <div class="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2 sm:gap-2.5">
          ${items.map(p => {
            const inCart = state.preorderCart[p.id] || 0;
            const out = Number(p.stock || 0) <= 0;
            const stockBadge = out
              ? '<span class="text-[10px] text-rose-500 font-semibold shrink-0">หมด</span>'
              : (Number(p.stock) <= 3
                  ? `<span class="text-[10px] px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700 font-bold shrink-0">🔥 เหลือ ${p.stock}!</span>`
                  : `<span class="text-[10px] text-slate-400 shrink-0">เหลือ ${p.stock}</span>`);

            let btnHtml = '';
            if (out) {
              btnHtml = `<button disabled class="w-full py-1.5 rounded-xl bg-slate-100 text-slate-400 text-[11px] font-medium">หมด</button>`;
            } else if (shopClosedNow) {
              btnHtml = `<button disabled class="w-full py-1.5 rounded-xl bg-slate-100 text-slate-400 text-[10px] font-medium truncate px-1">${shopClose.isClosed ? `ปิด ${shopClose.closeTime} น.` : avail.badgeText}</button>`;
            } else if (inCart === 0) {
              btnHtml = `<button type="button" onclick="app.changePreorderCart('${p.id}', 1)" class="w-full py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white text-[11px] font-semibold transition">+ ใส่ตะกร้า</button>`;
            } else {
              btnHtml = `<div class="flex items-center justify-between bg-indigo-600 text-white rounded-xl p-0.5">
                <button type="button" onclick="app.changePreorderCart('${p.id}', -1)" class="w-6 h-6 rounded-lg bg-white/20 font-bold text-xs">-</button>
                <span class="font-bold text-xs">${inCart}</span>
                <button type="button" onclick="app.changePreorderCart('${p.id}', 1)" class="w-6 h-6 rounded-lg bg-white/20 font-bold text-xs">+</button>
              </div>`;
            }

            return `
              <div class="rounded-2xl border bg-white border-slate-200 p-2 flex flex-col justify-between gap-1.5 ${out || shopClosedNow ? 'opacity-80' : ''}">
                <div>
                  ${renderProductMedia(p, 'aspect-square')}
                  <p class="font-semibold text-[11px] sm:text-xs text-slate-900 mt-1.5 line-clamp-2 leading-snug">${escapeHtml(p.name)}</p>
                  <div class="flex items-center justify-between mt-1 gap-1">
                    <span class="font-bold text-xs sm:text-sm text-indigo-600">฿${roundMoney(p.price)}</span>
                    ${stockBadge}
                  </div>
                </div>
                ${btnHtml}
              </div>`;
          }).join('')}
        </div>
      </section>`;
  }).join('');

  updatePreorderCartBar();
}

export function updatePreorderCartBar() {
  const bar = document.getElementById('preorder-cart-bar');
  if (!bar) return;
  let qty = 0;
  let total = 0;
  for (const [id, q] of Object.entries(state.preorderCart)) {
    const p = state.preorderProducts.find(x => x.id === id);
    if (p && q > 0) {
      qty += q;
      total = roundMoney(total + roundMoney(p.price) * q);
    }
  }
  const show = qty > 0 && state.activeBottomTab === 'preorder';
  bar.classList.toggle('hidden', !show);
  if (show) {
    document.getElementById('preorder-cart-count').textContent = qty;
    document.getElementById('preorder-cart-total').textContent = `฿${total.toLocaleString()}`;
  }
}

export function renderAdminPreorderStock() {
  const catList = document.getElementById('admin-preorder-cat-list');
  const catSel = document.getElementById('pre-prod-category');
  const cats = state.settings.preorderCategories || [];
  const closeTimes = state.settings.preorderShopCloseTimes || {};

  if (catList) {
    catList.innerHTML = cats.map((c, idx) => {
      const ct = closeTimes[c] || '';
      return `
        <div class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-medium text-indigo-900">
          <span>🏪 ${escapeHtml(c)}</span>
          <button type="button" onclick="app.setPreorderShopCloseTime('${escapeHtml(c)}')" title="ตั้งเวลาปิดรับของร้านนี้"
            class="px-2 py-0.5 rounded-lg bg-white border border-indigo-200 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100">
            ⏰ ${ct ? `ปิด ${escapeHtml(ct)} น.` : 'ตั้งเวลาปิด'}
          </button>
          <button type="button" onclick="app.deletePreorderCategory(${idx})" class="text-rose-500 font-bold ml-0.5">✕</button>
        </div>`;
    }).join('') || '<span class="text-xs text-slate-400">ยังไม่มีร้านรับหิ้ว เพิ่มด้านล่างได้เลยครับ</span>';
  }
  if (catSel) {
    const cur = catSel.value;
    catSel.innerHTML = cats.map(c => `<option value="${escapeHtml(c)}">🏪 ${escapeHtml(c)}</option>`).join('') || '<option value="ร้านทั่วไป">🏪 ร้านทั่วไป</option>';
    if (cur && cats.includes(cur)) catSel.value = cur;
  }

  const box = document.getElementById('admin-preorder-stock-list');
  if (!box) return;
  if (!state.preorderProducts.length) {
    box.innerHTML = '<div class="bg-white rounded-2xl border p-6 text-center text-sm text-slate-400">ยังไม่มีสินค้ารับหิ้วครับ</div>';
    return;
  }
  box.innerHTML = state.preorderProducts.map(p => {
    const cost = state.productCosts[p.id];
    const hasCost = cost !== undefined && cost !== '';
    const unitProfit = hasCost ? roundMoney(Number(p.price) - Number(cost)) : null;
    const ct = closeTimes[p.category] || '';
    return `
      <div class="bg-white rounded-2xl border p-3 flex items-center justify-between gap-2.5">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-12 h-12 rounded-xl bg-indigo-50 border flex items-center justify-center overflow-hidden text-xl shrink-0">
            ${renderProductThumb(p)}
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <p class="font-semibold text-sm truncate">${escapeHtml(p.name)}</p>
              ${p.badge ? `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${getBadgeStyle(p.badge)}">${escapeHtml(p.badge)}</span>` : ''}
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              🏪 ${escapeHtml(p.category || 'ร้านทั่วไป')}${ct ? ` (ปิด ${escapeHtml(ct)} น.)` : ''} · ขาย ฿${p.price}
              ${hasCost ? `· <span class="text-emerald-700">ทุน ฿${cost} (กำไร ฿${unitProfit})</span>` : '· <span class="text-amber-600">ยังไม่ลงทุน</span>'}
              · คงเหลือ <strong>${p.stock}</strong>
            </p>
          </div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button onclick="app.adjustPreorderStock('${p.id}', 5)" class="px-2 h-8 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-bold">+5</button>
          <button onclick="app.editPreorderProduct('${p.id}')" class="px-2.5 h-8 rounded-lg bg-blue-50 text-blue-700 text-xs">แก้</button>
          <button onclick="app.deletePreorderProduct('${p.id}')" class="px-2.5 h-8 rounded-lg bg-rose-50 text-rose-600 text-xs">ลบ</button>
        </div>
      </div>`;
  }).join('');
}

function refreshPreorderCheckoutSummary() {
  const itemsEl = document.getElementById('pre-checkout-items');
  if (!itemsEl) return;
  let subtotal = 0;
  const rows = [];

  for (const [id, qty] of Object.entries(state.preorderCart)) {
    const p = state.preorderProducts.find(x => x.id === id);
    if (!p || qty <= 0) continue;
    const lineTotal = roundMoney(roundMoney(p.price) * qty);
    subtotal = roundMoney(subtotal + lineTotal);
    rows.push(`<div class="flex justify-between py-1 border-b border-slate-100">
      <span>${escapeHtml(p.name)} <span class="text-[11px] text-indigo-600">(${escapeHtml(p.category || '')})</span> <span class="text-slate-400">x ${qty}</span></span>
      <span class="font-medium">฿${lineTotal.toLocaleString()}</span>
    </div>`);
  }
  itemsEl.innerHTML = rows.join('');

  let couponDiscount = 0;
  if (state.preorderCoupon) {
    const minSpend = Number(state.preorderCoupon.minSpend || 0);
    if (subtotal < minSpend) state.preorderCoupon = null;
    else couponDiscount = calculateCouponDiscount(state.preorderCoupon, subtotal);
  }
  const finalTotal = roundMoney(Math.max(0, subtotal - couponDiscount));

  document.getElementById('pre-checkout-subtotal-row')?.classList.toggle('hidden', couponDiscount <= 0);
  if (couponDiscount > 0) {
    document.getElementById('pre-checkout-subtotal').textContent = `฿${subtotal.toLocaleString()}`;
    document.getElementById('pre-checkout-discount-row')?.classList.remove('hidden');
    document.getElementById('pre-checkout-discount').textContent = `-฿${couponDiscount.toLocaleString()}`;
  } else {
    document.getElementById('pre-checkout-discount-row')?.classList.add('hidden');
  }
  document.getElementById('pre-checkout-total').textContent = `฿${finalTotal.toLocaleString()}`;

  const ppBox = document.getElementById('pre-promptpay-box');
  const slipBox = document.getElementById('pre-slip-box');
  const slipInput = document.getElementById('pre-slip-input');

  if (finalTotal > 0) {
    ppBox?.classList.remove('hidden');
    slipBox?.classList.remove('hidden');
    if (slipInput) slipInput.required = true;
    const qrContainer = document.getElementById('pre-promptpay-qr');
    if (qrContainer) {
      qrContainer.innerHTML = '';
      const payload = generatePromptPayPayload(state.settings.promptpayId, finalTotal);
      if (payload) {
        new QRCode(qrContainer, { text: payload, width: 190, height: 190, correctLevel: QRCode.CorrectLevel.M });
        document.getElementById('pre-promptpay-info').innerHTML =
          `<strong>${escapeHtml(state.settings.promptpayName)}</strong><br>พร้อมเพย์: ${escapeHtml(state.settings.promptpayId)} · ยอดสุทธิ ฿${finalTotal.toLocaleString()}`;
      }
    }
  } else {
    ppBox?.classList.add('hidden');
    slipBox?.classList.add('hidden');
    if (slipInput) slipInput.required = false;
  }
}

export const preorderActions = {
  selectPreorderCategory(cat) {
    state.preorderSelectedCat = cat;
    renderPreorderStore();
  },

  changePreorderCart(id, delta) {
    const p = state.preorderProducts.find(x => x.id === id);
    if (!p) return;
    const shopClose = getPreorderShopCloseInfo(p.category || '');
    if (delta > 0 && shopClose.isClosed) {
      return alert(`ร้าน "${p.category}" ปิดรับออเดอร์รอบวันนี้แล้ว (ปิดเวลา ${shopClose.closeTime} น.) ครับ`);
    }
    const next = (state.preorderCart[id] || 0) + delta;
    if (next <= 0) delete state.preorderCart[id];
    else if (next <= p.stock) state.preorderCart[id] = next;
    else alert(`สินค้าเหลือแค่ ${p.stock} ชิ้นครับ`);
    renderPreorderStore();
  },

  // เปิดหน้าต่างเลือกวันรับของ & ชำระเงินทันที (เหมือนหน้าหลัก)
  openPreorderCheckout() {
    const avail = getShopAvailability();
    if (!avail.canOrder) return alert(`ไม่สามารถสั่งซื้อได้ตอนนี้ (${avail.badgeText})`);
    if (!state.user) { state.pendingCheckout = true; return this.openMemberAuth(); }
    if (!state.userProfile) { state.pendingCheckout = true; return this.openProfileModal(true, true); }

    const entries = Object.entries(state.preorderCart).filter(([, q]) => q > 0);
    if (!entries.length) return;

    // ตรวจว่าร้านในตะกร้าปิดเวลาไปหรือยัง
    for (const [id] of entries) {
      const p = state.preorderProducts.find(x => x.id === id);
      if (p) {
        const sc = getPreorderShopCloseInfo(p.category || '');
        if (sc.isClosed) {
          return alert(`ขออภัยครับ ร้าน "${p.category}" เลยเวลาปิดรับออเดอร์ (${sc.closeTime} น.) แล้ว กรุณาลบรายการของร้านนี้ออกก่อนสั่งซื้อครับ`);
        }
      }
    }

    state.preorderCoupon = null;
    state.preorderSlipBase64 = '';
    state.calOffset.preorderCheckout = 0;
    state.preorderDeliveryDate = getFirstAvailableDeliveryDate(state.currentDateKey, state.settings.closedDeliveryDates);

    document.getElementById('pre-checkout-form')?.reset();
    document.getElementById('pre-slip-preview')?.classList.add('hidden');
    document.getElementById('pre-coupon-input').value = '';
    document.getElementById('pre-coupon-input').disabled = false;
    document.getElementById('pre-coupon-apply-btn')?.classList.remove('hidden');
    document.getElementById('pre-coupon-clear-btn')?.classList.add('hidden');
    document.getElementById('pre-coupon-status')?.classList.add('hidden');

    const u = state.userProfile;
    const contactStr = u.phone ? `โทร ${u.phone}` : (u.contact || '');
    document.getElementById('pre-checkout-member-info').textContent =
      `${u.nickname} (${u.firstName}) · ${u.classRoom} · ${contactStr}`;
    document.getElementById('pre-checkout-pickup-text').textContent = state.settings.pickupLocation || 'ห้อง ม.5/1';

    refreshPreorderCheckoutSummary();
    this.renderPreorderCheckoutCalendar();
    document.getElementById('preorder-checkout-modal')?.classList.remove('hidden');
  },

  closePreorderCheckout() {
    document.getElementById('preorder-checkout-modal')?.classList.add('hidden');
  },

  renderPreorderCheckoutCalendar() {
    const closed = state.settings.closedDeliveryDates || [];
    const today = state.currentDateKey;
    if (state.preorderDeliveryDate && !isSelectableDeliveryDate(state.preorderDeliveryDate, today, closed)) {
      state.preorderDeliveryDate = getFirstAvailableDeliveryDate(today, closed);
    }
    const lbl = document.getElementById('pre-checkout-date-label');
    if (lbl) lbl.textContent = state.preorderDeliveryDate ? formatThaiDate(state.preorderDeliveryDate) : 'ไม่มีวันว่าง';
    const calEl = document.getElementById('pre-checkout-calendar-box');
    if (calEl) {
      calEl.innerHTML = buildCalendarHTML({
        calKey: 'preorderCheckout',
        mode: 'picker',
        todayKey: today,
        monthOffset: state.calOffset.preorderCheckout || 0,
        closedDates: closed,
        selectedDate: state.preorderDeliveryDate,
        clickAction: 'app.selectPreorderCheckoutDate'
      });
    }
  },

  selectPreorderCheckoutDate(dk) {
    state.preorderDeliveryDate = dk;
    this.renderPreorderCheckoutCalendar();
  },

  async applyPreorderCoupon() {
    const code = (document.getElementById('pre-coupon-input')?.value || '').trim().toUpperCase();
    const statusEl = document.getElementById('pre-coupon-status');
    statusEl?.classList.remove('hidden');
    if (!code) {
      if (statusEl) { statusEl.className = 'text-xs text-rose-600'; statusEl.textContent = 'กรุณากรอกรหัสโค้ดก่อนครับ'; }
      return;
    }
    let subtotal = 0;
    for (const [id, qty] of Object.entries(state.preorderCart)) {
      const p = state.preorderProducts.find(x => x.id === id);
      if (p && qty > 0) subtotal = roundMoney(subtotal + roundMoney(p.price) * qty);
    }
    try {
      const snap = await getDoc(doc(db, 'coupons', code));
      if (!snap.exists() || !snap.data().active) {
        if (statusEl) { statusEl.className = 'text-xs text-rose-600'; statusEl.textContent = 'ไม่พบโค้ดส่วนลดนี้หรือโค้ดปิดใช้งานแล้วครับ'; }
        return;
      }
      const c = { id: snap.id, ...snap.data() };
      if (Number(c.maxUses || 0) > 0 && Number(c.usedCount || 0) >= Number(c.maxUses)) {
        if (statusEl) { statusEl.className = 'text-xs text-rose-600'; statusEl.textContent = 'โค้ดส่วนลดนี้ถูกใช้ครบสิทธิ์แล้วครับ'; }
        return;
      }
      if (subtotal < Number(c.minSpend || 0)) {
        if (statusEl) { statusEl.className = 'text-xs text-rose-600'; statusEl.textContent = `โค้ดนี้ใช้ได้เมื่อสั่งขั้นต่ำ ฿${Number(c.minSpend).toLocaleString()} ครับ`; }
        return;
      }
      state.preorderCoupon = c;
      const disc = calculateCouponDiscount(c, subtotal);
      document.getElementById('pre-coupon-input').disabled = true;
      document.getElementById('pre-coupon-apply-btn')?.classList.add('hidden');
      document.getElementById('pre-coupon-clear-btn')?.classList.remove('hidden');
      if (statusEl) {
        statusEl.className = 'text-xs text-emerald-700 font-medium';
        statusEl.textContent = `✅ ใช้โค้ด ${c.code} สำเร็จ! ลดไป ฿${disc.toLocaleString()}`;
      }
      refreshPreorderCheckoutSummary();
    } catch (err) {
      if (statusEl) { statusEl.className = 'text-xs text-rose-600'; statusEl.textContent = 'ตรวจโค้ดไม่ได้: ' + err.message; }
    }
  },

  clearPreorderCoupon() {
    state.preorderCoupon = null;
    document.getElementById('pre-coupon-input').disabled = false;
    document.getElementById('pre-coupon-input').value = '';
    document.getElementById('pre-coupon-apply-btn')?.classList.remove('hidden');
    document.getElementById('pre-coupon-clear-btn')?.classList.add('hidden');
    document.getElementById('pre-coupon-status')?.classList.add('hidden');
    refreshPreorderCheckoutSummary();
  },

  async handlePreorderSlipSelect(e) {
    const file = e.target.files[0];
    if (!file) return;
    try {
      state.preorderSlipBase64 = await compressImage(file);
      const img = document.getElementById('pre-slip-preview');
      img.src = state.preorderSlipBase64;
      img.classList.remove('hidden');
    } catch {
      alert('อ่านไฟล์รูปไม่สำเร็จ กรุณาลองใหม่ครับ');
    }
  },

  async submitPreorderOrder(e) {
    e.preventDefault();
    const avail = getShopAvailability();
    if (!avail.canOrder) return alert(`ไม่สามารถสั่งซื้อได้ตอนนี้ (${avail.badgeText})`);
    if (!state.user || !state.userProfile) return alert('กรุณาเข้าสู่ระบบสมาชิกก่อนสั่งซื้อครับ');

    const chosenDate = state.preorderDeliveryDate;
    if (!chosenDate || !isSelectableDeliveryDate(chosenDate, state.currentDateKey, state.settings.closedDeliveryDates)) {
      return alert('กรุณาเลือกวันจัดส่งที่เปิดให้บริการก่อนครับ');
    }

    const slipRequired = document.getElementById('pre-slip-input')?.required;
    if (slipRequired && !state.preorderSlipBase64) return alert('กรุณาแนบรูปสลิปโอนเงินก่อนครับ');

    const btn = document.getElementById('pre-submit-order-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'กำลังบันทึกออเดอร์รับหิ้ว...'; }

    try {
      const cartEntries = Object.entries(state.preorderCart).filter(([, q]) => q > 0);
      const orderCode = 'PRE-' + Math.random().toString(36).substring(2, 6).toUpperCase();
      const { dateKey: todayKey } = getBangkokDateAndTime();
      const u = state.userProfile;
      const noteVal = (document.getElementById('pre-cust-note')?.value || '').trim();
      const pickupVal = state.settings.pickupLocation || 'ห้อง ม.5/1';
      const couponId = state.preorderCoupon?.id || null;

      let finalSubtotal = 0;
      let finalDiscount = 0;
      let finalTotal = 0;
      let savedItems = [];

      await runTransaction(db, async (tx) => {
        let couponRef = null;
        let couponData = null;
        if (couponId) {
          couponRef = doc(db, 'coupons', couponId);
          const cpSnap = await tx.get(couponRef);
          if (!cpSnap.exists() || !cpSnap.data().active) throw new Error('โค้ดส่วนลดนี้ไม่สามารถใช้งานได้แล้ว');
          couponData = cpSnap.data();
          if (Number(couponData.maxUses || 0) > 0 && Number(couponData.usedCount || 0) >= Number(couponData.maxUses)) {
            throw new Error('โค้ดส่วนลดนี้ถูกใช้ครบสิทธิ์แล้วครับ');
          }
        }

        const snaps = [];
        for (const [prodId, qty] of cartEntries) {
          const pRef = doc(db, 'preorderProducts', prodId);
          const pSnap = await tx.get(pRef);
          if (!pSnap.exists()) throw new Error('ไม่พบสินค้ารับหิ้วบางรายการแล้ว');
          const pData = pSnap.data();
          const sc = getPreorderShopCloseInfo(pData.category || '');
          if (sc.isClosed) throw new Error(`ร้าน "${pData.category}" ปิดรับออเดอร์รอบนี้แล้ว (${sc.closeTime} น.)`);
          if (Number(pData.stock || 0) < qty) throw new Error(`"${pData.name}" เหลือแค่ ${pData.stock} ชิ้นแล้วครับ`);
          snaps.push({ ref: pRef, data: pData, qty, id: prodId });
        }

        const orderItems = [];
        for (const s of snaps) {
          const unitPrice = roundMoney(s.data.price);
          finalSubtotal = roundMoney(finalSubtotal + unitPrice * s.qty);
          orderItems.push({
            productId: s.id,
            name: s.data.name,
            price: unitPrice,
            qty: s.qty,
            shopName: s.data.category || ''
          });
        }

        if (couponData) {
          if (finalSubtotal < Number(couponData.minSpend || 0)) {
            throw new Error(`ยอดสั่งซื้อไม่ถึงขั้นต่ำ ฿${couponData.minSpend} ของโค้ดส่วนลดครับ`);
          }
          finalDiscount = calculateCouponDiscount(couponData, finalSubtotal);
        }

        finalTotal = roundMoney(Math.max(0, finalSubtotal - finalDiscount));
        if (finalTotal > 0 && !state.preorderSlipBase64) throw new Error('กรุณาแนบรูปสลิปโอนเงินก่อนครับ');
        savedItems = orderItems;

        for (const s of snaps) tx.update(s.ref, { stock: Number(s.data.stock) - s.qty });
        if (couponRef && couponData) tx.update(couponRef, { usedCount: Number(couponData.usedCount || 0) + 1 });

        const orderRef = doc(collection(db, 'orders'));
        tx.set(orderRef, {
          orderCode,
          isPreorder: true,
          isExpress: false,
          dateKey: todayKey,
          deliveryDate: chosenDate,
          needsReschedule: false,
          userId: state.user.uid,
          customerName: u.nickname,
          firstName: u.firstName,
          phone: u.phone || '',
          room: u.classRoom,
          contact: u.contact || '',
          pickup: pickupVal,
          note: noteVal,
          items: orderItems,
          subtotal: finalSubtotal,
          discount: finalDiscount,
          couponCode: couponId || '',
          total: finalTotal,
          slipData: finalTotal > 0 ? state.preorderSlipBase64 : '',
          packed: false,
          isTrashed: false,
          stockRestored: false,
          refundStatus: 'none',
          status: finalTotal === 0 ? 'confirmed' : 'pending',
          createdAt: serverTimestamp()
        });
      });

      if (state.discordWebhookUrl) {
        sendDiscordNotification(state.discordWebhookUrl, {
          shopName: `${state.settings.shopName} (⭐ รับหิ้ว)`,
          orderCode,
          customerName: u.nickname,
          firstName: u.firstName,
          studentId: u.phone || '-',
          room: u.classRoom,
          contact: u.contact || '-',
          pickup: `${pickupVal} (นัดรับ ${formatThaiDate(chosenDate)})`,
          note: noteVal,
          items: savedItems,
          total: finalTotal
        }).catch(() => {});
      }

      state.preorderCart = {};
      state.preorderSlipBase64 = '';
      state.preorderCoupon = null;
      this.closePreorderCheckout();
      renderPreorderStore();

      // ข้อความยืนยันตามข้อ 1.4: "จองสำเร็จ! รอรับ...วัน... ช่วงพักเที่ยง ที่ห้อง..."
      const itemNamesSummary = savedItems.length === 1
        ? savedItems[0].name
        : `${savedItems[0].name} และอีก ${savedItems.length - 1} รายการ`;
      const roomText = u.classRoom.startsWith('ห้อง') ? u.classRoom : `ห้อง ${u.classRoom}`;

      document.getElementById('success-express-warning')?.classList.add('hidden');
      document.getElementById('success-pickup-note').textContent =
        `จองสำเร็จ! รอรับ${itemNamesSummary}วัน${formatThaiDate(chosenDate)} ช่วงพักเที่ยง ที่${roomText} ได้เลยครับ`;
      document.getElementById('success-order-code').textContent = orderCode;
      document.getElementById('success-order-summary').textContent =
        `⭐ รับหิ้ว · นัดรับ ${formatThaiDate(chosenDate)} · ยอดสุทธิ ฿${finalTotal.toLocaleString()} · ${finalTotal === 0 ? 'ยืนยันอัตโนมัติ' : 'รอตรวจสลิป'}`;
      document.getElementById('success-modal')?.classList.remove('hidden');
    } catch (err) {
      alert('ไม่สามารถสั่งซื้อได้: ' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'ยืนยันการสั่งซื้อ'; }
    }
  },

  // --- แอดมินพิมพ์ใบสรุปรายการรับหิ้วเป็นรูปภาพ (ข้อ 1.3) ---
  exportPreorderOrdersImage() {
    if (!state.isAdmin) return;
    let list = state.orders.filter(o =>
      !o.isTrashed && o.isPreorder && (o.status === 'pending' || o.status === 'confirmed')
    );
    if (state.orderDateFilter && state.orderDateFilter !== 'all') {
      list = list.filter(o => o.deliveryDate === state.orderDateFilter);
    }
    if (!list.length) {
      return alert('ยังไม่มีออเดอร์รับหิ้วที่ยืนยัน/รอตรวจในเงื่อนไขนี้ครับ');
    }

    // รวมยอดสินค้าทั้งหมด
    const summaryMap = {};
    list.forEach(o => {
      (o.items || []).forEach(it => {
        const key = `${it.shopName || 'ทั่วไป'}__${it.name}`;
        if (!summaryMap[key]) summaryMap[key] = { shop: it.shopName || 'ทั่วไป', name: it.name, qty: 0 };
        summaryMap[key].qty += Number(it.qty || 0);
      });
    });
    const summaryRows = Object.values(summaryMap).sort((a, b) => a.shop.localeCompare(b.shop, 'th'));

    const width = 900;
    const totalItemLines = list.reduce((s, o) => s + (o.items || []).length, 0);
    const height = 260 + summaryRows.length * 36 + list.length * 105 + totalItemLines * 32;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.max(600, height);
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Header
    ctx.fillStyle = '#312e81';
    ctx.fillRect(0, 0, width, 120);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 30px Prompt, sans-serif';
    ctx.fillText(`⭐ ใบสรุปรายการรับหิ้ว — ${state.settings.shopName || 'ร้านค้า'}`, 36, 54);
    ctx.font = '20px Prompt, sans-serif';
    ctx.fillStyle = '#c7d2fe';
    const dateTitle = (state.orderDateFilter && state.orderDateFilter !== 'all')
      ? `รอบจัดส่ง: ${formatThaiDate(state.orderDateFilter)}`
      : 'รวมทุกรอบจัดส่งที่ค้างส่ง';
    ctx.fillText(`${dateTitle} · ทั้งหมด ${list.length} บิล`, 36, 92);

    let y = 160;
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 22px Prompt, sans-serif';
    ctx.fillText('📦 สรุปจำนวนสินค้าที่ต้องสั่งจากร้าน:', 36, y);
    y += 14;

    summaryRows.forEach(r => {
      y += 34;
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(36, y - 24, width - 72, 30);
      ctx.fillStyle = '#0f172a';
      ctx.font = '19px Prompt, sans-serif';
      ctx.fillText(`[${r.shop}] ${r.name}`, 48, y - 2);
      ctx.font = 'bold 20px Prompt, sans-serif';
      ctx.fillStyle = '#4338ca';
      ctx.fillText(`x ${r.qty} ชิ้น`, width - 160, y - 2);
    });

    y += 48;
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 22px Prompt, sans-serif';
    ctx.fillText('🧾 รายละเอียดแยกตามลูกค้า:', 36, y);
    y += 20;

    list.forEach((o, idx) => {
      const boxH = 74 + (o.items || []).length * 30;
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.strokeRect(36, y, width - 72, boxH);

      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(37, y + 1, width - 74, 42);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 19px Prompt, sans-serif';
      const phoneStr = o.phone ? ` · โทร ${o.phone}` : '';
      ctx.fillText(`${idx + 1}. ${o.orderCode} | ${o.customerName} (${o.room || '-'})${phoneStr}`, 48, y + 29);

      ctx.fillStyle = o.status === 'confirmed' ? '#059669' : '#d97706';
      ctx.font = 'bold 17px Prompt, sans-serif';
      ctx.fillText(o.status === 'confirmed' ? '✅ จ่ายแล้ว' : '⏳ รอตรวจสลิป', width - 180, y + 29);

      let iy = y + 66;
      (o.items || []).forEach(it => {
        ctx.fillStyle = '#334155';
        ctx.font = '18px Prompt, sans-serif';
        ctx.fillText(`• ${it.name} (${it.shopName || '-'})  x ${it.qty}`, 56, iy);
        iy += 30;
      });
      y += boxH + 16;
    });

    const dataUrl = canvas.toDataURL('image/png');
    const modalImg = document.getElementById('slip-modal-img');
    const modal = document.getElementById('slip-modal');
    if (modalImg && modal) {
      modalImg.src = dataUrl;
      modal.classList.remove('hidden');
    }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `preorder-orders-${state.currentDateKey}.png`;
    a.click();
  },

  // --- แอดมินจัดการสต็อกรับหิ้ว & เวลาปิดร้าน ---
  async addPreorderCategory(e) {
    e.preventDefault();
    const inp = document.getElementById('new-preorder-cat');
    const name = (inp?.value || '').trim();
    if (!name) return;
    const cur = state.settings.preorderCategories || [];
    if (cur.includes(name)) return alert('มีชื่อร้านนี้อยู่แล้วครับ');
    await setDoc(doc(db, 'settings', 'shop'), { preorderCategories: [...cur, name] }, { merge: true });
    inp.value = '';
  },

  async setPreorderShopCloseTime(shopName) {
    const cur = (state.settings.preorderShopCloseTimes || {})[shopName] || '';
    const val = prompt(
      `ตั้งเวลาปิดรับออเดอร์ของร้าน "${shopName}" (รูปแบบ HH:MM เช่น 21:00 หรือ 22:00)\n*เว้นว่างเพื่อไม่จำกัดเวลาปิดของร้านนี้:`,
      cur
    );
    if (val === null) return;
    const trimmed = val.trim();
    if (trimmed && !/^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) {
      return alert('กรุณากรอกเวลาให้ถูกต้อง เช่น 21:00 หรือ 22:30 ครับ');
    }
    const nextMap = { ...(state.settings.preorderShopCloseTimes || {}) };
    if (trimmed) nextMap[shopName] = trimmed;
    else delete nextMap[shopName];
    await setDoc(doc(db, 'settings', 'shop'), { preorderShopCloseTimes: nextMap }, { merge: true });
  },

  async deletePreorderCategory(idx) {
    const cur = state.settings.preorderCategories || [];
    const target = cur[idx];
    if (!target || !confirm(`ลบร้านรับหิ้ว "${target}"?`)) return;
    const nextMap = { ...(state.settings.preorderShopCloseTimes || {}) };
    delete nextMap[target];
    await setDoc(doc(db, 'settings', 'shop'), {
      preorderCategories: cur.filter((_, i) => i !== idx),
      preorderShopCloseTimes: nextMap
    }, { merge: true });
  },

  async handlePreorderImageSelect(e) {
    const input = e.target;
    const file = input.files[0];
    if (!file) return;
    input.value = '';
    try {
      const cropped = await openImageCropper({
        file,
        shape: 'square',
        outputSize: 600,
        quality: 0.85,
        title: '✂️ จัดกรอบรูปสินค้ารับหิ้ว (1:1)',
        subtitle: 'ลากจัดตำแหน่งและซูมให้พอดีกรอบสี่เหลี่ยม'
      });
      if (!cropped) return;
      state.preorderImageDraft = cropped;
      document.getElementById('pre-prod-img-preview').innerHTML = `<img src="${cropped}" class="w-full h-full object-contain bg-white" alt="">`;
      document.getElementById('pre-prod-remove-img-btn').classList.remove('hidden');
    } catch {
      alert('อ่านไฟล์รูปไม่สำเร็จ กรุณาลองเลือกรูปใหม่ครับ');
    }
  },

  removePreorderImage() {
    state.preorderImageDraft = '';
    const inp = document.getElementById('pre-prod-img-input');
    if (inp) inp.value = '';
    const prev = document.getElementById('pre-prod-img-preview');
    if (prev) prev.innerHTML = '📷';
    document.getElementById('pre-prod-remove-img-btn')?.classList.add('hidden');
  },

  async savePreorderProduct(e) {
    e.preventDefault();
    const id = (document.getElementById('pre-prod-id')?.value || '').trim();
    const costRaw = (document.getElementById('pre-prod-cost')?.value || '').trim();
    const data = {
      name: document.getElementById('pre-prod-name').value.trim(),
      category: document.getElementById('pre-prod-category').value,
      badge: document.getElementById('pre-prod-badge')?.value || '',
      price: roundMoney(document.getElementById('pre-prod-price').value),
      stock: Number(document.getElementById('pre-prod-stock').value || 10),
      icon: document.getElementById('pre-prod-icon').value.trim() || '⭐'
    };
    if (state.preorderImageDraft !== undefined) data.photoData = state.preorderImageDraft;
    else if (!id) data.photoData = '';
    if (!id) data.createdAt = serverTimestamp();

    try {
      let prodId = id;
      if (id) {
        await updateDoc(doc(db, 'preorderProducts', id), data);
      } else {
        const ref = await addDoc(collection(db, 'preorderProducts'), data);
        prodId = ref.id;
      }
      if (costRaw !== '') {
        await setDoc(doc(db, 'settings', 'costs'), { [prodId]: roundMoney(costRaw) }, { merge: true });
      }
      this.resetPreorderForm();
    } catch (err) {
      alert('บันทึกสินค้ารับหิ้วไม่สำเร็จ: ' + err.message);
    }
  },

  editPreorderProduct(id) {
    const p = state.preorderProducts.find(x => x.id === id);
    if (!p) return;
    state.preorderImageDraft = undefined;
    document.getElementById('pre-prod-id').value = p.id;
    document.getElementById('pre-prod-name').value = p.name || '';
    document.getElementById('pre-prod-category').value = p.category || '';
    if (document.getElementById('pre-prod-badge')) document.getElementById('pre-prod-badge').value = p.badge || '';
    document.getElementById('pre-prod-price').value = p.price || '';
    if (document.getElementById('pre-prod-cost')) document.getElementById('pre-prod-cost').value = state.productCosts[p.id] ?? '';
    document.getElementById('pre-prod-stock').value = p.stock ?? 0;
    document.getElementById('pre-prod-icon').value = p.icon || '';

    const prev = document.getElementById('pre-prod-img-preview');
    const remBtn = document.getElementById('pre-prod-remove-img-btn');
    if (p.photoData && p.photoData.startsWith('data:image/')) {
      prev.innerHTML = `<img src="${p.photoData}" class="w-full h-full object-contain bg-white" alt="">`;
      remBtn.classList.remove('hidden');
    } else {
      prev.innerHTML = '📷';
      remBtn.classList.add('hidden');
    }
    const titleEl = document.getElementById('preorder-form-title');
    if (titleEl) titleEl.textContent = '✏️ แก้ไขสินค้ารับหิ้ว';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  resetPreorderForm() {
    document.getElementById('preorder-product-form')?.reset();
    if (document.getElementById('pre-prod-id')) document.getElementById('pre-prod-id').value = '';
    state.preorderImageDraft = undefined;
    if (document.getElementById('pre-prod-img-input')) document.getElementById('pre-prod-img-input').value = '';
    if (document.getElementById('pre-prod-img-preview')) document.getElementById('pre-prod-img-preview').innerHTML = '📷';
    document.getElementById('pre-prod-remove-img-btn')?.classList.add('hidden');
    const titleEl = document.getElementById('preorder-form-title');
    if (titleEl) titleEl.textContent = '➕ เพิ่มสินค้ารับหิ้วใหม่';
  },

  async adjustPreorderStock(id, delta) {
    const p = state.preorderProducts.find(x => x.id === id);
    if (p) await updateDoc(doc(db, 'preorderProducts', id), { stock: Math.max(0, Number(p.stock || 0) + delta) });
  },

  async deletePreorderProduct(id) {
    if (confirm('ลบสินค้ารับหิ้วนี้?')) await deleteDoc(doc(db, 'preorderProducts', id));
  }
};