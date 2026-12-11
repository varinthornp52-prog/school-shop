import {
  doc, setDoc, updateDoc, deleteDoc, runTransaction, serverTimestamp, increment
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./config.js";
import { escapeHtml } from "./utils.js";
import { formatThaiDate } from "./calendar.js";
import {
  state,
  statusMap,
  refundStatusMap,
  RETENTION_MS,
  getDaysRemaining,
  roundMoney,
  calculateEarnedStamps,
  renderProductThumb,
  renderAllCalendars
} from "./state.js";
import { syncMonthlyLeaderboard } from "./engagement.js";

function findProductForItem(it) {
  return state.products.find(p => p.id === it.productId || p.name === it.name)
    || (state.preorderProducts || []).find(p => p.id === it.productId || p.name === it.name);
}

function renderOrderItemsVisualGrid(items) {
  if (!Array.isArray(items) || !items.length) return '';
  return `
    <div class="grid grid-cols-3 sm:grid-cols-4 gap-2 pt-1">
      ${items.map(it => {
        const p = findProductForItem(it);
        const lineTotal = roundMoney(Number(it.price || 0) * Number(it.qty || 0));
        return `
          <div class="bg-slate-50 border border-slate-200 rounded-xl p-2 flex flex-col items-center text-center gap-1 relative">
            <span class="absolute top-1 right-1 bg-orange-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full shadow-sm">x${it.qty}</span>
            <div class="w-14 h-14 rounded-lg bg-white border border-slate-100 overflow-hidden flex items-center justify-center text-2xl">
              ${p ? renderProductThumb(p) : '📦'}
            </div>
            <p class="text-[11px] font-semibold text-slate-800 line-clamp-2 leading-tight">${escapeHtml(it.name)}</p>
            <p class="text-[10px] text-slate-500">฿${lineTotal.toLocaleString()}</p>
          </div>`;
      }).join('')}
    </div>`;
}

export function autoPurgeExpiredOrders() {
  if (!state.isAdmin) return;
  const now = Date.now();
  state.orders.forEach(o => {
    if (state.purgedIds.has(o.id)) return;
    const refMs = o.isTrashed
      ? (o.trashedAt?.toMillis?.() || o.createdAt?.toMillis?.())
      : (o.status === 'delivered' ? (o.deliveredAt?.toMillis?.() || o.createdAt?.toMillis?.()) : null);
    if (refMs && (now - refMs >= RETENTION_MS)) {
      state.purgedIds.add(o.id);
      deleteDoc(doc(db, 'orders', o.id)).catch(() => {});
    }
  });
}

export function renderPickingList() {
  const box = document.getElementById('admin-tab-picking');
  if (!box) return;

  const activeOrders = state.orders.filter(o =>
    !o.isTrashed && !o.needsReschedule && (o.status === 'pending' || o.status === 'confirmed')
  );

  if (!activeOrders.length) {
    box.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ยังไม่มีออเดอร์ที่ต้องจัดของในตอนนี้ครับ 🎉</div>';
    return;
  }

  const summaryMap = {};
  activeOrders.forEach(o => {
    (o.items || []).forEach(it => {
      const key = it.productId || it.name;
      if (!summaryMap[key]) summaryMap[key] = { name: it.name, productId: it.productId, qty: 0 };
      summaryMap[key].qty += Number(it.qty || 0);
    });
  });
  const summaryItems = Object.values(summaryMap).sort((a, b) => b.qty - a.qty);

  const summaryHtml = `
    <div class="bg-white rounded-2xl border p-4 space-y-3">
      <div class="flex items-center justify-between flex-wrap gap-2">
        <h3 class="font-bold text-sm text-slate-900">📋 สรุปของที่ต้องเตรียมทั้งหมด (${activeOrders.length} ถุง)</h3>
        <div class="flex items-center gap-2">
          <button type="button" onclick="app.exportPreorderOrdersImage()" class="text-xs px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold">
            🖼️ พิมพ์ใบสรุปรับหิ้ว (รูปภาพ)
          </button>
          <span class="text-xs font-semibold text-orange-600">${summaryItems.reduce((s, x) => s + x.qty, 0)} ชิ้นรวม</span>
        </div>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
        ${summaryItems.map(it => {
          const p = findProductForItem(it);
          return `
            <div class="flex items-center gap-2 bg-slate-50 border rounded-xl p-2 text-xs">
              <div class="w-9 h-9 rounded-lg bg-white border overflow-hidden flex items-center justify-center text-lg shrink-0">
                ${p ? renderProductThumb(p) : '📦'}
              </div>
              <div class="min-w-0 flex-1">
                <p class="font-semibold text-slate-800 truncate">${escapeHtml(it.name)}</p>
                <p class="text-[11px] font-bold text-orange-600">รวม ${it.qty} ชิ้น</p>
              </div>
            </div>`;
        }).join('')}
      </div>
    </div>`;

  const bagsHtml = activeOrders.map(o => {
    const items = o.items || [];
    const checks = state.pickingItemChecks[o.id] || {};
    const checkedCount = items.filter((_, idx) => !!checks[idx]).length;
    const allChecked = items.length > 0 && checkedCount === items.length;
    const st = statusMap[o.status] || statusMap.pending;

    return `
      <div class="bg-white rounded-2xl border p-4 space-y-2.5 ${o.packed ? 'border-emerald-300 bg-emerald-50/30' : ''}">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-bold text-sm text-slate-900">🛍️ ${escapeHtml(o.customerName)} (${escapeHtml(o.room || '-')})</span>
              ${o.isPreorder ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">⭐ รับหิ้ว</span>' : ''}
              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">${escapeHtml(o.orderCode)}</span>
              <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full ${st.cls}">${st.label}</span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              📅 นัดรับ: <strong>${o.deliveryDate ? formatThaiDate(o.deliveryDate) : '-'}</strong>
              ${o.phone ? ` · 📞 ${escapeHtml(o.phone)}` : ''}
              · ติ๊กแล้ว <strong>${checkedCount}/${items.length}</strong> รายการ
            </p>
            ${o.note ? `<p class="text-xs text-amber-700 mt-0.5">📝 ${escapeHtml(o.note)}</p>` : ''}
          </div>
          <button type="button" onclick="app.togglePacked('${o.id}')"
            class="shrink-0 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${o.packed ? 'bg-emerald-600 text-white' : (allChecked ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-700')}">
            ${o.packed ? '✅ แพ็กเสร็จแล้ว' : '⬜ ทำเครื่องหมายแพ็กเสร็จ'}
          </button>
        </div>

        <div class="space-y-1.5 pt-1 border-t border-slate-100">
          ${items.map((it, idx) => {
            const p = findProductForItem(it);
            const isChecked = !!checks[idx];
            return `
              <label class="flex items-center justify-between gap-2 p-2 rounded-xl border cursor-pointer transition ${isChecked ? 'bg-emerald-50/60 border-emerald-200' : 'bg-slate-50 border-slate-200 hover:bg-white'}">
                <div class="flex items-center gap-2.5 min-w-0">
                  <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="app.togglePickingItemCheck('${o.id}', ${idx})" class="w-4 h-4 accent-emerald-600 shrink-0">
                  <div class="w-9 h-9 rounded-lg bg-white border overflow-hidden flex items-center justify-center text-lg shrink-0">
                    ${p ? renderProductThumb(p) : '📦'}
                  </div>
                  <span class="text-xs font-medium truncate ${isChecked ? 'line-through text-slate-400' : 'text-slate-800'}">${escapeHtml(it.name)}</span>
                </div>
                <span class="text-xs font-bold px-2 py-0.5 rounded-lg shrink-0 ${isChecked ? 'bg-emerald-100 text-emerald-700' : 'bg-orange-100 text-orange-700'}">x ${it.qty}</span>
              </label>`;
          }).join('')}
        </div>
      </div>`;
  }).join('');

  box.innerHTML = summaryHtml + bagsHtml;
}

export function renderAdminTrash() {
  const box = document.getElementById('admin-trash-list');
  const sumEl = document.getElementById('admin-trash-summary');
  if (!box) return;

  const trashed = state.orders.filter(o => o.isTrashed);
  if (sumEl) sumEl.textContent = `มี ${trashed.length} รายการในถังขยะ (เก็บไว้ 30 วันก่อนลบถาวรอัตโนมัติ)`;

  if (!trashed.length) {
    box.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ถังขยะว่างเปล่าครับ</div>';
    return;
  }

  box.innerHTML = trashed.map(o => {
    const rem = getDaysRemaining(o.trashedAt?.toMillis?.() || o.createdAt?.toMillis?.());
    return `
      <div class="bg-white rounded-2xl border p-3.5 flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0">
          <p class="font-bold text-sm text-slate-800">${escapeHtml(o.orderCode)} · ${escapeHtml(o.customerName)} (${escapeHtml(o.room || '-')})</p>
          <p class="text-xs text-slate-500">ยอด ฿${Number(o.total || 0).toLocaleString()} · ลบถาวรในอีก ${rem} วัน</p>
        </div>
        <div class="flex gap-1.5 shrink-0">
          <button onclick="app.restoreOrderFromTrash('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-blue-50 text-blue-700 hover:bg-blue-100 font-medium">กู้คืน</button>
          <button onclick="app.deleteOrderPermanently('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-100 font-medium">ลบถาวร</button>
        </div>
      </div>`;
  }).join('');
}

export const adminOrderActions = {
  togglePickingItemCheck(orderId, itemIdx) {
    if (!state.pickingItemChecks[orderId]) state.pickingItemChecks[orderId] = {};
    state.pickingItemChecks[orderId][itemIdx] = !state.pickingItemChecks[orderId][itemIdx];
    renderPickingList();
  },

  async togglePacked(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    await updateDoc(doc(db, 'orders', orderId), { packed: !o.packed });
  },

  setOrderFilter(f) {
    state.orderFilter = f;
    this.renderAdminOrders();
  },

  setOrderDateFilter(dk) {
    state.orderDateFilter = dk;
    this.renderAdminOrders();
  },

  renderAdminOrders() {
    const listEl = document.getElementById('admin-orders-list');
    const sumEl = document.getElementById('admin-orders-summary');
    const filtersEl = document.getElementById('admin-orders-filters');
    const datesEl = document.getElementById('admin-orders-dates');
    const cancelBar = document.getElementById('admin-date-cancel-bar');
    const refundAlertBar = document.getElementById('admin-refund-alert-bar');
    const tabRefundBadge = document.getElementById('tab-orders-refund-badge');
    if (!listEl) return;

    const activeAll = state.orders.filter(o => !o.isTrashed && o.status !== 'delivered');
    const refundPendingCount = activeAll.filter(o => o.refundStatus === 'requested' || o.refundStatus === 'need_info').length;
    const preorderCount = activeAll.filter(o => o.isPreorder && o.status !== 'cancelled').length;

    if (tabRefundBadge) {
      tabRefundBadge.textContent = refundPendingCount;
      tabRefundBadge.classList.toggle('hidden', refundPendingCount === 0);
    }
    if (refundAlertBar) {
      refundAlertBar.classList.toggle('hidden', refundPendingCount === 0);
      const txt = document.getElementById('admin-refund-alert-text');
      if (txt) txt.textContent = `💸 มี ${refundPendingCount} รายการรอคืนเงินให้ลูกค้า`;
    }

    const filterDefs = [
      ['all', `ทั้งหมด (${activeAll.length})`],
      ['preorder', `⭐ รับหิ้ว (${preorderCount})`],
      ['pending', `รอตรวจสลิป (${activeAll.filter(o => o.status === 'pending').length})`],
      ['confirmed', `ยืนยันแล้ว (${activeAll.filter(o => o.status === 'confirmed').length})`],
      ['refund_pending', `💸 รอคืนเงิน (${refundPendingCount})`],
      ['cancelled', `ยกเลิกแล้ว (${activeAll.filter(o => o.status === 'cancelled').length})`]
    ];
    if (filtersEl) {
      filtersEl.innerHTML = filterDefs.map(([k, lbl]) => `
        <button onclick="app.setOrderFilter('${k}')" class="px-3 py-1.5 rounded-full text-xs font-medium shrink-0 transition ${state.orderFilter === k ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}">${lbl}</button>
      `).join('');
    }

    const dateSet = [...new Set(activeAll.map(o => o.deliveryDate).filter(Boolean))].sort();
    if (state.orderDateFilter !== 'all' && !dateSet.includes(state.orderDateFilter)) {
      state.orderDateFilter = 'all';
    }
    if (datesEl) {
      datesEl.innerHTML = [
        `<button onclick="app.setOrderDateFilter('all')" class="px-3 py-1 rounded-full text-[11px] font-medium shrink-0 ${state.orderDateFilter === 'all' ? 'bg-orange-500 text-white' : 'bg-orange-50 text-orange-700'}">ทุกวันส่ง</button>`,
        ...dateSet.map(dk => {
          const cnt = activeAll.filter(o => o.deliveryDate === dk && (o.status === 'pending' || o.status === 'confirmed')).length;
          return `<button onclick="app.setOrderDateFilter('${dk}')" class="px-3 py-1 rounded-full text-[11px] font-medium shrink-0 ${state.orderDateFilter === dk ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-600'}">${formatThaiDate(dk)} (${cnt})</button>`;
        })
      ].join('');
    }

    if (cancelBar) {
      const showCancelDate = state.orderDateFilter !== 'all';
      cancelBar.classList.toggle('hidden', !showCancelDate);
      if (showCancelDate) {
        const cnt = activeAll.filter(o => o.deliveryDate === state.orderDateFilter && (o.status === 'pending' || o.status === 'confirmed')).length;
        document.getElementById('admin-date-cancel-text').textContent = `📅 วัน ${formatThaiDate(state.orderDateFilter)} มี ${cnt} บิลที่รอรับของ`;
      }
    }

    const kw = (document.getElementById('admin-orders-search')?.value || '').trim().toLowerCase();
    const filtered = activeAll.filter(o => {
      if (state.orderFilter === 'preorder' && !o.isPreorder) return false;
      if (state.orderFilter === 'pending' && o.status !== 'pending') return false;
      if (state.orderFilter === 'confirmed' && o.status !== 'confirmed') return false;
      if (state.orderFilter === 'cancelled' && o.status !== 'cancelled') return false;
      if (state.orderFilter === 'refund_pending' && o.refundStatus !== 'requested' && o.refundStatus !== 'need_info') return false;
      if (state.orderDateFilter !== 'all' && o.deliveryDate !== state.orderDateFilter) return false;
      if (kw) {
        const match =
          (o.orderCode || '').toLowerCase().includes(kw) ||
          (o.customerName || '').toLowerCase().includes(kw) ||
          (o.room || '').toLowerCase().includes(kw) ||
          (o.phone || '').toLowerCase().includes(kw);
        if (!match) return false;
      }
      return true;
    });

    if (sumEl) sumEl.textContent = `แสดง ${filtered.length} จาก ${activeAll.length} บิลที่ยังไม่ปิดงาน`;

    if (!filtered.length) {
      listEl.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ไม่พบออเดอร์ในเงื่อนไขนี้ครับ</div>';
      return;
    }

    const legacyMap = {
      preorder_pending: { label: '⏳ จองเก่า (แจ้งลูกค้าให้สั่งใหม่แล้ว)', cls: 'bg-amber-100 text-amber-800' },
      preorder_approved: { label: '⏳ จองเก่า (แจ้งลูกค้าให้สั่งใหม่แล้ว)', cls: 'bg-amber-100 text-amber-800' }
    };

    listEl.innerHTML = filtered.map(o => {
      const st = legacyMap[o.status] || statusMap[o.status] || statusMap.pending;
      const rf = o.refundStatus && o.refundStatus !== 'none' ? refundStatusMap[o.refundStatus] : null;
      return `
        <div class="bg-white rounded-2xl border p-4 space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="font-bold text-sm text-slate-900">${escapeHtml(o.orderCode)}</span>
                ${o.isPreorder ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">⭐ รับหิ้ว</span>' : ''}
                <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full ${st.cls}">${st.label}</span>
                ${rf ? `<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full ${rf.cls}">${rf.label}</span>` : ''}
                ${o.isExpress ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">⚡ สั่งด่วน</span>' : ''}
                ${o.needsReschedule ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">รอเลือกวันใหม่</span>' : ''}
              </div>
              <p class="text-xs text-slate-700 font-medium mt-1">
                👤 ${escapeHtml(o.customerName)} ${o.firstName ? `(${escapeHtml(o.firstName)})` : ''} · ${escapeHtml(o.room || '-')} ${o.phone ? `· 📞 ${escapeHtml(o.phone)}` : ''} ${o.contact && o.contact !== '-' ? `· ${escapeHtml(o.contact)}` : ''}
              </p>
              <p class="text-xs text-slate-500 mt-0.5">
                📅 นัดรับ: <strong>${o.deliveryDate ? formatThaiDate(o.deliveryDate) : '-'}</strong>
                · ยอดสุทธิ <strong class="text-orange-600 text-sm">฿${Number(o.total || 0).toLocaleString()}</strong>
                ${o.capacityUsed ? `· 📦 ${o.capacityUsed} หน่วย` : ''}
              </p>
              ${o.note ? `<p class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 mt-1">📝 ${escapeHtml(o.note)}</p>` : ''}
            </div>
            <div class="flex flex-col gap-1 shrink-0">
              ${o.slipData ? `<button onclick="app.viewSlip('${o.id}')" class="text-xs px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold">🖼️ ดูสลิป</button>` : ''}
              ${o.refundSlipData ? `<button onclick="app.viewRefundSlip('${o.id}')" class="text-[11px] px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-700 font-medium">สลิปคืนเงิน</button>` : ''}
            </div>
          </div>

          ${renderOrderItemsVisualGrid(o.items)}

          <div class="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            ${o.status === 'pending' ? `<button onclick="app.updateOrderStatus('${o.id}', 'confirmed')" class="text-xs px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold">✅ ยืนยันสลิป</button>` : ''}
            ${o.status === 'confirmed' ? `<button onclick="app.updateOrderStatus('${o.id}', 'delivered')" class="text-xs px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold">📦 ส่งมอบแล้ว</button>` : ''}
            ${o.refundStatus === 'requested' ? `<button onclick="app.openAdminRefundModal('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold">💸 โอนเงินคืน</button>` : ''}
            ${o.status !== 'cancelled' ? `<button onclick="app.openAdminCancelChoiceModal('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 font-medium">❌ ยกเลิก</button>` : ''}
            <button onclick="app.moveOrderToTrash('${o.id}')" class="ml-auto text-xs px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600">🗑️ ถังขยะ</button>
          </div>
        </div>`;
    }).join('');
  },

  renderAdminCompleted() {
    const listEl = document.getElementById('admin-completed-list');
    const sumEl = document.getElementById('admin-completed-summary');
    if (!listEl) return;

    const kw = (document.getElementById('admin-completed-search')?.value || '').trim().toLowerCase();
    const list = state.orders.filter(o => {
      if (o.isTrashed || o.status !== 'delivered') return false;
      if (!kw) return true;
      return (o.orderCode || '').toLowerCase().includes(kw) ||
        (o.customerName || '').toLowerCase().includes(kw) ||
        (o.room || '').toLowerCase().includes(kw);
    });

    if (sumEl) sumEl.textContent = `สำเร็จแล้ว ${list.length} บิล (เก็บไว้ 30 วันก่อนรีเซ็ตอัตโนมัติ)`;
    if (!list.length) {
      listEl.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ยังไม่มีรายการที่ส่งมอบสำเร็จครับ</div>';
      return;
    }

    listEl.innerHTML = list.map(o => {
      const rem = getDaysRemaining(o.deliveredAt?.toMillis?.() || o.createdAt?.toMillis?.());
      return `
        <div class="bg-white rounded-2xl border p-3.5 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div>
              <p class="font-bold text-sm text-slate-900">${escapeHtml(o.orderCode)} · ${escapeHtml(o.customerName)} (${escapeHtml(o.room || '-')})</p>
              <p class="text-xs text-slate-500">ยอด ฿${Number(o.total || 0).toLocaleString()} · ล้างประวัติในอีก ${rem} วัน</p>
            </div>
            <button onclick="app.moveOrderToTrash('${o.id}')" class="text-xs px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 shrink-0">🗑️ ลบ</button>
          </div>
          ${renderOrderItemsVisualGrid(o.items)}
        </div>`;
    }).join('');
  },

  async updateOrderStatus(orderId, nextStatus) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    let itemsToCount = null;
    try {
      await runTransaction(db, async (tx) => {
        const oRef = doc(db, 'orders', orderId);
        const oSnap = await tx.get(oRef);
        if (!oSnap.exists()) return;
        const data = oSnap.data();

        const updates = { status: nextStatus };
        if (nextStatus === 'delivered') updates.deliveredAt = serverTimestamp();

        if ((nextStatus === 'confirmed' || nextStatus === 'delivered') && !data.soldCounted) {
          updates.soldCounted = true;
          itemsToCount = Array.isArray(data.items) ? data.items : [];
        }

        if ((nextStatus === 'confirmed' || nextStatus === 'delivered') && !data.isExpress && data.userId && !data.stampsAwarded) {
          const earn = calculateEarnedStamps(data.total);
          if (earn > 0) {
            const uRef = doc(db, 'users', data.userId);
            const uSnap = await tx.get(uRef);
            if (uSnap.exists()) {
              tx.update(uRef, { stamps: Number(uSnap.data().stamps || 0) + earn });
              updates.stampsAwarded = earn;
            }
          }
        }
        tx.update(oRef, updates);
      });

      if (itemsToCount && itemsToCount.length && !o.isPreorder) {
        for (const it of itemsToCount) {
          if (it.productId && Number(it.qty) > 0) {
            updateDoc(doc(db, 'products', it.productId), { soldCount: increment(Number(it.qty)) }).catch(() => {});
          }
        }
      }

      if (nextStatus === 'confirmed' || nextStatus === 'delivered') {
        syncMonthlyLeaderboard().catch(() => {});
      }
    } catch (err) {
      alert('อัปเดตสถานะไม่สำเร็จ: ' + err.message);
    }
  },

  async toggleAdminDeliveryDate(dateKey) {
    const closed = new Set(state.settings.closedDeliveryDates || []);
    if (closed.has(dateKey)) closed.delete(dateKey);
    else closed.add(dateKey);
    await setDoc(doc(db, 'settings', 'shop'), { closedDeliveryDates: [...closed] }, { merge: true });
    renderAllCalendars();
  },

  async cancelSelectedDeliveryDate() {
    const dk = state.orderDateFilter;
    if (!dk || dk === 'all') return;
    const affected = state.orders.filter(o =>
      !o.isTrashed && o.deliveryDate === dk && (o.status === 'pending' || o.status === 'confirmed')
    );
    if (!confirm(`งดจัดส่งวัน ${formatThaiDate(dk)}?\nระบบจะปิดวันนี้บนปฏิทินและแจ้งให้ลูกค้าทั้ง ${affected.length} บิลกดเลือกวันรับของใหม่`)) return;

    const closed = new Set(state.settings.closedDeliveryDates || []);
    closed.add(dk);
    await setDoc(doc(db, 'settings', 'shop'), { closedDeliveryDates: [...closed] }, { merge: true });
    for (const o of affected) {
      await updateDoc(doc(db, 'orders', o.id), { needsReschedule: true });
    }
    alert(`งดจัดส่งวัน ${formatThaiDate(dk)} เรียบร้อยแล้วครับ`);
  },

  async moveOrderToTrash(orderId) {
    await updateDoc(doc(db, 'orders', orderId), { isTrashed: true, trashedAt: serverTimestamp() });
  },

  async restoreOrderFromTrash(orderId) {
    await updateDoc(doc(db, 'orders', orderId), { isTrashed: false });
  },

  async deleteOrderPermanently(orderId) {
    if (confirm('ลบออเดอร์นี้ถาวร? (ไม่สามารถกู้คืนได้)')) {
      await deleteDoc(doc(db, 'orders', orderId));
    }
  },

  async clearAllCompleted() {
    const list = state.orders.filter(o => !o.isTrashed && o.status === 'delivered');
    if (!list.length || !confirm(`ย้ายรายการที่สำเร็จแล้วทั้งหมด ${list.length} บิลไปถังขยะ?`)) return;
    for (const o of list) {
      await updateDoc(doc(db, 'orders', o.id), { isTrashed: true, trashedAt: serverTimestamp() });
    }
  },

  async emptyTrash() {
    const list = state.orders.filter(o => o.isTrashed);
    if (!list.length || !confirm(`ลบถาวรทั้งหมด ${list.length} รายการในถังขยะ?`)) return;
    for (const o of list) {
      await deleteDoc(doc(db, 'orders', o.id));
    }
  }
};