import {
  collection, doc, getDoc, addDoc, runTransaction, serverTimestamp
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
  renderProductMedia,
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

// ---------- แสดงผลหมวดหมู่หน้าร้าน, กล่องรีเควสต์ และสรุปยอดหน้าชำระเงิน ----------
export function renderCategories() {
  const wishlist = getUserWishlist();
  const catSet = new Set([
    ...(state.settings.categories || []),
    ...state.products.map(p => p.category).filter(Boolean)
  ]);
  state.displayCategories = ['ทั้งหมด', '❤️ ของโปรด', ...catSet];
  if (!state.displayCategories.includes(state.selectedCategory)) {
    state.selectedCategory = 'ทั้งหมด';
  }
  const tabsEl = document.getElementById('category-tabs');
  if (!tabsEl) return;
  tabsEl.innerHTML = state.displayCategories.map((c, idx) => {
    const label = c === '❤️ ของโปรด' && wishlist.length > 0 ? `❤️ ของโปรด (${wishlist.length})` : c;
    const isFavTab = c === '❤️ ของโปรด';
    const activeCls = isFavTab ? 'bg-rose-500 text-white' : 'bg-slate-900 text-white';
    const inactiveCls = isFavTab
      ? 'bg-rose-50 border border-rose-200 text-rose-600'
      : 'bg-white border border-slate-200 text-slate-600';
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

  // 1. คำนวณส่วนลดจากโค้ด
  let couponDiscount = 0;
  if (state.appliedCoupon) {
    const minSpend = Number(state.appliedCoupon.minSpend || 0);
    if (subtotal < minSpend) state.appliedCoupon = null;
    else couponDiscount = calculateCouponDiscount(state.appliedCoupon, subtotal);
  }
  const afterCoupon = Math.max(0, subtotal - couponDiscount);

  // 2. ตรวจสอบสิทธิ์แลกแต้มสะสม
  const stampEnabled = state.settings.stampEnabled !== false;
  const target = Math.max(1, Number(state.settings.stampRedeemTarget || 10));
  const reward = Math.max(1, Number(state.settings.stampRedeemDiscount || 15));
  const userStamps = Math.max(0, Number(state.userProfile?.stamps || 0));
  const canRedeem = stampEnabled && userStamps >= target && afterCoupon > 0;

  const stampBox = document.getElementById('checkout-stamp-box');
  const stampChk = document.getElementById('checkout-stamp-checkbox');
  if (stampBox && stampChk) {
    if (canRedeem) {
      stampBox.classList.remove('hidden');
      document.getElementById('checkout-stamp-title').textContent = `🎫 ใช้ ${target} ดวง แลกส่วนลด ฿${reward}`;
      document.getElementById('checkout-stamp-desc').textContent = `คุณมี ${userStamps} ดวง (ใช้แล้วจะเหลือ ${userStamps - target} ดวง)`;
      stampChk.checked = !!state.useStampDiscount;
    } else {
      stampBox.classList.add('hidden');
      state.useStampDiscount = false;
      stampChk.checked = false;
    }
  }

  const stampDiscount = (canRedeem && state.useStampDiscount) ? Math.min(afterCoupon, reward) : 0;
  const finalTotal = Math.max(0, afterCoupon - stampDiscount);

  // แสดงแถวสรุปยอด
  const hasAnyDiscount = couponDiscount > 0 || stampDiscount > 0;
  const subRow = document.getElementById('checkout-subtotal-row');
  const discRow = document.getElementById('checkout-discount-row');
  const stampDiscRow = document.getElementById('checkout-stamp-discount-row');

  subRow.classList.toggle('hidden', !hasAnyDiscount);
  if (hasAnyDiscount) document.getElementById('checkout-subtotal').textContent = `฿${subtotal.toLocaleString()}`;

  if (couponDiscount > 0 && state.appliedCoupon) {
    discRow.classList.remove('hidden');
    const desc = state.appliedCoupon.type === 'percent' ? `${state.appliedCoupon.value}%` : `฿${state.appliedCoupon.value}`;
    document.getElementById('checkout-discount-label').textContent = `ส่วนลดโค้ด (${state.appliedCoupon.code} · ${desc})`;
    document.getElementById('checkout-discount').textContent = `-฿${couponDiscount.toLocaleString()}`;
  } else {
    discRow.classList.add('hidden');
  }

  if (stampDiscount > 0) {
    stampDiscRow.classList.remove('hidden');
    document.getElementById('checkout-stamp-discount-label').textContent = `แลกแต้มสะสม (${target} ดวง)`;
    document.getElementById('checkout-stamp-discount').textContent = `-฿${stampDiscount.toLocaleString()}`;
  } else {
    stampDiscRow.classList.add('hidden');
  }

  document.getElementById('checkout-total').textContent = `฿${finalTotal.toLocaleString()}`;

  // แจ้งจำนวนแต้มที่จะได้รับจากบิลนี้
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

  // สร้าง QR พร้อมเพย์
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

// ---------- คำสั่งหน้าร้าน & การสั่งซื้อ (จะถูกรวมเข้า window.app ใน app.js) ----------
export const storeActions = {
  // ปฏิทิน: เลื่อนเดือน & เลือกวันรับของตอนชำระเงิน
  shiftCalMonth(calKey, delta) {
    state.calOffset[calKey] = (state.calOffset[calKey] || 0) + delta;
    renderAllCalendars();
  },

  selectCheckoutDate(dateKey) {
    state.selectedDeliveryDate = dateKey;
    renderAllCalendars();
  },

  toggleStampRedeem(checked) {
    state.useStampDiscount = !!checked;
    refreshCheckoutSummary();
  },

  // หมวดหมู่, รายการสินค้า & ตะกร้า
  selectCategoryByIndex(idx) {
    state.selectedCategory = state.displayCategories[idx] || 'ทั้งหมด';
    renderCategories();
    this.renderProducts();
  },

  renderProducts() {
    const kw = (document.getElementById('search-input')?.value || '').trim().toLowerCase();
    const wishlist = getUserWishlist();
    const list = state.products.filter(p => {
      let matchCat = true;
      if (state.selectedCategory === '❤️ ของโปรด') matchCat = wishlist.includes(p.id);
      else if (state.selectedCategory !== 'ทั้งหมด') matchCat = p.category === state.selectedCategory;

      const matchKw = !kw ||
        (p.name || '').toLowerCase().includes(kw) ||
        (p.description || '').toLowerCase().includes(kw) ||
        (p.badge || '').toLowerCase().includes(kw);
      return matchCat && matchKw;
    });

    const grid = document.getElementById('products-grid');
    if (!grid) return;
    if (!list.length) {
      grid.innerHTML = state.selectedCategory === '❤️ ของโปรด'
        ? '<div class="col-span-full text-center py-12 text-slate-400 text-sm">ยังไม่มีของโปรดครับ กดปุ่ม 🤍 ที่มุมขวาบนของสินค้าเพื่อเซฟเก็บไว้ได้เลย!</div>'
        : '<div class="col-span-full text-center py-12 text-slate-400 text-sm">ไม่พบสินค้าในหมวดนี้</div>';
      return;
    }

    const avail = getShopAvailability();
    grid.innerHTML = list.map(p => {
      const inCart = state.cart[p.id] || 0;
      const out = p.stock <= 0;
      const isFav = wishlist.includes(p.id);
      const rating = getProductRatingStats(p.id);
      const isCombo = (p.badge || '').includes('คอมโบ');
      const isMystery = (p.badge || '').includes('ถุงสุ่ม');
      const cardTheme = isMystery
        ? 'bg-fuchsia-50/40 border-fuchsia-300'
        : (isCombo ? 'bg-orange-50/40 border-orange-300' : 'bg-white border-slate-200');

      return `
        <div class="rounded-2xl border p-3 flex flex-col justify-between gap-2 transition hover:shadow-sm ${cardTheme} ${out ? 'opacity-60' : ''}">
          <div class="cursor-pointer" onclick="app.openProductModal('${p.id}')">
            <div class="relative">
              ${renderProductMedia(p, 'h-32')}
              <button type="button" onclick="event.stopPropagation(); app.toggleWishlist('${p.id}')" title="บันทึกของโปรด"
                class="absolute top-2 right-2 z-10 w-7 h-7 rounded-full bg-white/90 hover:bg-white shadow-sm flex items-center justify-center text-sm transition">
                ${isFav ? '❤️' : '🤍'}
              </button>
            </div>
            <p class="font-semibold text-sm text-slate-900 mt-2 line-clamp-2">${escapeHtml(p.name)}</p>
            ${p.description ? `<p class="text-[11px] text-slate-500 line-clamp-1 mt-0.5">${escapeHtml(p.description)}</p>` : ''}
            <div class="flex items-center justify-between mt-1">
              <span class="font-bold text-orange-600">฿${p.price}</span>
              <span class="text-[11px] ${out ? 'text-rose-500 font-semibold' : 'text-slate-400'}">${out ? 'หมดแล้ว' : `เหลือ ${p.stock}`}</span>
            </div>
            <div class="flex items-center justify-between mt-1 text-[10px]">
              ${rating.count > 0
                ? `<span class="text-amber-500 font-semibold">★ ${rating.avg.toFixed(1)} <span class="text-slate-400 font-normal">(${rating.count})</span></span>`
                : `<span class="text-slate-400">☆ ดูรายละเอียด / รีวิว</span>`}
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
    if (state.activeProductModalId === id) renderProductDetailModal();
  },

  // กล่องรีเควสต์ของที่อยากกิน (ฝั่งลูกค้า)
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

  // ชำระเงิน, ใช้โค้ดส่วนลด, แลกแต้มสะสม & ส่งออเดอร์
  openCheckout() {
    const avail = getShopAvailability();
    if (!avail.canOrder) return alert(`ไม่สามารถสั่งซื้อได้ตอนนี้ (${avail.badgeText})`);
    if (!state.user) { state.pendingCheckout = true; this.openMemberAuth(); return; }
    if (!state.userProfile) { state.pendingCheckout = true; this.openProfileModal(true, true); return; }

    const hasItems = Object.entries(state.cart).some(([id, qty]) => qty > 0 && state.products.find(x => x.id === id));
    if (!hasItems) return;

    state.appliedCoupon = null;
    state.useStampDiscount = false;
    document.getElementById('coupon-input').value = '';
    document.getElementById('coupon-input').disabled = false;
    document.getElementById('coupon-apply-btn').classList.remove('hidden');
    document.getElementById('coupon-clear-btn').classList.add('hidden');
    document.getElementById('coupon-status').classList.add('hidden');

    const stampChk = document.getElementById('checkout-stamp-checkbox');
    if (stampChk) stampChk.checked = false;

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
      const wantRedeemStamps = !!state.useStampDiscount && state.settings.stampEnabled !== false;
      const stampTarget = Math.max(1, Number(state.settings.stampRedeemTarget || 10));
      const stampReward = Math.max(1, Number(state.settings.stampRedeemDiscount || 15));

      let finalSubtotal = 0;
      let finalDiscount = 0;
      let finalStampDiscount = 0;
      let finalStampsUsed = 0;
      let finalTotal = 0;
      let savedOrderItems = [];

      await runTransaction(db, async (tx) => {
        // --- ระยะอ่านข้อมูลทั้งหมดก่อนเขียน (Firestore Transaction Rule) ---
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

        let userRef = null;
        let curUserStamps = 0;
        if (wantRedeemStamps) {
          userRef = doc(db, 'users', state.user.uid);
          const uSnap = await tx.get(userRef);
          curUserStamps = uSnap.exists() ? Number(uSnap.data().stamps || 0) : 0;
          if (curUserStamps < stampTarget) {
            throw new Error(`แต้มสะสมไม่พอครับ (ต้องการ ${stampTarget} ดวง แต่มี ${curUserStamps} ดวง)`);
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

        // --- คำนวณยอดสุทธิ ---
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

        const afterCoupon = Math.max(0, finalSubtotal - finalDiscount);
        if (wantRedeemStamps && afterCoupon > 0) {
          finalStampDiscount = Math.min(afterCoupon, stampReward);
          finalStampsUsed = stampTarget;
        }
        finalTotal = Math.max(0, afterCoupon - finalStampDiscount);
        if (finalTotal > 0 && !state.slipBase64) throw new Error('กรุณาแนบรูปสลิปโอนเงินก่อนครับ');
        savedOrderItems = orderItems;

        // --- ระยะบันทึกข้อมูล ---
        for (const s of snaps) tx.update(s.ref, { stock: s.data.stock - s.qty });
        if (statSnap.exists()) tx.update(statRef, { orderCount: curOrders + 1, itemCount: curItems + orderTotalQty });
        else tx.set(statRef, { orderCount: 1, itemCount: orderTotalQty });
        if (couponRef && couponData) tx.update(couponRef, { usedCount: Number(couponData.usedCount || 0) + 1 });
        if (userRef && finalStampsUsed > 0) tx.update(userRef, { stamps: curUserStamps - finalStampsUsed });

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
          stampDiscount: finalStampDiscount,
          stampsUsed: finalStampsUsed,
          stampsAwarded: 0,
          total: finalTotal,
          slipData: finalTotal > 0 ? state.slipBase64 : '',
          packed: false,
          isTrashed: false,
          status: finalTotal === 0 ? 'confirmed' : 'pending',
          createdAt: serverTimestamp()
        });
      });

      if (state.discordWebhookUrl) {
        const extraNote = [
          noteVal,
          finalDiscount > 0 ? `ใช้โค้ด ${couponId} (-฿${finalDiscount})` : '',
          finalStampDiscount > 0 ? `แลกแต้ม ${finalStampsUsed} ดวง (-฿${finalStampDiscount})` : ''
        ].filter(Boolean).join(' · ');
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
      state.useStampDiscount = false;
      document.getElementById('checkout-form').reset();
      document.getElementById('slip-preview').classList.add('hidden');
      this.closeCheckout();
      this.renderProducts();
      updateCartBar();

      const totalSaved = finalDiscount + finalStampDiscount;
      document.getElementById('success-order-code').textContent = orderCode;
      document.getElementById('success-order-summary').textContent =
        `นัดรับ ${formatThaiDate(chosenDeliveryDate)} · ยอดสุทธิ ฿${finalTotal.toLocaleString()}${totalSaved > 0 ? ` (ประหยัด ฿${totalSaved})` : ''} · ${finalTotal === 0 ? 'ยืนยันอัตโนมัติ' : 'รอตรวจสลิป'}`;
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