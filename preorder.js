import {
  collection, doc, addDoc, setDoc, updateDoc, deleteDoc, getDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./config.js";
import { escapeHtml, generatePromptPayPayload, compressImage, getBangkokNow, sendDiscordNotification } from "./utils.js";
import { formatThaiDate } from "./calendar.js";
import { state, roundMoney, calculateCouponDiscount, getBadgeStyle, renderProductMedia, renderProductThumb } from "./state.js";
import { openImageCropper } from "./cropper.js";

state.preorderProducts = state.preorderProducts || [];
state.preorderCart = state.preorderCart || {};
state.preorderSelectedCat = 'ทั้งหมด';
state.preorderImageDraft = undefined;
state.approvingPreorderId = null;
state.approvingDates = [];
state.payingPreorderId = null;
state.payingPreorderDate = '';
state.payingPreorderCoupon = null;
state.payingPreorderSlip = '';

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

  // จัดกลุ่มตามชื่อร้าน (หมวดสินค้า)
  const grouped = {};
  list.forEach(p => {
    const shopName = p.category || 'ร้านทั่วไป';
    if (!grouped[shopName]) grouped[shopName] = [];
    grouped[shopName].push(p);
  });

  grid.innerHTML = Object.entries(grouped).map(([shopName, items]) => `
    <section class="space-y-2">
      <div class="flex items-center justify-between px-1">
        <h3 class="font-bold text-sm text-slate-900">🏪 ${escapeHtml(shopName)}</h3>
        <span class="text-[11px] text-slate-400">${items.length} รายการ</span>
      </div>
      <div class="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2 sm:gap-2.5">
        ${items.map(p => {
          const inCart = state.preorderCart[p.id] || 0;
          const out = Number(p.stock || 0) <= 0;
          return `
            <div class="rounded-2xl border bg-white border-slate-200 p-2 flex flex-col justify-between gap-1.5 ${out ? 'opacity-70' : ''}">
              <div>
                ${renderProductMedia(p, 'aspect-square')}
                <p class="font-semibold text-[11px] sm:text-xs text-slate-900 mt-1.5 line-clamp-2 leading-snug">${escapeHtml(p.name)}</p>
                <div class="flex items-center justify-between mt-1 gap-1">
                  <span class="font-bold text-xs sm:text-sm text-indigo-600">฿${roundMoney(p.price)}</span>
                  <span class="text-[10px] text-slate-400">${out ? 'ปิดจอง' : `รับอีก ${p.stock}`}</span>
                </div>
              </div>
              ${out
                ? `<button disabled class="w-full py-1.5 rounded-xl bg-slate-100 text-slate-400 text-[11px] font-medium">เต็มแล้ว</button>`
                : inCart === 0
                  ? `<button type="button" onclick="app.changePreorderCart('${p.id}', 1)" class="w-full py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white text-[11px] font-semibold transition">+ จอง</button>`
                  : `<div class="flex items-center justify-between bg-indigo-600 text-white rounded-xl p-0.5">
                      <button type="button" onclick="app.changePreorderCart('${p.id}', -1)" class="w-6 h-6 rounded-lg bg-white/20 font-bold text-xs">-</button>
                      <span class="font-bold text-xs">${inCart}</span>
                      <button type="button" onclick="app.changePreorderCart('${p.id}', 1)" class="w-6 h-6 rounded-lg bg-white/20 font-bold text-xs">+</button>
                    </div>`
              }
            </div>`;
        }).join('')}
      </div>
    </section>
  `).join('');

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

  if (catList) {
    catList.innerHTML = cats.map((c, idx) => `
      <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-medium text-indigo-900">
        🏪 ${escapeHtml(c)}
        <button type="button" onclick="app.deletePreorderCategory(${idx})" class="text-rose-500 font-bold ml-1">✕</button>
      </span>`).join('') || '<span class="text-xs text-slate-400">ยังไม่มีร้านรับหิ้ว เพิ่มด้านล่างได้เลยครับ</span>';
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
              🏪 ${escapeHtml(p.category || 'ร้านทั่วไป')} · ขาย ฿${p.price}
              ${hasCost ? `· <span class="text-emerald-700">ทุน ฿${cost} (กำไร ฿${unitProfit})</span>` : '· <span class="text-amber-600">ยังไม่ลงทุน</span>'}
              · รับจองอีก <strong>${p.stock}</strong>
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

export const preorderActions = {
  selectPreorderCategory(cat) {
    state.preorderSelectedCat = cat;
    renderPreorderStore();
  },

  changePreorderCart(id, delta) {
    const p = state.preorderProducts.find(x => x.id === id);
    if (!p) return;
    const next = (state.preorderCart[id] || 0) + delta;
    if (next <= 0) delete state.preorderCart[id];
    else if (next <= p.stock) state.preorderCart[id] = next;
    else alert(`เปิดรับจองได้อีกแค่ ${p.stock} ชิ้นครับ`);
    renderPreorderStore();
  },

  async submitPreorderBooking() {
    if (!state.user) return this.openMemberAuth();
    if (!state.userProfile) return this.openProfileModal(true, true);

    const entries = Object.entries(state.preorderCart).filter(([, q]) => q > 0);
    if (!entries.length) return;

    let subtotal = 0;
    const items = [];
    for (const [id, qty] of entries) {
      const p = state.preorderProducts.find(x => x.id === id);
      if (!p) continue;
      subtotal = roundMoney(subtotal + roundMoney(p.price) * qty);
      items.push({ productId: id, name: p.name, price: roundMoney(p.price), qty, shopName: p.category || '' });
    }

    if (!confirm(`ยืนยันส่งคำขอจองสินค้ารับหิ้ว ${items.length} รายการ (ยอดประมาณ ฿${subtotal.toLocaleString()})?\n*ยังไม่ต้องโอนเงิน รอแอดมินอนุมัติและแจ้งวันที่สะดวกส่งก่อนครับ`)) return;

    const u = state.userProfile;
    const orderCode = 'PRE-' + Math.random().toString(36).substring(2, 6).toUpperCase();
    try {
      await addDoc(collection(db, 'orders'), {
        orderCode,
        isPreorder: true,
        isExpress: false,
        dateKey: getBangkokNow().dateKey,
        deliveryDate: '',
        approvedDates: [],
        needsReschedule: false,
        userId: state.user.uid,
        customerName: u.nickname,
        firstName: u.firstName,
        studentId: u.studentId,
        room: u.classRoom,
        contact: u.contact,
        pickup: state.settings.pickupLocation || 'ห้อง ม.5/1',
        note: '⭐ คำขอจองสินค้ารับหิ้ว (รออนุมัติ)',
        items,
        subtotal,
        discount: 0,
        total: subtotal,
        slipData: '',
        packed: false,
        isTrashed: false,
        stockRestored: false,
        refundStatus: 'none',
        status: 'preorder_pending',
        createdAt: serverTimestamp()
      });

      if (state.discordWebhookUrl) {
        sendDiscordNotification(state.discordWebhookUrl, {
          shopName: `${state.settings.shopName} (⭐ รับหิ้ว)`,
          orderCode,
          customerName: u.nickname,
          room: u.classRoom,
          contact: u.contact,
          pickup: 'รอแอดมินอนุมัติและเลือกวันที่สะดวก',
          items,
          total: subtotal
        }).catch(() => {});
      }

      state.preorderCart = {};
      renderPreorderStore();
      alert(`✅ ส่งคำขอจอง ${orderCode} เรียบร้อย! รอแอดมินอนุมัติแล้วค่อยมาเลือกวันส่งและชำระเงินในแท็บ "ออเดอร์" นะครับ`);
      this.switchBottomTab?.('orders');
    } catch (err) {
      alert('ส่งคำขอจองไม่สำเร็จ: ' + err.message);
    }
  },

  // --- แอดมินอนุมัติรับหิ้ว + เลือกหลายวันที่สะดวก ---
  openAdminApprovePreorderModal(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    state.approvingPreorderId = orderId;
    state.approvingDates = Array.isArray(o.approvedDates) ? [...o.approvedDates] : [];
    document.getElementById('adm-pre-order-info').textContent = `${o.orderCode} · ${o.customerName} (${o.room})`;

    const dates = [];
    const base = new Date(state.currentDateKey + 'T00:00:00Z');
    for (let i = 1; i <= 14; i++) {
      const d = new Date(base);
      d.setUTCDate(d.getUTCDate() + i);
      const dow = d.getUTCDay();
      if (dow === 0 || dow === 6) continue;
      dates.push(d.toISOString().slice(0, 10));
    }
    this.renderApprovePreorderDates(dates);
    document.getElementById('admin-approve-preorder-modal')?.classList.remove('hidden');
  },

  renderApprovePreorderDates(datesList) {
    const box = document.getElementById('adm-pre-dates-list');
    if (!box) return;
    box.innerHTML = datesList.map(dk => {
      const active = state.approvingDates.includes(dk);
      return `
        <button type="button" onclick="app.toggleApprovePreorderDate('${dk}')"
          class="px-3 py-2 rounded-xl border text-xs font-semibold transition ${active ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'}">
          ${active ? '✓ ' : ''}${formatThaiDate(dk)}
        </button>`;
    }).join('');
  },

  toggleApprovePreorderDate(dk) {
    const idx = state.approvingDates.indexOf(dk);
    if (idx >= 0) state.approvingDates.splice(idx, 1);
    else state.approvingDates.push(dk);
    state.approvingDates.sort();
    const btns = [...document.querySelectorAll('#adm-pre-dates-list button')].map(b => b.getAttribute('onclick').match(/'([^']+)'/)?.[1]).filter(Boolean);
    this.renderApprovePreorderDates(btns);
  },

  async confirmAdminApprovePreorder() {
    if (!state.approvingPreorderId) return;
    if (!state.approvingDates.length) return alert('กรุณาเลือกวันที่สะดวกส่งอย่างน้อย 1 วันครับ');
    try {
      await updateDoc(doc(db, 'orders', state.approvingPreorderId), {
        status: 'preorder_approved',
        approvedDates: state.approvingDates
      });
      document.getElementById('admin-approve-preorder-modal')?.classList.add('hidden');
      alert('✅ อนุมัติคำขอรับหิ้วและส่งวันที่สะดวกให้ลูกค้าเลือกชำระเงินแล้วครับ!');
    } catch (err) {
      alert('อนุมัติไม่สำเร็จ: ' + err.message);
    }
  },

  // --- ลูกค้าเลือกวัน + ชำระเงินรับหิ้ว ---
  openPayPreorderModal(orderId) {
    const o = (state.myOrders || []).find(x => x.id === orderId);
    if (!o || o.status !== 'preorder_approved') return;
    state.payingPreorderId = orderId;
    state.payingPreorderDate = (o.approvedDates || [])[0] || '';
    state.payingPreorderCoupon = null;
    state.payingPreorderSlip = '';
    document.getElementById('pre-pay-order-code').textContent = `${o.orderCode} · ยอดสินค้า ฿${Number(o.subtotal || o.total).toLocaleString()}`;
    document.getElementById('pre-pay-coupon-input').value = '';
    document.getElementById('pre-pay-slip-preview').classList.add('hidden');
    this.refreshPayPreorderModal();
    document.getElementById('pay-preorder-modal')?.classList.remove('hidden');
  },

  selectPayPreorderDate(dk) {
    state.payingPreorderDate = dk;
    this.refreshPayPreorderModal();
  },

  refreshPayPreorderModal() {
    const o = (state.myOrders || []).find(x => x.id === state.payingPreorderId);
    if (!o) return;
    const datesBox = document.getElementById('pre-pay-dates-box');
    if (datesBox) {
      datesBox.innerHTML = (o.approvedDates || []).map(dk => `
        <button type="button" onclick="app.selectPayPreorderDate('${dk}')"
          class="px-3 py-2 rounded-xl border text-xs font-semibold ${state.payingPreorderDate === dk ? 'bg-orange-500 text-white border-orange-500' : 'bg-white text-slate-700 border-slate-200'}">
          ${formatThaiDate(dk)}
        </button>`).join('');
    }
    const subtotal = roundMoney(o.subtotal || o.total);
    const disc = state.payingPreorderCoupon ? calculateCouponDiscount(state.payingPreorderCoupon, subtotal) : 0;
    const finalTotal = roundMoney(Math.max(0, subtotal - disc));
    document.getElementById('pre-pay-total').textContent = `฿${finalTotal.toLocaleString()}`;
    const qrBox = document.getElementById('pre-pay-qr');
    qrBox.innerHTML = '';
    if (finalTotal > 0) {
      const payload = generatePromptPayPayload(state.settings.promptpayId, finalTotal);
      if (payload) new QRCode(qrBox, { text: payload, width: 180, height: 180, correctLevel: QRCode.CorrectLevel.M });
    }
  },

  async applyPreorderCoupon() {
    const code = (document.getElementById('pre-pay-coupon-input')?.value || '').trim().toUpperCase();
    if (!code) return;
    const snap = await getDoc(doc(db, 'coupons', code));
    if (!snap.exists() || !snap.data().active) return alert('โค้ดไม่ถูกต้องหรือปิดใช้งานแล้ว');
    state.payingPreorderCoupon = { id: snap.id, ...snap.data() };
    this.refreshPayPreorderModal();
  },

  async handlePreorderSlipSelect(e) {
    const file = e.target.files[0];
    if (!file) return;
    state.payingPreorderSlip = await compressImage(file);
    const img = document.getElementById('pre-pay-slip-preview');
    img.src = state.payingPreorderSlip;
    img.classList.remove('hidden');
  },

  async submitPreorderPayment(e) {
    e.preventDefault();
    const o = (state.myOrders || []).find(x => x.id === state.payingPreorderId);
    if (!o || !state.payingPreorderDate) return alert('กรุณาเลือกวันรับของก่อนครับ');
    const subtotal = roundMoney(o.subtotal || o.total);
    const disc = state.payingPreorderCoupon ? calculateCouponDiscount(state.payingPreorderCoupon, subtotal) : 0;
    const finalTotal = roundMoney(Math.max(0, subtotal - disc));
    if (finalTotal > 0 && !state.payingPreorderSlip) return alert('กรุณาแนบสลิปโอนเงินก่อนครับ');

    try {
      await updateDoc(doc(db, 'orders', o.id), {
        deliveryDate: state.payingPreorderDate,
        discount: disc,
        couponCode: state.payingPreorderCoupon?.id || '',
        total: finalTotal,
        slipData: state.payingPreorderSlip,
        status: finalTotal === 0 ? 'confirmed' : 'pending'
      });
      document.getElementById('pay-preorder-modal')?.classList.add('hidden');
      alert('✅ ยืนยันวันรับของและส่งสลิปเรียบร้อยแล้วครับ!');
    } catch (err) {
      alert('ชำระเงินไม่สำเร็จ: ' + err.message);
    }
  },

  // --- แอดมินจัดการสต็อกรับหิ้ว (รูป 1:1 + ป้ายกำกับ + ราคาทุน + แก้ไข) ---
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

  async deletePreorderCategory(idx) {
    const cur = state.settings.preorderCategories || [];
    if (!confirm(`ลบร้านรับหิ้ว "${cur[idx]}"?`)) return;
    await setDoc(doc(db, 'settings', 'shop'), { preorderCategories: cur.filter((_, i) => i !== idx) }, { merge: true });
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