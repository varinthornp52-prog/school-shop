import {
  doc, setDoc, updateDoc, deleteDoc, runTransaction, increment
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./config.js";
import { escapeHtml } from "./utils.js";
import { isWeekendKey, formatThaiDate } from "./calendar.js";
import {
  state,
  statusMap,
  RETENTION_DAYS,
  RETENTION_MS,
  getDaysRemaining,
  getDeliveryCountMap,
  calculateEarnedStamps
} from "./state.js";
import { syncMonthlyLeaderboard } from "./engagement.js";

// ---------- ระบบลบรายการหมดอายุ (ครบ 30 วัน) อัตโนมัติ ----------
export async function autoPurgeExpiredOrders() {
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

// ---------- แสดงผลใบจัดของ & ถังขยะ ----------
export function renderPickingList() {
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

export function renderAdminTrash() {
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

// ---------- คำสั่งจัดการออเดอร์ฝั่งแอดมิน (จะถูกรวมเข้า window.app ใน app.js) ----------
export const adminOrderActions = {
  // ปฏิทินแอดมิน: เปิด/งดวันจัดส่ง & ยกเลิกวันหยุดกะทันหัน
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

  // ใบจัดของ & ปิดล็อต
  togglePicked(name) {
    const key = 'picked_' + state.currentDateKey;
    const map = JSON.parse(localStorage.getItem(key) || '{}');
    map[name] = !map[name];
    localStorage.setItem(key, JSON.stringify(map));
    renderPickingList();
  },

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
      syncMonthlyLeaderboard();
      alert(`ปิดล็อตเรียบร้อย! ย้าย ${confirmedOrders.length} บิลไปไว้ในแท็บ "✅ สำเร็จ" แล้วครับ`);
    } catch (err) {
      alert('ปิดล็อตไม่สำเร็จ: ' + err.message);
    }
  },

  // แท็บออเดอร์ (แยกตามวันจัดส่ง & ตัวกรองสถานะ)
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
                ${o.stampsAwarded > 0 ? `<span class="text-[11px] px-2 py-0.5 rounded-full font-semibold bg-amber-100 text-amber-800">★ +${o.stampsAwarded} ดวง</span>` : ''}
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
              ${o.stampDiscount > 0 ? `<p class="text-[11px] text-amber-700">แลกแต้ม ${Number(o.stampsUsed || 0)} ดวง (-฿${o.stampDiscount})</p>` : ''}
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

  // แท็บรายการที่สำเร็จ (รีเซ็ตทุก 30 วัน)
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
                ${o.stampsAwarded > 0 ? `<span class="text-[11px] px-2 py-0.5 rounded-full font-semibold bg-amber-100 text-amber-800">★ +${o.stampsAwarded} ดวง</span>` : ''}
                ${o.deliveryDate ? `<span class="text-[11px] px-2 py-0.5 rounded-full bg-orange-50 text-orange-700">📅 ${formatThaiDate(o.deliveryDate)}</span>` : ''}
                ${o.completedLot ? `<span class="text-[11px] px-2 py-0.5 rounded-full font-medium bg-blue-50 text-blue-700">📦 ${escapeHtml(o.completedLot)}</span>` : ''}
                <span class="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">⏳ เหลือ ${daysLeft} วัน</span>
              </div>
              <p class="font-semibold text-sm mt-1">${escapeHtml(o.customerName)} ${o.firstName ? `(${escapeHtml(o.firstName)})` : ''} · ${escapeHtml(o.room)}</p>
              <p class="text-xs text-slate-500">💬 ${escapeHtml(o.contact)} · 🕒 สั่งเมื่อ ${timeStr}</p>
            </div>
            <div class="text-right">
              <span class="font-bold text-lg text-slate-900">฿${Number(o.total || 0).toLocaleString()}</span>
              ${o.discount > 0 ? `<p class="text-[11px] text-emerald-700">โค้ด ${escapeHtml(o.couponCode)} (-฿${o.discount})</p>` : ''}
              ${o.stampDiscount > 0 ? `<p class="text-[11px] text-amber-700">แลกแต้ม (-฿${o.stampDiscount})</p>` : ''}
            </div>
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
    syncMonthlyLeaderboard();
  },

  // ถังขยะ: ย้ายลง / กู้คืน / ลบถาวร
  async moveOrderToTrash(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    const warn = (o.status === 'pending' || o.status === 'confirmed')
      ? '\n\n⚠️ หมายเหตุ: การย้ายลงถังขยะจะไม่คืนสต็อกอัตโนมัติ (หากเป็นบิลปลอมที่ต้องการคืนสต็อก กรุณากด "ยกเลิก & คืนสต็อก" ก่อนแล้วค่อยลบนะครับ)'
      : '';
    if (!confirm(`ย้ายออเดอร์ ${o.orderCode} ลงถังขยะ? (เก็บไว้ 30 วันก่อนลบถาวรอัตโนมัติ)${warn}`)) return;
    await updateDoc(doc(db, 'orders', orderId), { isTrashed: true, trashedAtMs: Date.now() });
    syncMonthlyLeaderboard();
  },

  async restoreOrder(orderId) {
    await updateDoc(doc(db, 'orders', orderId), { isTrashed: false, trashedAtMs: null });
    syncMonthlyLeaderboard();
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

  // อัปเดตสถานะบิล, แจกแต้มสะสม, ดูสลิป, ยกเลิก & คืนสต็อก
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
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    const payload = { status };

    // บวกแต้มสะสมให้ลูกค้าเมื่อยืนยันสลิปครั้งแรก
    if ((status === 'confirmed' || status === 'delivered') && o.userId && Number(o.stampsAwarded || 0) === 0) {
      const earned = calculateEarnedStamps(o.total);
      if (earned > 0) {
        try {
          await updateDoc(doc(db, 'users', o.userId), { stamps: increment(earned) });
          payload.stampsAwarded = earned;
        } catch {}
      }
    }

    if (status === 'delivered') {
      payload.completedAtMs = Date.now();
      payload.packed = true;
    }
    await updateDoc(doc(db, 'orders', orderId), payload);
    syncMonthlyLeaderboard();
  },

  async cancelOrder(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o || o.status === 'cancelled') return;
    const usedStamps = Number(o.stampsUsed || 0);
    const awardedStamps = Number(o.stampsAwarded || 0);
    const stampMsg = (usedStamps > 0 || awardedStamps > 0) ? ' + ปรับคืนแต้มสะสม' : '';
    if (!confirm(`ยืนยันยกเลิกออเดอร์ ${o.orderCode} และคืนสต็อก + โควตารายวัน${stampMsg}ทั้งหมด?`)) return;

    await updateDoc(doc(db, 'orders', orderId), {
      status: 'cancelled',
      needsReschedule: false,
      stampsAwarded: 0
    });

    for (const it of (o.items || [])) {
      try { await updateDoc(doc(db, 'products', it.productId), { stock: increment(it.qty) }); } catch {}
    }

    if (o.userId && (usedStamps > 0 || awardedStamps > 0)) {
      const userRef = doc(db, 'users', o.userId);
      try {
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(userRef);
          if (!snap.exists()) return;
          const cur = Number(snap.data().stamps || 0);
          const next = Math.max(0, cur + usedStamps - awardedStamps);
          tx.update(userRef, { stamps: next });
        });
      } catch {}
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

    syncMonthlyLeaderboard();
  }
};