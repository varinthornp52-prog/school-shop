import {
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection, doc, addDoc, setDoc, updateDoc, deleteDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db, ADMIN_UID } from "./config.js";
import { escapeHtml, compressImage, sendDiscordNotification } from "./utils.js";
import {
  state,
  reqStatusMap,
  getProductCapacity,
  roundMoney,
  getOrderDateKey,
  dateKeyDiffDays,
  renderAvatarContent,
  getBadgeStyle,
  renderProductThumb,
  updateCartBar,
  updateLiveAvailabilityUI,
  renderAllCalendars
} from "./state.js";
import { renderAdminTrash } from "./admin-orders.js";
import { renderStampWidgets, syncMonthlyLeaderboard } from "./engagement.js";
import { updateMemberHeaderUI } from "./member.js";
import { openImageCropper } from "./cropper.js";
import { applyShopTheme } from "./themes.js";
import { isFlashSaleActive } from "./growth.js";

state.selectedStockIds = state.selectedStockIds || new Set();
state.adminStockViewMode = state.adminStockViewMode || 'list';
state.adminStockCatFilter = state.adminStockCatFilter || 'all';
state.adminMemberRoleFilter = state.adminMemberRoleFilter || 'all';
state.adminMemberGradeFilter = state.adminMemberGradeFilter || 'all';
state.adImageDraft = undefined;

function toDatetimeLocalValue(ms) {
  if (!ms || Number(ms) <= 0) return '';
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function applyAdSettingsToUI() {
  const cfg = state.adConfig || { enabled: false, imageData: '' };
  const chk = document.getElementById('set-ad-enabled');
  if (chk) chk.checked = !!cfg.enabled;
  const prev = document.getElementById('set-ad-preview');
  const remBtn = document.getElementById('set-ad-remove-btn');
  const imgSrc = state.adImageDraft !== undefined ? state.adImageDraft : cfg.imageData;
  if (prev) {
    if (imgSrc && imgSrc.startsWith('data:image/')) {
      prev.innerHTML = `<img src="${imgSrc}" class="w-full h-full object-contain bg-white" alt="">`;
      remBtn?.classList.remove('hidden');
    } else {
      prev.innerHTML = '🖼️';
      remBtn?.classList.add('hidden');
    }
  }
}

export function populateFreeGiftProductSelect() {
  const optionsHtml = state.products.map(p => `<option value="${p.id}">${escapeHtml(p.name)} (฿${p.price} · เหลือ ${p.stock})</option>`).join('');

  const sel = document.getElementById('set-freegift-product');
  if (sel) {
    sel.innerHTML = '<option value="">-- ยังไม่เลือกสินค้าของแถม --</option>' + optionsHtml;
    sel.value = state.settings.freeGiftProductId || '';
  }

  const comboSel = document.getElementById('set-combopromo-product');
  if (comboSel) {
    comboSel.innerHTML = '<option value="">-- เลือกสินค้าหลัก (สินค้า A) --</option>' + optionsHtml;
    comboSel.value = state.settings.comboPromoProductId || '';
  }
}

export function applySettingsToUI() {
  const s = state.settings;
  const stampEnabled = s.stampEnabled !== false;
  const themeId = s.theme || 'default';

  document.title = s.shopName;
  document.getElementById('header-shop-name').textContent = s.shopName;
  document.getElementById('header-cutoff-note').textContent = s.cutoffNote || '';
  document.getElementById('storefront-pickup-text').textContent = s.pickupLocation || 'ห้อง ม.5/1';
  document.getElementById('checkout-pickup-text').textContent = s.pickupLocation || 'ห้อง ม.5/1';
  document.getElementById('success-pickup-note').textContent =
    `มารับของตามวันที่เลือกที่ ${s.pickupLocation || 'ห้อง ม.5/1'} ได้เลยครับ เช็กสถานะได้ที่แท็บ "ออเดอร์"`;

  const annText = (s.announcementText || '').trim();
  const annBar = document.getElementById('announcement-bar');
  const annTextEl = document.getElementById('announcement-text');
  if (annBar && annTextEl) {
    annTextEl.textContent = annText;
    annBar.classList.toggle('hidden', !annText);
  }
  const annInput = document.getElementById('set-announcement-text');
  if (annInput) annInput.value = annText;

  const stampCardEl = document.getElementById('store-stamp-card');
  if (stampCardEl) stampCardEl.classList.toggle('hidden', !stampEnabled);

  const budgetBtn = document.getElementById('budget-open-btn');
  if (budgetBtn) budgetBtn.classList.toggle('hidden', s.budgetRandomizerEnabled === false);

  const themeSelect = document.getElementById('set-shop-theme');
  if (themeSelect) themeSelect.value = themeId;
  applyShopTheme(themeId);
  updateMemberHeaderUI();

  document.getElementById('set-shop-name').value = s.shopName || '';
  document.getElementById('set-pickup-location').value = s.pickupLocation || '';
  document.getElementById('set-invite-code').value = s.inviteCode || '';
  document.getElementById('set-promptpay-id').value = s.promptpayId || '';
  document.getElementById('set-promptpay-name').value = s.promptpayName || '';
  document.getElementById('set-cutoff-note').value = s.cutoffNote || '';
  document.getElementById('set-is-open').checked = !!s.isOpen;

  const budgetChk = document.getElementById('set-budget-enabled');
  if (budgetChk) budgetChk.checked = s.budgetRandomizerEnabled !== false;

  const mbChk = document.getElementById('set-multibuy-enabled');
  if (mbChk) mbChk.checked = !!s.multiBuyEnabled;
  const mbQty = document.getElementById('set-multibuy-qty');
  if (mbQty) mbQty.value = Math.max(2, Number(s.multiBuyMinQty || 3));
  const mbDisc = document.getElementById('set-multibuy-discount');
  if (mbDisc) mbDisc.value = Math.max(0.01, roundMoney(s.multiBuyDiscount || 2));
  const mbMinItem = document.getElementById('set-multibuy-min-item');
  if (mbMinItem) mbMinItem.value = Math.max(0, roundMoney(s.multiBuyMinItemPrice || 0));
  const mbMinSpend = document.getElementById('set-multibuy-min-spend');
  if (mbMinSpend) mbMinSpend.value = Math.max(0, roundMoney(s.multiBuyMinSpend || 0));

  const cbChk = document.getElementById('set-combopromo-enabled');
  if (cbChk) cbChk.checked = !!s.comboPromoEnabled;
  const cbMin = document.getElementById('set-combopromo-min');
  if (cbMin) cbMin.value = Math.max(0, roundMoney(s.comboPromoMinSpend || 20));
  const cbDisc = document.getElementById('set-combopromo-discount');
  if (cbDisc) cbDisc.value = Math.max(0.01, roundMoney(s.comboPromoDiscount || 5));

  const fgChk = document.getElementById('set-freegift-enabled');
  if (fgChk) fgChk.checked = !!s.freeGiftEnabled;
  const fgMin = document.getElementById('set-freegift-min');
  if (fgMin) fgMin.value = Math.max(1, roundMoney(s.freeGiftMinSpend || 30));
  populateFreeGiftProductSelect();

  const addonMax = document.getElementById('set-addon-max');
  if (addonMax) addonMax.value = Math.max(0, roundMoney(s.addonMaxPrice ?? 10));

  const refChk = document.getElementById('set-referral-enabled');
  if (refChk) refChk.checked = s.referralEnabled !== false;
  const refBonus = document.getElementById('set-referral-bonus');
  if (refBonus) refBonus.value = Math.max(1, Number(s.referralBonusStamps || 2));
  const refMax = document.getElementById('set-referral-max');
  if (refMax) refMax.value = Math.max(1, Number(s.referralMaxPerUser || 5));

  document.getElementById('set-stamp-enabled').checked = stampEnabled;
  document.getElementById('set-stamp-baht').value = Math.max(0.01, roundMoney(s.stampBahtPerPoint || 20));
  document.getElementById('set-stamp-target').value = Math.max(1, Number(s.stampRedeemTarget || 10));
  document.getElementById('set-stamp-discount').value = Math.max(0.01, roundMoney(s.stampRedeemDiscount || 15));
  const welcomeEl = document.getElementById('set-welcome-stamps');
  if (welcomeEl) welcomeEl.value = Math.max(0, Number(s.welcomeStamps || 0));

  document.getElementById('set-auto-cutoff').checked = !!s.autoCutoffEnabled;
  document.getElementById('set-open-time').value = s.openTime || '06:00';
  document.getElementById('set-cutoff-time').value = s.cutoffTime || '21:00';
  document.getElementById('set-daily-order-cap').value = Number(s.dailyOrderCap || 0);
  const capEl = document.getElementById('set-daily-capacity-cap');
  if (capEl) capEl.value = Number(s.dailyCapacityCap ?? 250);

  updateLiveAvailabilityUI(true);
  renderAllCalendars();
  renderStampWidgets();
}

export function renderAdminMacroCategories() {
  const macros = state.settings.macroCategories || ['อาหารและขนม', 'ของใช้ส่วนตัว', 'เครื่องเขียน', 'อาหารสัตว์', 'อื่นๆ'];
  const listEl = document.getElementById('admin-macro-list');
  if (listEl) {
    listEl.innerHTML = macros.map((m, idx) => {
      const count = state.products.filter(p => (p.macroCategory || 'อาหารและขนม') === m).length;
      return `
        <div class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-50 border border-orange-200 text-xs">
          <span class="font-semibold text-orange-900">${escapeHtml(m)}</span>
          <span class="text-[11px] text-orange-600">(${count})</span>
          <button type="button" onclick="app.renameMacroCategory(${idx})" title="เปลี่ยนชื่อหมวดใหญ่" class="ml-1 text-blue-600 hover:text-blue-800">✏️</button>
          <button type="button" onclick="app.deleteMacroCategory(${idx})" title="ลบหมวดใหญ่" class="text-rose-500 hover:text-rose-700 font-bold">✕</button>
        </div>`;
    }).join('');
  }

  const selectEl = document.getElementById('prod-macro-category');
  if (selectEl) {
    const currentVal = selectEl.value;
    const optionMacros = [...macros];
    if (currentVal && !optionMacros.includes(currentVal)) optionMacros.push(currentVal);
    selectEl.innerHTML = optionMacros.map(m => `<option value="${escapeHtml(m)}">🗂️ ${escapeHtml(m)}</option>`).join('');
    if (currentVal && optionMacros.includes(currentVal)) selectEl.value = currentVal;
  }
}

export function renderAdminCategories() {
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

  // อัปเดตตัวกรองหมวดหมู่ในหน้าสต็อก
  const stockCatFilterEl = document.getElementById('admin-stock-cat-filter');
  if (stockCatFilterEl) {
    const cur = state.adminStockCatFilter || 'all';
    const allCats = [...new Set([...cats, ...state.products.map(p => p.category).filter(Boolean)])];
    stockCatFilterEl.innerHTML = `<option value="all">📂 ทุกหมวดหมู่ (${state.products.length})</option>` +
      allCats.map(c => {
        const cnt = state.products.filter(p => p.category === c).length;
        return `<option value="${escapeHtml(c)}">${escapeHtml(c)} (${cnt})</option>`;
      }).join('');
    stockCatFilterEl.value = allCats.includes(cur) ? cur : 'all';
  }
}

export function renderAdminRequests() {
  const box = document.getElementById('admin-requests-list');
  if (!box) return;
  if (!state.requests.length) {
    box.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ยังไม่มีรายการรีเควสต์จากเพื่อนครับ</div>';
    return;
  }
  box.innerHTML = state.requests.map(r => {
    const st = reqStatusMap[r.status] || reqStatusMap.open;
    const count = Number(r.voteCount || (r.voters || []).length);
    const hasPhoto = r.photoData && typeof r.photoData === 'string' && r.photoData.startsWith('data:image/');
    const thumbHtml = hasPhoto
      ? `<button type="button" onclick="app.viewRequestImage('${r.id}')" title="กดเพื่อขยายรูปตัวอย่าง"
          class="w-16 h-16 rounded-xl border border-slate-200 bg-white overflow-hidden shrink-0 hover:ring-2 hover:ring-violet-400 transition">
          <img src="${r.photoData}" class="w-full h-full object-contain" alt="${escapeHtml(r.name)}">
        </button>`
      : '';

    return `
      <div class="bg-white rounded-2xl border p-3.5 space-y-2.5">
        <div class="flex items-start justify-between gap-2.5">
          <div class="flex items-start gap-3 min-w-0 flex-1">
            ${thumbHtml}
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-bold text-sm text-slate-900">${escapeHtml(r.name)}</span>
                <span class="text-[11px] px-2 py-0.5 rounded-full font-medium ${st.cls}">${st.label}</span>
              </div>
              ${r.note ? `<p class="text-xs text-slate-500 mt-0.5">📝 ${escapeHtml(r.note)}</p>` : ''}
              <p class="text-[11px] text-slate-400 mt-0.5">เสนอโดย ${escapeHtml(r.authorName || 'นักเรียน')} ${r.authorRoom ? `(${escapeHtml(r.authorRoom)})` : ''}</p>
            </div>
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

export function renderAdminDashboard() {
  const box = document.getElementById('admin-tab-dashboard');
  if (!box) return;

  const period = state.dashboardPeriod;
  const todayKey = state.currentDateKey;
  const nonTrashed = state.orders.filter(o => !o.isTrashed);

  const verifiedOrders = nonTrashed.filter(o => o.status === 'confirmed' || o.status === 'delivered');
  const pendingOrders = nonTrashed.filter(o => o.status === 'pending');
  const pendingSum = roundMoney(pendingOrders.reduce((s, o) => s + Number(o.total || 0), 0));

  const filtered = verifiedOrders.filter(o => {
    if (period === 'all') return true;
    const diff = dateKeyDiffDays(todayKey, getOrderDateKey(o));
    if (period === 'today') return diff === 0;
    if (period === '7d') return diff >= 0 && diff < 7;
    if (period === '30d') return diff >= 0 && diff < 30;
    return true;
  });

  const prodById = {};
  const prodByName = {};
  state.products.forEach(p => {
    prodById[p.id] = p;
    prodByName[p.name] = p;
  });

  const isMomItem = (it) => {
    const p = (it.productId && prodById[it.productId]) || prodByName[it.name];
    return !!p?.isMomShop;
  };

  let ownRevenue = 0;
  let momRevenue = 0;
  let preRevenue = 0;
  let totalCost = 0;
  let preCost = 0;
  let totalDiscount = 0;
  let ownItemsSold = 0;
  let momItemsSold = 0;
  let preItemsSold = 0;
  let missingCostCount = 0;
  const productStats = {};

  filtered.forEach(o => {
    const orderTotal = Number(o.total || 0);
    totalDiscount = roundMoney(
      totalDiscount +
      Number(o.itemBulkDiscount || 0) +
      Number(o.comboPromoDiscount || 0) +
      Number(o.multiBuyDiscount || 0) +
      Number(o.discount || 0) +
      Number(o.stampDiscount || 0)
    );

    if (o.isPreorder) {
      preRevenue = roundMoney(preRevenue + orderTotal);
      (o.items || []).forEach(it => {
        const qty = Number(it.qty || 0);
        const lineRev = roundMoney(Number(it.price || 0) * qty);
        preItemsSold += qty;
        const pid = it.productId;
        const hasCost = pid && state.productCosts[pid] !== undefined && state.productCosts[pid] !== '';
        const unitCost = hasCost ? Number(state.productCosts[pid] || 0) : 0;
        if (!hasCost) missingCostCount++;
        preCost = roundMoney(preCost + unitCost * qty);

        if (!productStats[it.name]) productStats[it.name] = { name: it.name, qty: 0, revenue: 0, isPre: true };
        productStats[it.name].qty += qty;
        productStats[it.name].revenue = roundMoney(productStats[it.name].revenue + lineRev);
      });
      return;
    }

    let orderMomGross = 0;
    (o.items || []).forEach(it => {
      const qty = Number(it.qty || 0);
      const lineRev = roundMoney(Number(it.price || 0) * qty);
      const p = (it.productId && prodById[it.productId]) || prodByName[it.name];
      const pid = it.productId || p?.id;

      if (p?.isMomShop) {
        orderMomGross = roundMoney(orderMomGross + lineRev);
        momItemsSold += qty;
      } else {
        ownItemsSold += qty;
        const hasCost = pid && state.productCosts[pid] !== undefined && state.productCosts[pid] !== '';
        const unitCost = hasCost ? Number(state.productCosts[pid] || 0) : 0;
        if (!hasCost) missingCostCount++;
        totalCost = roundMoney(totalCost + unitCost * qty);
      }

      if (!productStats[it.name]) productStats[it.name] = { name: it.name, qty: 0, revenue: 0, isMom: !!p?.isMomShop };
      productStats[it.name].qty += qty;
      productStats[it.name].revenue = roundMoney(productStats[it.name].revenue + lineRev);
    });

    const momShare = Math.min(orderMomGross, orderTotal);
    momRevenue = roundMoney(momRevenue + momShare);
    ownRevenue = roundMoney(ownRevenue + Math.max(0, orderTotal - momShare));
  });

  const profit = roundMoney(ownRevenue - totalCost);
  const marginPct = ownRevenue > 0 ? ((profit / ownRevenue) * 100).toFixed(1) : '0.0';
  const preProfit = roundMoney(preRevenue - preCost);
  const preMarginPct = preRevenue > 0 ? ((preProfit / preRevenue) * 100).toFixed(1) : '0.0';
  const topProducts = Object.values(productStats).sort((a, b) => b.qty - a.qty).slice(0, 5);
  const maxTopQty = topProducts[0]?.qty || 1;

  const last7 = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(todayKey + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - i);
    const dk = d.toISOString().slice(0, 10);
    const dayOrders = verifiedOrders.filter(o => getOrderDateKey(o) === dk);
    let dayOwnRev = 0;
    let dayMomRev = 0;
    let dayPreRev = 0;
    dayOrders.forEach(o => {
      const oTot = Number(o.total || 0);
      if (o.isPreorder) {
        dayPreRev = roundMoney(dayPreRev + oTot);
        return;
      }
      let oMom = 0;
      (o.items || []).forEach(it => {
        if (isMomItem(it)) oMom = roundMoney(oMom + Number(it.price || 0) * Number(it.qty || 0));
      });
      const mShare = Math.min(oMom, oTot);
      dayMomRev = roundMoney(dayMomRev + mShare);
      dayOwnRev = roundMoney(dayOwnRev + Math.max(0, oTot - mShare));
    });
    last7.push({ dk, label: dk.slice(5).replace('-', '/'), count: dayOrders.length, ownRev: dayOwnRev, momRev: dayMomRev, preRev: dayPreRev });
  }
  const maxOwnDayRev = Math.max(1, ...last7.map(x => x.ownRev));
  const maxMomDayRev = Math.max(1, ...last7.map(x => x.momRev));
  const maxPreDayRev = Math.max(1, ...last7.map(x => x.preRev));

  const periodBtns = [
    ['today', 'วันนี้'], ['7d', '7 วันล่าสุด'], ['30d', '30 วันล่าสุด'], ['all', 'ทั้งหมด']
  ].map(([k, lbl]) => `
    <button onclick="app.setDashboardPeriod('${k}')" class="px-3 py-1.5 rounded-full text-xs font-medium ${period === k ? 'bg-slate-900 text-white' : 'bg-white border text-slate-600'}">${lbl}</button>
  `).join('');

  box.innerHTML = `
    <div class="flex items-center justify-between flex-wrap gap-2">
      <h3 class="font-bold text-sm text-slate-900">📊 สรุปยอดขาย & กำไรสุทธิ (แยกซื้อเอง / ร้านแม่ / รับหิ้ว)</h3>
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
        💡 มีสินค้าบางรายการยังไม่ได้ใส่ <strong>"ราคาทุน"</strong> — กดไปกรอกในแท็บ <strong>🏷️ สต็อก</strong> หรือ <strong>⭐ รับหิ้ว</strong> เพื่อให้คำนวณกำไรสุทธิได้เป๊ะครับ
      </div>` : ''}

    <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
      <div class="bg-white p-3.5 rounded-2xl border">
        <p class="text-[11px] text-slate-500">รายได้สินค้าซื้อเอง</p>
        <p class="text-lg sm:text-xl font-bold text-orange-600 mt-0.5">฿${ownRevenue.toLocaleString()}</p>
        <p class="text-[10px] text-slate-400 mt-0.5">${ownItemsSold} ชิ้น · ทุน ฿${totalCost.toLocaleString()}</p>
      </div>
      <div class="bg-white p-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/30">
        <p class="text-[11px] text-emerald-700 font-medium">กำไรสุทธิ (ซื้อเอง)</p>
        <p class="text-lg sm:text-xl font-bold ${profit >= 0 ? 'text-emerald-600' : 'text-rose-600'} mt-0.5">฿${profit.toLocaleString()}</p>
        <p class="text-[10px] text-emerald-700 mt-0.5">อัตรากำไร ${marginPct}%</p>
      </div>
      <div class="bg-white p-3.5 rounded-2xl border border-pink-200 bg-pink-50/40">
        <p class="text-[11px] text-pink-700 font-medium">🏠 รายได้สินค้าร้านแม่</p>
        <p class="text-lg sm:text-xl font-bold text-pink-600 mt-0.5">฿${momRevenue.toLocaleString()}</p>
        <p class="text-[10px] text-pink-600 mt-0.5">${momItemsSold} ชิ้น (แยกไม่นับทุน)</p>
      </div>
      <div class="bg-white p-3.5 rounded-2xl border border-indigo-200 bg-indigo-50/30">
        <p class="text-[11px] text-indigo-700 font-medium">⭐ รายได้สินค้ารับหิ้ว</p>
        <p class="text-lg sm:text-xl font-bold text-indigo-600 mt-0.5">฿${preRevenue.toLocaleString()}</p>
        <p class="text-[10px] text-indigo-600 mt-0.5">${preItemsSold} ชิ้น · ทุน ฿${preCost.toLocaleString()}</p>
      </div>
      <div class="bg-white p-3.5 rounded-2xl border border-indigo-200 bg-indigo-50/50">
        <p class="text-[11px] text-indigo-800 font-medium">⭐ กำไรสุทธิรับหิ้ว</p>
        <p class="text-lg sm:text-xl font-bold ${preProfit >= 0 ? 'text-indigo-700' : 'text-rose-600'} mt-0.5">฿${preProfit.toLocaleString()}</p>
        <p class="text-[10px] text-indigo-700 mt-0.5">อัตรากำไร ${preMarginPct}%</p>
      </div>
      <div class="bg-white p-3.5 rounded-2xl border">
        <p class="text-[11px] text-slate-500">ส่วนลดที่ใช้ไปรวม</p>
        <p class="text-lg sm:text-xl font-bold text-violet-600 mt-0.5">฿${totalDiscount.toLocaleString()}</p>
        <p class="text-[10px] text-slate-400 mt-0.5">โปรพ่วง / ซื้อเหมา / โค้ด</p>
      </div>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
      <div class="bg-white p-4 rounded-2xl border space-y-2.5">
        <h4 class="font-bold text-sm">📅 รายได้ซื้อเอง (7 วัน)</h4>
        <div class="space-y-2">
          ${last7.map(d => {
            const pct = d.ownRev > 0 ? Math.max(4, Math.round((d.ownRev / maxOwnDayRev) * 100)) : 0;
            return `
              <div class="flex items-center gap-2 text-xs">
                <span class="w-11 text-slate-500 shrink-0">${d.label}</span>
                <div class="flex-1 h-4 bg-slate-100 rounded-lg overflow-hidden">
                  <div class="h-full bg-emerald-500 rounded-lg transition-all" style="width:${pct}%"></div>
                </div>
                <span class="w-16 text-right font-medium text-slate-700 shrink-0">฿${d.ownRev.toLocaleString()}</span>
              </div>`;
          }).join('')}
        </div>
      </div>

      <div class="bg-white p-4 rounded-2xl border border-pink-200 space-y-2.5">
        <h4 class="font-bold text-sm text-pink-800">🏠 รายได้ร้านแม่ (7 วัน)</h4>
        <div class="space-y-2">
          ${last7.map(d => {
            const pct = d.momRev > 0 ? Math.max(4, Math.round((d.momRev / maxMomDayRev) * 100)) : 0;
            return `
              <div class="flex items-center gap-2 text-xs">
                <span class="w-11 text-slate-500 shrink-0">${d.label}</span>
                <div class="flex-1 h-4 bg-pink-50 rounded-lg overflow-hidden">
                  <div class="h-full bg-pink-500 rounded-lg transition-all" style="width:${pct}%"></div>
                </div>
                <span class="w-16 text-right font-medium text-pink-700 shrink-0">฿${d.momRev.toLocaleString()}</span>
              </div>`;
          }).join('')}
        </div>
      </div>

      <div class="bg-white p-4 rounded-2xl border border-indigo-200 space-y-2.5">
        <h4 class="font-bold text-sm text-indigo-800">⭐ รายได้รับหิ้ว (7 วัน)</h4>
        <div class="space-y-2">
          ${last7.map(d => {
            const pct = d.preRev > 0 ? Math.max(4, Math.round((d.preRev / maxPreDayRev) * 100)) : 0;
            return `
              <div class="flex items-center gap-2 text-xs">
                <span class="w-11 text-slate-500 shrink-0">${d.label}</span>
                <div class="flex-1 h-4 bg-indigo-50 rounded-lg overflow-hidden">
                  <div class="h-full bg-indigo-500 rounded-lg transition-all" style="width:${pct}%"></div>
                </div>
                <span class="w-16 text-right font-medium text-indigo-700 shrink-0">฿${d.preRev.toLocaleString()}</span>
              </div>`;
          }).join('')}
        </div>
      </div>
    </div>

    <div class="bg-white p-4 rounded-2xl border space-y-3">
      <h4 class="font-bold text-sm">🏆 Top 5 สินค้าขายดี (รวมทั้งหมด)</h4>
      ${topProducts.length === 0 ? '<p class="text-xs text-slate-400 py-4 text-center">ยังไม่มีข้อมูลยอดขายที่ยืนยันแล้วในช่วงเวลานี้</p>' :
        topProducts.map((tp, idx) => {
          const pct = Math.round((tp.qty / maxTopQty) * 100);
          const tag = tp.isPre
            ? '<span class="text-[10px] px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700">⭐ รับหิ้ว</span>'
            : (tp.isMom ? '<span class="text-[10px] px-1.5 py-0.5 rounded-full bg-pink-100 text-pink-700">🏠 ร้านแม่</span>' : '');
          const barCls = tp.isPre ? 'bg-indigo-500' : (tp.isMom ? 'bg-pink-500' : 'bg-orange-500');
          return `
            <div class="space-y-1">
              <div class="flex justify-between text-xs">
                <span class="font-medium text-slate-800 truncate">${idx + 1}. ${escapeHtml(tp.name)} ${tag}</span>
                <span class="shrink-0 text-slate-600 font-semibold">${tp.qty} ชิ้น · ฿${tp.revenue.toLocaleString()}</span>
              </div>
              <div class="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div class="h-full ${barCls} rounded-full" style="width:${pct}%"></div>
              </div>
            </div>`;
        }).join('')}
    </div>`;
}

export function renderAdminCoupons() {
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

function getFilteredAdminStockProducts() {
  const kw = (document.getElementById('admin-stock-search')?.value || '').trim().toLowerCase();
  const catFilter = state.adminStockCatFilter || 'all';
  return state.products.filter(p => {
    if (catFilter !== 'all' && p.category !== catFilter) return false;
    if (!kw) return true;
    return (p.name || '').toLowerCase().includes(kw) ||
      (p.category || '').toLowerCase().includes(kw) ||
      (p.macroCategory || '').toLowerCase().includes(kw);
  });
}

export function renderAdminStock() {
  populateFreeGiftProductSelect();

  // อัปเดตสถานะปุ่มสลับมุมมอง รายการ / ตารางรูปภาพ
  const isGrid = state.adminStockViewMode === 'grid';
  const listBtn = document.getElementById('stock-view-list-btn');
  const gridBtn = document.getElementById('stock-view-grid-btn');
  if (listBtn && gridBtn) {
    listBtn.className = !isGrid
      ? 'px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold'
      : 'px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-medium';
    gridBtn.className = isGrid
      ? 'px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold'
      : 'px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-medium';
  }

  const lowBox = document.getElementById('admin-low-stock-box');
  if (lowBox) {
    const lowItems = state.products
      .filter(p => Number(p.stock || 0) <= 3 || Number(p.restockCount || 0) > 0)
      .sort((a, b) => Number(b.restockCount || 0) - Number(a.restockCount || 0) || Number(a.stock || 0) - Number(b.stock || 0));

    if (!lowItems.length) {
      lowBox.classList.add('hidden');
      lowBox.innerHTML = '';
    } else {
      lowBox.classList.remove('hidden');
      lowBox.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <h3 class="font-bold text-sm text-amber-900">⚠️ สต็อกใกล้หมด (≤ 3 ชิ้น) & ยอดคนรอของเข้า (${lowItems.length} รายการ)</h3>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          ${lowItems.map(p => {
            const waitCount = Number(p.restockCount || (p.restockVoters || []).length);
            return `
              <div class="bg-white border border-amber-200 rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
                <div class="min-w-0">
                  <p class="font-semibold text-slate-900 truncate">${escapeHtml(p.name)}</p>
                  <p class="text-[11px] text-slate-500">
                    คงเหลือ <strong class="${p.stock <= 0 ? 'text-rose-600' : 'text-amber-600'}">${p.stock} ชิ้น</strong>
                    ${waitCount > 0 ? ` · <span class="text-amber-700 font-bold">🔔 รอของเข้า ${waitCount} คน</span>` : ''}
                  </p>
                </div>
                <button onclick="app.adjustStock('${p.id}', 5)" class="shrink-0 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold">+5 ชิ้น</button>
              </div>`;
          }).join('')}
        </div>`;
    }
  }

  const bulkBar = document.getElementById('admin-bulk-bar');
  const bulkCount = document.getElementById('admin-bulk-count');
  if (bulkBar && bulkCount) {
    const cnt = state.selectedStockIds.size;
    bulkCount.textContent = cnt;
    bulkBar.classList.toggle('hidden', cnt === 0);
  }

  const box = document.getElementById('admin-stock-list');
  if (!box) return;
  if (!state.products.length) {
    box.className = 'space-y-2';
    box.innerHTML = '<div class="bg-white rounded-2xl border p-6 text-center text-sm text-slate-400">ยังไม่มีสินค้า กดปุ่ม "✨ ลงสินค้าตัวอย่าง" ด้านบนเพื่อเริ่มต้นได้เลยครับ</div>';
    return;
  }

  const visibleProducts = getFilteredAdminStockProducts();
  if (!visibleProducts.length) {
    box.className = 'space-y-2';
    box.innerHTML = '<div class="bg-white rounded-2xl border p-6 text-center text-sm text-slate-400">ไม่พบสินค้าที่ตรงกับตัวกรองครับ</div>';
    return;
  }

  // มุมมองสี่เหลี่ยมรูปภาพ + ชื่อสั้นๆ (หาง่าย & ติ๊กเลือกแก้ไขหลายอันง่ายมาก)
  if (isGrid) {
    box.className = 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2';
    box.innerHTML = visibleProducts.map(p => {
      const isChecked = state.selectedStockIds.has(p.id);
      return `
        <div onclick="app.toggleStockSelect('${p.id}')"
          class="relative cursor-pointer rounded-2xl border p-2 flex flex-col justify-between gap-1.5 transition select-none ${isChecked ? 'ring-2 ring-indigo-600 border-indigo-400 bg-indigo-50/40' : 'bg-white border-slate-200 hover:border-slate-300'}">
          <input type="checkbox" ${isChecked ? 'checked' : ''} onclick="event.stopPropagation(); app.toggleStockSelect('${p.id}')"
            class="absolute top-2 left-2 z-10 w-4 h-4 accent-indigo-600 cursor-pointer">
          <button type="button" onclick="event.stopPropagation(); app.editProduct('${p.id}')"
            class="absolute top-1.5 right-1.5 z-10 px-1.5 py-0.5 rounded-lg bg-white/90 hover:bg-blue-50 text-blue-700 border border-slate-200 text-[10px] font-semibold shadow-sm">
            แก้
          </button>
          <div>
            <div class="aspect-square rounded-xl bg-orange-50/60 border border-slate-100 flex items-center justify-center overflow-hidden text-3xl">
              ${renderProductThumb(p)}
            </div>
            <p class="font-semibold text-[11px] text-slate-900 mt-1.5 line-clamp-2 leading-tight">${escapeHtml(p.name)}</p>
          </div>
          <div class="flex items-center justify-between text-[10px] pt-0.5">
            <span class="font-bold text-orange-600">฿${p.price}</span>
            <span class="font-semibold ${p.stock <= 3 ? 'text-rose-600' : 'text-emerald-600'}">เหลือ ${p.stock}</span>
          </div>
        </div>`;
    }).join('');
    return;
  }

  // มุมมองรายการละเอียด (แบบเดิม)
  box.className = 'space-y-2';
  box.innerHTML = visibleProducts.map(p => {
    const cost = state.productCosts[p.id];
    const hasCost = cost !== undefined && cost !== '';
    const unitProfit = hasCost ? roundMoney(Number(p.price) - Number(cost)) : null;
    const cap = getProductCapacity(p);
    const waitCount = Number(p.restockCount || (p.restockVoters || []).length);
    const isChecked = state.selectedStockIds.has(p.id);
    const flashBadge = isFlashSaleActive(p)
      ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-rose-600 text-white">⚡ Flash ฿${roundMoney(p.flashSalePrice)}</span>`
      : '';
    const momBadge = p.isMomShop
      ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-pink-100 text-pink-700 border border-pink-300">🏠 ร้านแม่</span>`
      : '';
    const posBadge = p.displayMode === 'pin'
      ? `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">📌 อันดับ ${Number(p.pinOrder || 1)}</span>`
      : (p.displayMode === 'top'
          ? `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700">⭐ โซนต้นๆ</span>`
          : '');
    const costText = p.isMomShop
      ? '· <span class="text-pink-600 font-medium">สินค้าร้านแม่ (ไม่นับต้นทุน)</span>'
      : (hasCost ? `· <span class="text-emerald-700">ทุน ฿${cost} (กำไร ฿${unitProfit})</span>` : '· <span class="text-amber-600">ยังไม่ลงทุน</span>');

    return `
      <div class="bg-white rounded-2xl border p-3 flex items-center justify-between gap-2.5 ${isChecked ? 'ring-2 ring-indigo-500 border-indigo-300 bg-indigo-50/20' : (p.isMomShop ? 'border-pink-200 bg-pink-50/20' : '')}">
        <div class="flex items-center gap-2.5 min-w-0">
          <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="app.toggleStockSelect('${p.id}')" class="w-4 h-4 accent-indigo-600 shrink-0 cursor-pointer">
          <div class="w-12 h-12 rounded-xl bg-orange-50/70 border border-slate-100 flex items-center justify-center overflow-hidden text-2xl shrink-0">
            ${renderProductThumb(p)}
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <p class="font-semibold text-sm truncate">${escapeHtml(p.name)}</p>
              ${momBadge}
              ${flashBadge}
              ${posBadge}
              ${p.badge ? `<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${getBadgeStyle(p.badge)}">${escapeHtml(p.badge)}</span>` : ''}
              ${waitCount > 0 ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800">🔔 รอ ${waitCount}</span>` : ''}
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              🗂️ ${escapeHtml(p.macroCategory || 'อาหารและขนม')} › ${escapeHtml(p.category)} · ขาย ฿${p.price}
              ${costText}
              · 📦 ${cap} หน่วย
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

export const adminManageActions = {
  renderAdminStock() {
    renderAdminStock();
  },

  setAdminStockViewMode(mode) {
    state.adminStockViewMode = mode === 'grid' ? 'grid' : 'list';
    renderAdminStock();
  },

  setAdminStockCatFilter(cat) {
    state.adminStockCatFilter = cat || 'all';
    renderAdminStock();
  },

  toggleStockSelect(id) {
    if (state.selectedStockIds.has(id)) state.selectedStockIds.delete(id);
    else state.selectedStockIds.add(id);
    renderAdminStock();
  },

  toggleSelectAllStock() {
    const visible = getFilteredAdminStockProducts();
    const allSelected = visible.length > 0 && visible.every(p => state.selectedStockIds.has(p.id));
    visible.forEach(p => {
      if (allSelected) state.selectedStockIds.delete(p.id);
      else state.selectedStockIds.add(p.id);
    });
    renderAdminStock();
  },

  clearBulkSelection() {
    state.selectedStockIds.clear();
    renderAdminStock();
  },

  openBulkEditModal() {
    const cnt = state.selectedStockIds.size;
    if (!cnt) return;
    document.getElementById('bulk-edit-subtitle').textContent = `กำลังแก้ไข ${cnt} รายการพร้อมกัน (ช่องไหนเว้นว่าง ระบบจะไม่เปลี่ยนค่านั้น)`;
    document.getElementById('bulk-set-stock').value = '';
    document.getElementById('bulk-add-stock').value = '';
    document.getElementById('bulk-badge').value = '__KEEP__';
    document.getElementById('bulk-mom-shop').value = '__KEEP__';

    const macros = state.settings.macroCategories || ['อาหารและขนม', 'ของใช้ส่วนตัว', 'เครื่องเขียน', 'อาหารสัตว์', 'อื่นๆ'];
    const cats = state.settings.categories || [];
    document.getElementById('bulk-macro').innerHTML = '<option value="__KEEP__">-- ไม่เปลี่ยนแปลง --</option>' + macros.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
    document.getElementById('bulk-category').innerHTML = '<option value="__KEEP__">-- ไม่เปลี่ยนแปลง --</option>' + cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    document.getElementById('admin-bulk-edit-modal').classList.remove('hidden');
  },

  async applyBulkEdit(e) {
    e.preventDefault();
    const ids = [...state.selectedStockIds];
    if (!ids.length) return;

    const setStockRaw = document.getElementById('bulk-set-stock').value.trim();
    const addStockRaw = document.getElementById('bulk-add-stock').value.trim();
    const macroVal = document.getElementById('bulk-macro').value;
    const catVal = document.getElementById('bulk-category').value;
    const badgeVal = document.getElementById('bulk-badge').value;
    const momVal = document.getElementById('bulk-mom-shop').value;

    try {
      for (const id of ids) {
        const p = state.products.find(x => x.id === id);
        if (!p) continue;
        const updates = {};
        if (setStockRaw !== '') updates.stock = Math.max(0, Number(setStockRaw));
        else if (addStockRaw !== '') updates.stock = Math.max(0, Number(p.stock || 0) + Number(addStockRaw));
        if (macroVal !== '__KEEP__') updates.macroCategory = macroVal;
        if (catVal !== '__KEEP__') updates.category = catVal;
        if (badgeVal !== '__KEEP__') updates.badge = badgeVal;
        if (momVal !== '__KEEP__') updates.isMomShop = momVal === 'true';

        if (Object.keys(updates).length > 0) {
          await updateDoc(doc(db, 'products', id), updates);
        }
      }
      document.getElementById('admin-bulk-edit-modal').classList.add('hidden');
      state.selectedStockIds.clear();
      renderAdminStock();
      alert(`✅ แก้ไขสินค้าทั้ง ${ids.length} รายการเรียบร้อยครับ!`);
    } catch (err) {
      alert('แก้ไขไม่สำเร็จ: ' + err.message);
    }
  },

  async bulkDeleteProducts() {
    const ids = [...state.selectedStockIds];
    if (!ids.length) return;
    if (!confirm(`ยืนยันลบสินค้าทั้ง ${ids.length} รายการที่เลือกออกจากร้านถาวร?`)) return;
    try {
      for (const id of ids) {
        await deleteDoc(doc(db, 'products', id));
      }
      state.selectedStockIds.clear();
      renderAdminStock();
    } catch (err) {
      alert('ลบไม่สำเร็จ: ' + err.message);
    }
  },

  // --- จัดการรูปโฆษณาป็อปอัป ---
  async handleAdImageSelect(e) {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    try {
      state.adImageDraft = await compressImage(file);
      applyAdSettingsToUI();
    } catch {
      alert('อ่านไฟล์รูปโฆษณาไม่สำเร็จ กรุณาลองใหม่ครับ');
    }
  },

  removeAdImage() {
    state.adImageDraft = '';
    applyAdSettingsToUI();
  },

  openAdmin() {
    if (state.isAdmin) {
      document.getElementById('storefront-view').classList.add('hidden');
      document.getElementById('cart-bar').classList.add('hidden');
      document.getElementById('preorder-cart-bar')?.classList.add('hidden');
      document.getElementById('bottom-nav-bar')?.classList.add('hidden');
      document.getElementById('popup-ad-modal')?.classList.add('hidden');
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
      document.getElementById('preorder-cart-bar')?.classList.add('hidden');
      document.getElementById('bottom-nav-bar')?.classList.add('hidden');
      document.getElementById('popup-ad-modal')?.classList.add('hidden');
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
    document.getElementById('bottom-nav-bar')?.classList.remove('hidden');
    updateCartBar();
    renderAllCalendars();
  },

  async logoutAdmin() {
    await signOut(auth);
    this.showStorefront();
  },

  switchAdminTab(tab) {
    state.adminTab = tab;
    ['picking', 'orders', 'completed', 'trash', 'stock', 'preorder', 'dashboard', 'coupons', 'requests', 'members', 'settings'].forEach(t => {
      document.getElementById('admin-tab-' + t)?.classList.toggle('hidden', t !== tab);
      const btn = document.getElementById('tab-btn-' + t);
      if (!btn) return;
      const rel = t === 'orders' ? ' relative' : '';
      btn.className = (t === tab
        ? 'py-2.5 px-1 rounded-xl bg-orange-500 text-white'
        : 'py-2.5 px-1 rounded-xl bg-white border text-slate-600') + rel;
    });
    if (tab === 'dashboard') renderAdminDashboard();
    if (tab === 'completed') this.renderAdminCompleted();
    if (tab === 'trash') renderAdminTrash();
  },

  setDashboardPeriod(p) {
    state.dashboardPeriod = p;
    renderAdminDashboard();
  },

  async setRequestStatus(reqId, status) {
    await updateDoc(doc(db, 'requests', reqId), { status });
  },

  async deleteRequest(reqId) {
    if (confirm('ลบรายการรีเควสต์นี้ถาวร?')) await deleteDoc(doc(db, 'requests', reqId));
  },

  // --- จัดการสมาชิก (แยก ครู / นักเรียน + แท็บ ม.1–ม.6) ---
  setAdminMemberRoleFilter(role) {
    state.adminMemberRoleFilter = role;
    if (role === 'teacher') state.adminMemberGradeFilter = 'all';
    this.renderAdminMembers();
  },

  setAdminMemberGradeFilter(grade) {
    state.adminMemberGradeFilter = grade;
    if (grade !== 'all') state.adminMemberRoleFilter = 'student';
    this.renderAdminMembers();
  },

  renderAdminMembers() {
    const countEl = document.getElementById('admin-members-count');
    const listEl = document.getElementById('admin-members-list');
    const filterTabsEl = document.getElementById('admin-members-filter-tabs');
    if (!listEl) return;

    const teachers = state.members.filter(m => m.role === 'teacher');
    const students = state.members.filter(m => m.role !== 'teacher');

    if (filterTabsEl) {
      const roleBtns = [
        ['all', `ทั้งหมด (${state.members.length})`],
        ['student', `🎓 นักเรียน (${students.length})`],
        ['teacher', `👩‍🏫 ครู (${teachers.length})`]
      ].map(([k, lbl]) => `
        <button type="button" onclick="app.setAdminMemberRoleFilter('${k}')"
          class="px-3 py-1.5 rounded-full text-xs font-semibold shrink-0 transition ${state.adminMemberRoleFilter === k ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}">
          ${lbl}
        </button>`).join('');

      const grades = ['all', 'ม.1', 'ม.2', 'ม.3', 'ม.4', 'ม.5', 'ม.6'];
      const gradeBtns = state.adminMemberRoleFilter === 'teacher' ? '' : `
        <div class="flex gap-1.5 overflow-x-auto no-scrollbar pt-2 border-t border-slate-100">
          ${grades.map(g => {
            const cnt = g === 'all' ? students.length : students.filter(m => m.grade === g).length;
            const active = state.adminMemberGradeFilter === g;
            return `
              <button type="button" onclick="app.setAdminMemberGradeFilter('${g}')"
                class="px-3 py-1 rounded-full text-[11px] font-medium shrink-0 transition ${active ? 'bg-orange-500 text-white' : 'bg-orange-50 text-orange-800 hover:bg-orange-100'}">
                ${g === 'all' ? 'ทุกระดับชั้น' : g} (${cnt})
              </button>`;
          }).join('')}
        </div>`;

      filterTabsEl.innerHTML = `<div class="flex gap-1.5 overflow-x-auto no-scrollbar">${roleBtns}</div>${gradeBtns}`;
    }

    const kw = (document.getElementById('admin-members-search')?.value || '').trim().toLowerCase();
    const list = state.members.filter(m => {
      const isTeacher = m.role === 'teacher';
      if (state.adminMemberRoleFilter === 'teacher' && !isTeacher) return false;
      if (state.adminMemberRoleFilter === 'student' && isTeacher) return false;
      if (state.adminMemberGradeFilter !== 'all' && m.grade !== state.adminMemberGradeFilter) return false;
      if (!kw) return true;
      return (m.nickname || '').toLowerCase().includes(kw) ||
        (m.firstName || '').toLowerCase().includes(kw) ||
        (m.classRoom || '').toLowerCase().includes(kw) ||
        (m.phone || '').toLowerCase().includes(kw) ||
        (m.email || '').toLowerCase().includes(kw);
    });

    if (countEl) countEl.textContent = `แสดง ${list.length} จากทั้งหมด ${state.members.length} คน (นักเรียน ${students.length} · ครู ${teachers.length})`;

    if (!list.length) {
      listEl.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ไม่พบรายชื่อสมาชิกในกลุ่มนี้ครับ</div>';
      return;
    }
    listEl.innerHTML = list.map(m => {
      const isTeacher = m.role === 'teacher';
      const roleTag = isTeacher
        ? `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 ml-1">👩‍🏫 ครู · ${escapeHtml(m.classRoom || '-')}</span>`
        : `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 ml-1">🎓 ${escapeHtml(m.classRoom || '-')}</span>`;
      return `
        <div class="bg-white rounded-2xl border p-3.5 flex items-center justify-between gap-2.5">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-10 h-10 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center overflow-hidden shrink-0 text-lg border border-orange-200">
              ${renderAvatarContent(m.photoData, '👤')}
            </div>
            <div class="min-w-0">
              <p class="font-semibold text-sm text-slate-900 truncate">
                ${escapeHtml(m.nickname)} (${escapeHtml(m.firstName)})
                ${roleTag}
                <span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 ml-1">★ ${Number(m.stamps || 0)}</span>
              </p>
              <p class="text-xs text-slate-500 mt-0.5 truncate">📞 ${escapeHtml(m.phone || 'ยังไม่ระบุเบอร์')} · ${escapeHtml(m.contact || '-')} · ${escapeHtml(m.email || '-')}</p>
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button onclick="app.openAdminMemberModal('${m.id}')" class="text-xs px-2.5 py-1.5 rounded-xl bg-blue-50 text-blue-700 hover:bg-blue-100 font-medium">👁️ ดู/แก้</button>
            <button onclick="app.deleteMember('${m.id}')" class="text-xs px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-100">ลบ</button>
          </div>
        </div>`;
    }).join('');
  },

  toggleAdminMemberRoleFields() {
    const role = document.getElementById('adm-mem-role')?.value || 'student';
    const isTeacher = role === 'teacher';
    document.getElementById('adm-mem-student-fields')?.classList.toggle('hidden', isTeacher);
    document.getElementById('adm-mem-teacher-fields')?.classList.toggle('hidden', !isTeacher);
    const roomEl = document.getElementById('adm-mem-room');
    const tRoomEl = document.getElementById('adm-mem-teacher-room');
    if (roomEl) roomEl.required = !isTeacher;
    if (tRoomEl) tRoomEl.required = isTeacher;
  },

  openAdminMemberModal(uid) {
    const m = state.members.find(x => x.id === uid);
    if (!m) return;
    state.editingMemberEmail = m.email || '';

    const memberOrders = state.orders.filter(o => !o.isTrashed && o.userId === uid && (o.status === 'confirmed' || o.status === 'delivered'));
    const totalSpent = roundMoney(memberOrders.reduce((s, o) => s + Number(o.total || 0), 0));

    document.getElementById('adm-mem-uid').value = m.id;
    document.getElementById('adm-mem-avatar').innerHTML = renderAvatarContent(m.photoData, '👤');
    document.getElementById('adm-mem-email').textContent = m.email || 'ไม่มีข้อมูลอีเมล';
    document.getElementById('adm-mem-stats').textContent = `สั่งซื้อสำเร็จแล้ว ${memberOrders.length} บิล · ยอดรวม ฿${totalSpent.toLocaleString()}`;
    document.getElementById('adm-mem-remove-photo-btn').classList.toggle('hidden', !(m.photoData && m.photoData.startsWith('data:image/')));

    if (document.getElementById('adm-mem-role')) {
      document.getElementById('adm-mem-role').value = m.role === 'teacher' ? 'teacher' : 'student';
    }
    document.getElementById('adm-mem-nickname').value = m.nickname || '';
    document.getElementById('adm-mem-firstname').value = m.firstName || '';
    document.getElementById('adm-mem-grade').value = m.grade && m.grade !== 'ครู' ? m.grade : 'ม.5';
    document.getElementById('adm-mem-room').value = m.room || '';
    if (document.getElementById('adm-mem-teacher-room')) {
      document.getElementById('adm-mem-teacher-room').value = m.teacherRoom || (m.role === 'teacher' ? m.classRoom : '') || '';
    }
    const phoneEl = document.getElementById('adm-mem-phone') || document.getElementById('adm-mem-student-id');
    if (phoneEl) phoneEl.value = m.phone || '';
    document.getElementById('adm-mem-contact').value = m.contact || '';
    document.getElementById('adm-mem-stamps').value = Number(m.stamps || 0);

    this.toggleAdminMemberRoleFields();
    document.getElementById('admin-member-modal').classList.remove('hidden');
  },

  closeAdminMemberModal() {
    document.getElementById('admin-member-modal').classList.add('hidden');
  },

  async saveAdminMemberEdit(e) {
    e.preventDefault();
    const uid = document.getElementById('adm-mem-uid').value;
    if (!uid) return;
    const isTeacher = (document.getElementById('adm-mem-role')?.value || 'student') === 'teacher';
    const grade = isTeacher ? 'ครู' : document.getElementById('adm-mem-grade').value;
    const room = isTeacher ? '' : document.getElementById('adm-mem-room').value.trim();
    const teacherRoomRaw = isTeacher ? (document.getElementById('adm-mem-teacher-room')?.value || '').trim() : '';
    const classRoom = isTeacher
      ? (teacherRoomRaw.startsWith('ห้องพักครู') ? teacherRoomRaw : `ห้องพักครู${teacherRoomRaw}`)
      : `${grade}/${room}`;
    const phoneEl = document.getElementById('adm-mem-phone') || document.getElementById('adm-mem-student-id');
    const stamps = Math.max(0, Number(document.getElementById('adm-mem-stamps').value || 0));

    try {
      await updateDoc(doc(db, 'users', uid), {
        role: isTeacher ? 'teacher' : 'student',
        nickname: document.getElementById('adm-mem-nickname').value.trim(),
        firstName: document.getElementById('adm-mem-firstname').value.trim(),
        grade,
        room,
        teacherRoom: teacherRoomRaw,
        classRoom,
        phone: (phoneEl?.value || '').trim(),
        studentId: '',
        contact: document.getElementById('adm-mem-contact').value.trim(),
        stamps,
        updatedAt: serverTimestamp()
      });
      syncMonthlyLeaderboard();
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
      document.getElementById('adm-mem-avatar').innerHTML = renderAvatarContent('', '👤');
      document.getElementById('adm-mem-remove-photo-btn').classList.add('hidden');
      syncMonthlyLeaderboard();
    } catch (err) {
      alert('ลบรูปไม่สำเร็จ: ' + err.message);
    }
  },

  async adminSendPasswordReset() {
    if (!state.editingMemberEmail) return alert('สมาชิกคนนี้ไม่มีข้อมูลอีเมลในระบบครับ');
    if (!confirm(`ส่งลิงก์รีเซ็ตรหัสผ่านไปที่อีเมล ${state.editingMemberEmail}?`)) return;
    try {
      await sendPasswordResetEmail(auth, state.editingMemberEmail);
      alert(`ส่งลิงก์รีเซ็ตรหัสผ่านไปที่ ${state.editingMemberEmail} เรียบร้อยแล้วครับ!`);
    } catch (err) {
      alert('ส่งลิงก์ไม่สำเร็จ: ' + err.message);
    }
  },

  async deleteMember(uid) {
    if (!confirm('ลบข้อมูลสมาชิกคนนี้ออกจากระบบ?')) return;
    await deleteDoc(doc(db, 'users', uid));
  },

  async saveCoupon(e) {
    e.preventDefault();
    const code = document.getElementById('cp-code').value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!code) return alert('กรุณาตั้งรหัสโค้ดเป็นภาษาอังกฤษหรือตัวเลขครับ');
    const type = document.getElementById('cp-type').value;
    const value = roundMoney(document.getElementById('cp-value').value);
    if (type === 'percent' && value > 100) return alert('ส่วนลดเปอร์เซ็นต์ต้องไม่เกิน 100% ครับ');

    try {
      await setDoc(doc(db, 'coupons', code), {
        code,
        type,
        value,
        minSpend: Math.max(0, roundMoney(document.getElementById('cp-min').value || 0)),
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

  async addMacroCategory(e) {
    e.preventDefault();
    const input = document.getElementById('new-macro-name');
    const name = input.value.trim();
    if (!name) return;
    const cur = state.settings.macroCategories || ['อาหารและขนม', 'ของใช้ส่วนตัว', 'เครื่องเขียน', 'อาหารสัตว์', 'อื่นๆ'];
    if (name === 'ทั้งหมด' || cur.includes(name)) return alert('มีหมวดใหญ่นี้อยู่แล้วครับ');
    try {
      await setDoc(doc(db, 'settings', 'shop'), { macroCategories: [...cur, name] }, { merge: true });
      input.value = '';
    } catch (err) {
      alert('เพิ่มหมวดใหญ่ไม่สำเร็จ: ' + err.message);
    }
  },

  async renameMacroCategory(idx) {
    const cur = state.settings.macroCategories || [];
    const oldName = cur[idx];
    if (!oldName) return;
    const newName = prompt('เปลี่ยนชื่อหมวดใหญ่:', oldName)?.trim();
    if (!newName || newName === oldName) return;
    if (newName === 'ทั้งหมด' || cur.includes(newName)) return alert('ชื่อหมวดใหญ่ซ้ำครับ');
    try {
      const next = [...cur];
      next[idx] = newName;
      await setDoc(doc(db, 'settings', 'shop'), { macroCategories: next }, { merge: true });
      for (const p of state.products.filter(p => (p.macroCategory || 'อาหารและขนม') === oldName)) {
        await updateDoc(doc(db, 'products', p.id), { macroCategory: newName });
      }
    } catch (err) {
      alert('เปลี่ยนชื่อไม่สำเร็จ: ' + err.message);
    }
  },

  async deleteMacroCategory(idx) {
    const cur = state.settings.macroCategories || [];
    if (cur.length <= 1) return alert('ต้องเหลือหมวดใหญ่อย่างน้อย 1 หมวดครับ');
    const target = cur[idx];
    const next = cur.filter((_, i) => i !== idx);
    const fallback = next.includes('อื่นๆ') ? 'อื่นๆ' : next[0];
    if (!confirm(`ลบหมวดใหญ่ "${target}"? (สินค้าในหมวดนี้จะถูกย้ายไปที่ "${fallback}")`)) return;
    try {
      await setDoc(doc(db, 'settings', 'shop'), { macroCategories: next }, { merge: true });
      for (const p of state.products.filter(p => (p.macroCategory || 'อาหารและขนม') === target)) {
        await updateDoc(doc(db, 'products', p.id), { macroCategory: fallback });
      }
    } catch (err) {
      alert('ลบหมวดใหญ่ไม่สำเร็จ: ' + err.message);
    }
  },

  async addCategory(e) {
    e.preventDefault();
    const input = document.getElementById('new-cat-name');
    const name = input.value.trim();
    if (!name) return;
    if (name === 'ทั้งหมด' || name === '❤️ ของโปรด' || state.settings.categories.includes(name)) {
      return alert('มีประเภทสินค้านี้อยู่แล้วครับ');
    }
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
    if (newName === 'ทั้งหมด' || newName === '❤️ ของโปรด' || state.settings.categories.includes(newName)) {
      return alert('ชื่อประเภทนี้ซ้ำกับที่มีอยู่แล้วครับ');
    }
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

  togglePinOrderField() {
    const mode = document.getElementById('prod-display-mode')?.value || 'normal';
    const pinInput = document.getElementById('prod-pin-order');
    if (!pinInput) return;
    const isPin = mode === 'pin';
    pinInput.classList.toggle('hidden', !isPin);
    pinInput.required = isPin;
    if (isPin && !pinInput.value) pinInput.value = '1';
  },

  async handleProductImageSelect(e) {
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
        title: '✂️ จัดกรอบรูปสินค้า (1:1)',
        subtitle: 'ลากจัดตำแหน่งและซูมให้พอดีกรอบสี่เหลี่ยม — หลังอัปจะแสดงตามนี้เป๊ะ'
      });
      if (!cropped) return;
      state.productImageDraft = cropped;
      document.getElementById('prod-img-preview').innerHTML = `<img src="${cropped}" class="w-full h-full object-contain bg-white" alt="">`;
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
    const isMomShop = !!document.getElementById('prod-is-mom-shop')?.checked;
    const costRaw = document.getElementById('prod-cost').value.trim();
    const capRaw = (document.getElementById('prod-capacity')?.value || '').trim();
    const displayMode = document.getElementById('prod-display-mode')?.value || 'normal';
    const pinOrder = displayMode === 'pin'
      ? Math.max(1, Number(document.getElementById('prod-pin-order')?.value || 1))
      : 99;

    const flashPriceRaw = (document.getElementById('prod-flash-price')?.value || '').trim();
    const flashEndRaw = (document.getElementById('prod-flash-end')?.value || '').trim();
    const flashSalePrice = flashPriceRaw ? roundMoney(flashPriceRaw) : 0;
    const flashSaleEnd = (flashSalePrice > 0 && flashEndRaw) ? new Date(flashEndRaw).getTime() : 0;

    const data = {
      name: document.getElementById('prod-name').value.trim(),
      macroCategory: document.getElementById('prod-macro-category')?.value || 'อาหารและขนม',
      category: document.getElementById('prod-category').value,
      badge: document.getElementById('prod-badge').value,
      price: roundMoney(document.getElementById('prod-price').value),
      stock: Number(document.getElementById('prod-stock').value),
      capacity: capRaw ? Math.max(1, Number(capRaw)) : 0,
      isMomShop,
      displayMode,
      pinOrder,
      flashSalePrice,
      flashSaleEnd: Number.isNaN(flashSaleEnd) ? 0 : flashSaleEnd,
      icon: document.getElementById('prod-icon').value.trim() || '📦',
      description: document.getElementById('prod-desc').value.trim()
    };
    if (state.productImageDraft !== undefined) data.photoData = state.productImageDraft;
    else if (!id) data.photoData = '';
    if (!id) data.createdAt = serverTimestamp();

    try {
      let prodId = id;
      if (id) {
        await updateDoc(doc(db, 'products', id), data);
      } else {
        const ref = await addDoc(collection(db, 'products'), data);
        prodId = ref.id;
      }
      if (!isMomShop && costRaw !== '') {
        await setDoc(doc(db, 'settings', 'costs'), { [prodId]: roundMoney(costRaw) }, { merge: true });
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

    const macroSel = document.getElementById('prod-macro-category');
    if (macroSel) {
      const mVal = p.macroCategory || 'อาหารและขนม';
      if (![...macroSel.options].some(o => o.value === mVal)) {
        const opt = document.createElement('option');
        opt.value = mVal;
        opt.textContent = `🗂️ ${mVal}`;
        macroSel.appendChild(opt);
      }
      macroSel.value = mVal;
    }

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

    const capEl = document.getElementById('prod-capacity');
    if (capEl) capEl.value = Number(p.capacity || 0) > 0 ? p.capacity : '';

    const momChk = document.getElementById('prod-is-mom-shop');
    if (momChk) momChk.checked = !!p.isMomShop;

    document.getElementById('prod-display-mode').value = p.displayMode || 'normal';
    document.getElementById('prod-pin-order').value = p.displayMode === 'pin' ? (p.pinOrder || 1) : '';
    this.togglePinOrderField();

    const fpEl = document.getElementById('prod-flash-price');
    const feEl = document.getElementById('prod-flash-end');
    if (fpEl) fpEl.value = Number(p.flashSalePrice || 0) > 0 ? p.flashSalePrice : '';
    if (feEl) feEl.value = toDatetimeLocalValue(p.flashSaleEnd);

    document.getElementById('prod-icon').value = p.icon || '';
    document.getElementById('prod-desc').value = p.description || '';

    const previewEl = document.getElementById('prod-img-preview');
    const removeBtn = document.getElementById('prod-remove-img-btn');
    if (p.photoData && p.photoData.startsWith('data:image/')) {
      previewEl.innerHTML = `<img src="${p.photoData}" class="w-full h-full object-contain bg-white" alt="">`;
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
    document.getElementById('prod-desc').value = '';
    document.getElementById('prod-display-mode').value = 'normal';
    document.getElementById('prod-pin-order').value = '';
    const capEl = document.getElementById('prod-capacity');
    if (capEl) capEl.value = '';
    const momChk = document.getElementById('prod-is-mom-shop');
    if (momChk) momChk.checked = false;
    const fpEl = document.getElementById('prod-flash-price');
    const feEl = document.getElementById('prod-flash-end');
    if (fpEl) fpEl.value = '';
    if (feEl) feEl.value = '';
    this.togglePinOrderField();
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
    if (!confirm('เพิ่มสินค้าตัวอย่าง 8 รายการ ลงฐานข้อมูล?')) return;
    const samples = [
      { name: 'มาม่าหมูสับ (ซอง)', macroCategory: 'อาหารและขนม', category: 'มาม่าดิบ', badge: '🔥 ขายดี', price: 8, cost: 5.5, stock: 20, capacity: 6, isMomShop: false, displayMode: 'top', pinOrder: 99, icon: '🍜', description: '', photoData: '' },
      { name: 'ไวไวรสปรุงสำเร็จ', macroCategory: 'อาหารและขนม', category: 'มาม่าดิบ', badge: '', price: 8, cost: 5.5, stock: 15, capacity: 6, isMomShop: false, displayMode: 'normal', pinOrder: 99, icon: '🥢', description: '', photoData: '' },
      { name: 'เลย์รสมันฝรั่งแท้ (ซองเล็ก)', macroCategory: 'อาหารและขนม', category: 'ขนมขบเคี้ยว', badge: '⭐ แนะนำ', price: 12, cost: 9, stock: 12, capacity: 25, isMomShop: false, displayMode: 'top', pinOrder: 99, icon: '🥔', description: '', photoData: '' },
      { name: 'เยลลี่พิซซ่า', macroCategory: 'อาหารและขนม', category: 'ขนมขบเคี้ยว', badge: '✨ มาใหม่', price: 5, cost: 3.5, stock: 30, capacity: 2, isMomShop: false, displayMode: 'normal', pinOrder: 99, icon: '🍕', description: '', photoData: '' },
      { name: 'เซตแก้ง่วงคาบบ่าย', macroCategory: 'อาหารและขนม', category: 'เซตคอมโบ & ถุงสุ่ม', badge: '🎁 เซตคอมโบ', price: 25, cost: 18, stock: 10, capacity: 25, isMomShop: false, displayMode: 'pin', pinOrder: 1, icon: '🎁', description: 'รวมขนมกรุบกรอบ 2 ซอง + ลูกอมเปรี้ยวตาสว่าง คุ้มกว่าซื้อแยก 5 บาท!', photoData: '' },
      { name: 'ถุงสุ่มขนมลุ้นโชค 20฿', macroCategory: 'อาหารและขนม', category: 'เซตคอมโบ & ถุงสุ่ม', badge: '🎲 ถุงสุ่ม', price: 20, cost: 15, stock: 10, capacity: 25, isMomShop: false, displayMode: 'normal', pinOrder: 99, icon: '🎲', description: 'สุ่มขนม 2–3 ชิ้น มูลค่า 22–30 บาท ลุ้นรับของแถมพิเศษในถุง!', photoData: '' },
      { name: 'ปากกาลูกลื่นน้ำเงิน 0.5', macroCategory: 'เครื่องเขียน', category: 'เครื่องเขียน', badge: '', price: 10, cost: 6, stock: 15, capacity: 3, isMomShop: false, displayMode: 'normal', pinOrder: 99, icon: '🖊️', description: '', photoData: '' },
      { name: 'ลิควิดเทปลบคำผิด', macroCategory: 'เครื่องเขียน', category: 'เครื่องเขียน', badge: '💸 ราคาพิเศษ', price: 25, cost: 18, stock: 8, capacity: 3, isMomShop: false, displayMode: 'normal', pinOrder: 99, icon: '📎', description: '', photoData: '' }
    ];
    try {
      const costUpdates = {};
      for (const item of samples) {
        const { cost, ...prodData } = item;
        const ref = await addDoc(collection(db, 'products'), { ...prodData, createdAt: serverTimestamp() });
        costUpdates[ref.id] = cost;
      }
      await setDoc(doc(db, 'settings', 'costs'), costUpdates, { merge: true });
      alert('ลงสินค้าตัวอย่างพร้อมราคาทุนและความจุเรียบร้อยครับ!');
    } catch (err) {
      alert('เพิ่มไม่ได้: ' + err.message);
    }
  },

  async testDiscordWebhook() {
    const url = document.getElementById('set-discord-webhook').value.trim();
    if (!url) return alert('กรุณาวางลิงก์ Discord Webhook URL ก่อนกดทดสอบครับ');
    try {
      const ok = await sendDiscordNotification(url, {
        shopName: state.settings.shopName,
        orderCode: 'TEST-001',
        customerName: 'ทดสอบระบบ',
        firstName: 'แอดมิน',
        studentId: '0800000000',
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
        announcementText: (document.getElementById('set-announcement-text')?.value || '').trim(),
        theme: document.getElementById('set-shop-theme')?.value || 'default',
        shopName: document.getElementById('set-shop-name').value.trim(),
        pickupLocation: document.getElementById('set-pickup-location').value.trim(),
        inviteCode: document.getElementById('set-invite-code').value.trim().toUpperCase(),
        promptpayId: document.getElementById('set-promptpay-id').value.trim(),
        promptpayName: document.getElementById('set-promptpay-name').value.trim(),
        cutoffNote: document.getElementById('set-cutoff-note').value.trim(),
        isOpen: document.getElementById('set-is-open').checked,
        budgetRandomizerEnabled: !!document.getElementById('set-budget-enabled')?.checked,
        multiBuyEnabled: !!document.getElementById('set-multibuy-enabled')?.checked,
        multiBuyMinQty: Math.max(2, Number(document.getElementById('set-multibuy-qty')?.value || 3)),
        multiBuyDiscount: Math.max(0.01, roundMoney(document.getElementById('set-multibuy-discount')?.value || 2)),
        multiBuyMinItemPrice: Math.max(0, roundMoney(document.getElementById('set-multibuy-min-item')?.value || 0)),
        multiBuyMinSpend: Math.max(0, roundMoney(document.getElementById('set-multibuy-min-spend')?.value || 0)),
        comboPromoEnabled: !!document.getElementById('set-combopromo-enabled')?.checked,
        comboPromoProductId: document.getElementById('set-combopromo-product')?.value || '',
        comboPromoMinSpend: Math.max(0, roundMoney(document.getElementById('set-combopromo-min')?.value || 0)),
        comboPromoDiscount: Math.max(0.01, roundMoney(document.getElementById('set-combopromo-discount')?.value || 5)),
        freeGiftEnabled: !!document.getElementById('set-freegift-enabled')?.checked,
        freeGiftMinSpend: Math.max(1, roundMoney(document.getElementById('set-freegift-min')?.value || 30)),
        freeGiftProductId: document.getElementById('set-freegift-product')?.value || '',
        addonMaxPrice: Math.max(0, roundMoney(document.getElementById('set-addon-max')?.value ?? 10)),
        referralEnabled: !!document.getElementById('set-referral-enabled')?.checked,
        referralBonusStamps: Math.max(1, Number(document.getElementById('set-referral-bonus')?.value || 2)),
        referralMaxPerUser: Math.max(1, Number(document.getElementById('set-referral-max')?.value || 5)),
        stampEnabled: document.getElementById('set-stamp-enabled').checked,
        stampBahtPerPoint: Math.max(0.01, roundMoney(document.getElementById('set-stamp-baht').value || 20)),
        stampRedeemTarget: Math.max(1, Number(document.getElementById('set-stamp-target').value || 10)),
        stampRedeemDiscount: Math.max(0.01, roundMoney(document.getElementById('set-stamp-discount').value || 15)),
        welcomeStamps: Math.max(0, Math.min(5, Number(document.getElementById('set-welcome-stamps')?.value || 0))),
        autoCutoffEnabled: document.getElementById('set-auto-cutoff').checked,
        openTime: document.getElementById('set-open-time').value || '06:00',
        cutoffTime: document.getElementById('set-cutoff-time').value || '21:00',
        dailyOrderCap: Math.max(0, Number(document.getElementById('set-daily-order-cap').value || 0)),
        dailyCapacityCap: Math.max(0, Number(document.getElementById('set-daily-capacity-cap')?.value ?? 250))
      }, { merge: true });

      await setDoc(doc(db, 'settings', 'integrations'), {
        discordWebhookUrl: document.getElementById('set-discord-webhook').value.trim()
      }, { merge: true });

      // บันทึกตั้งค่าป็อปอัปโฆษณา
      const adPayload = {
        enabled: !!document.getElementById('set-ad-enabled')?.checked,
        updatedAt: serverTimestamp()
      };
      if (state.adImageDraft !== undefined) adPayload.imageData = state.adImageDraft;
      await setDoc(doc(db, 'settings', 'ad'), adPayload, { merge: true });
      state.adImageDraft = undefined;

      alert('บันทึกการตั้งค่าทั้งหมดเรียบร้อยครับ!');
    } catch (err) {
      alert('บันทึกไม่ได้: ' + err.message);
    }
  }
};