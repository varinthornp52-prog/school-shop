import { escapeHtml, formatCountdown } from "./utils.js";
import { state, roundMoney, renderProductThumb, getShopAvailability, updateCartBar } from "./state.js";

// ---------- 1. ระบบ Flash Sale ----------
export function isFlashSaleActive(p) {
  if (!p) return false;
  const salePrice = Number(p.flashSalePrice || 0);
  const endMs = Number(p.flashSaleEnd || 0);
  return salePrice > 0 && salePrice < Number(p.price || 0) && endMs > Date.now() && Number(p.stock || 0) > 0;
}

export function getEffectivePrice(p) {
  return isFlashSaleActive(p) ? roundMoney(p.flashSalePrice) : roundMoney(p?.price || 0);
}

// ---------- 2. ส่วนลดเป็นช่วงรายสินค้า (Tiered Bulk Discount) ----------
export function parseBulkTiers(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map(part => {
      const m = /^\s*(\d+)\s*:\s*([0-9.]+)\s*(%?)\s*$/.exec(part);
      if (!m) return null;
      return {
        minQty: Number(m[1]),
        value: Number(m[2]),
        type: m[3] === '%' ? 'percent' : 'fixed'
      };
    })
    .filter(x => x && x.minQty >= 2 && x.value > 0)
    .sort((a, b) => a.minQty - b.minQty);
}

export function formatBulkTiers(tiers) {
  const list = parseBulkTiers(tiers);
  return list.map(t => `${t.minQty}:${t.value}${t.type === 'percent' ? '%' : ''}`).join(', ');
}

export function getItemBulkDiscount(p, qty, unitPrice) {
  const tiers = parseBulkTiers(p?.bulkTiers);
  if (!tiers.length || qty < 2) return { discount: 0, tier: null };
  let matched = null;
  for (const t of tiers) {
    if (qty >= t.minQty) matched = t;
  }
  if (!matched) return { discount: 0, tier: null };
  const lineRaw = roundMoney(unitPrice * qty);
  const disc = matched.type === 'percent'
    ? roundMoney((lineRaw * matched.value) / 100)
    : roundMoney(matched.value);
  return { discount: roundMoney(Math.min(lineRaw, Math.max(0, disc))), tier: matched };
}

export function renderFlashSaleBanner() {
  const slot = document.getElementById('flash-sale-slot');
  if (!slot) return;
  const active = state.products.filter(p => isFlashSaleActive(p));
  if (!active.length) {
    slot.innerHTML = '';
    slot.classList.add('hidden');
    return;
  }

  const avail = getShopAvailability();
  const soonestEnd = Math.min(...active.map(p => Number(p.flashSaleEnd)));
  const remSec = Math.max(0, Math.floor((soonestEnd - Date.now()) / 1000));

  slot.classList.remove('hidden');
  slot.innerHTML = `
    <section class="mb-4 rounded-2xl border-2 border-rose-300 bg-gradient-to-r from-rose-600 via-orange-500 to-amber-500 p-3 text-white shadow-sm space-y-2.5">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="flex items-center gap-1.5">
          <span class="text-base">⚡</span>
          <h3 class="font-bold text-sm">FLASH SALE ลดด่วน!</h3>
        </div>
        <span id="flash-sale-countdown" class="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-black/25">
          ⏳ เหลือเวลา ${formatCountdown(remSec)}
        </span>
      </div>
      <div class="flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
        ${active.map(p => {
          const inCart = state.cart[p.id] || 0;
          const salePrice = roundMoney(p.flashSalePrice);
          return `
            <div class="w-[132px] sm:w-[150px] shrink-0 bg-white text-slate-900 rounded-xl p-2 flex flex-col justify-between gap-1.5 shadow-sm">
              <div class="cursor-pointer" onclick="${state.expressMode ? '' : `app.openProductModal('${p.id}')`}">
                <div class="w-full aspect-square rounded-lg bg-slate-50 border border-slate-100 overflow-hidden flex items-center justify-center text-3xl">
                  ${renderProductThumb(p)}
                </div>
                <p class="font-semibold text-[11px] line-clamp-1 mt-1">${escapeHtml(p.name)}</p>
                <div class="flex items-baseline gap-1 mt-0.5">
                  <span class="font-bold text-sm text-rose-600">฿${salePrice}</span>
                  <span class="text-[10px] text-slate-400 line-through">฿${p.price}</span>
                  <span class="ml-auto text-[10px] text-slate-500">เหลือ ${p.stock}</span>
                </div>
              </div>
              ${!avail.canOrder
                ? `<button disabled class="w-full py-1 rounded-lg bg-slate-100 text-slate-400 text-[10px]">${avail.badgeText}</button>`
                : inCart === 0
                  ? `<button onclick="app.changeCart('${p.id}', 1)" class="w-full py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition">+ คว้าเลย</button>`
                  : `<div class="flex items-center justify-between bg-rose-600 text-white rounded-lg p-0.5">
                      <button onclick="app.changeCart('${p.id}', -1)" class="w-6 h-5 rounded bg-white/20 font-bold text-xs">-</button>
                      <span class="font-bold text-xs">${inCart}</span>
                      <button onclick="app.changeCart('${p.id}', 1)" class="w-6 h-5 rounded bg-white/20 font-bold text-xs">+</button>
                    </div>`
              }
            </div>`;
        }).join('')}
      </div>
    </section>`;
}

export function tickFlashSaleCountdown() {
  const active = state.products.filter(p => isFlashSaleActive(p));
  const el = document.getElementById('flash-sale-countdown');
  if (!active.length) {
    if (el) renderFlashSaleBanner();
    return;
  }
  if (!el) {
    renderFlashSaleBanner();
    return;
  }
  const soonestEnd = Math.min(...active.map(p => Number(p.flashSaleEnd)));
  const remSec = Math.max(0, Math.floor((soonestEnd - Date.now()) / 1000));
  el.textContent = `⏳ เหลือเวลา ${formatCountdown(remSec)}`;
}

// ---------- 3. โปรซื้อเหมา (Multi-buy แบบมีราคาขั้นต่ำต่อชิ้น & ยอดรวมขั้นต่ำ) ----------
export function calculateMultiBuyDiscount(cartItems, subtotal) {
  const s = state.settings;
  if (!s.multiBuyEnabled) return 0;
  const minQty = Math.max(2, Number(s.multiBuyMinQty || 3));
  const disc = Math.max(0, roundMoney(s.multiBuyDiscount || 2));
  const minItemPrice = Math.max(0, roundMoney(s.multiBuyMinItemPrice || 0));
  const minSpend = Math.max(0, roundMoney(s.multiBuyMinSpend || 0));

  if (disc <= 0 || subtotal < minSpend) return 0;
  const eligibleQty = (cartItems || []).reduce((sum, it) => {
    return Number(it.price || 0) >= minItemPrice ? sum + Number(it.qty || 0) : sum;
  }, 0);
  if (eligibleQty < minQty) return 0;
  return roundMoney(Math.min(subtotal, disc));
}

// ---------- 4. แถบความคืบหน้า & ของหยิบเพิ่มหน้าตะกร้า ----------
export function renderCheckoutProgressBar(subtotal, cartItems) {
  const box = document.getElementById('checkout-progress-box');
  if (!box) return;
  const s = state.settings;
  const messages = [];

  if (s.freeGiftEnabled && Number(s.freeGiftMinSpend || 0) > 0) {
    const giftProd = s.freeGiftProductId ? state.products.find(p => p.id === s.freeGiftProductId) : null;
    const giftLabel = giftProd ? giftProd.name : (s.freeGiftText || 'ของแถมพิเศษ');
    const target = roundMoney(s.freeGiftMinSpend);
    const pct = Math.min(100, Math.round((subtotal / target) * 100));
    const remain = roundMoney(Math.max(0, target - subtotal));
    messages.push({
      pct,
      done: remain <= 0,
      text: remain <= 0
        ? `🎁 ปลดล็อกของแถมแล้ว! รับ <strong>"${escapeHtml(giftLabel)}"</strong> เข้ากระเป๋าของคุณอัตโนมัติ`
        : `🎁 ซื้อเพิ่มอีก <strong>฿${remain}</strong> รับฟรี "${escapeHtml(giftLabel)}" (เก็บเข้ากระเป๋าได้)`
    });
  }

  if (s.multiBuyEnabled && Number(s.multiBuyMinQty || 0) >= 2 && Number(s.multiBuyDiscount || 0) > 0) {
    const minQty = Number(s.multiBuyMinQty);
    const minItemPrice = Math.max(0, roundMoney(s.multiBuyMinItemPrice || 0));
    const minSpend = Math.max(0, roundMoney(s.multiBuyMinSpend || 0));
    const eligibleQty = (cartItems || []).reduce((sum, it) => Number(it.price || 0) >= minItemPrice ? sum + Number(it.qty || 0) : sum, 0);
    const remainQty = Math.max(0, minQty - eligibleQty);
    const remainSpend = roundMoney(Math.max(0, minSpend - subtotal));
    const done = remainQty <= 0 && remainSpend <= 0;
    const pct = Math.min(100, Math.round((eligibleQty / minQty) * 100));
    const condText = minItemPrice > 0 ? ` (ชิ้นละ ฿${minItemPrice}+)` : '';

    messages.push({
      pct: done ? 100 : pct,
      done,
      text: done
        ? `🎉 ครบเงื่อนไขซื้อเหมาแล้ว! ลดอัตโนมัติทันที -฿${roundMoney(s.multiBuyDiscount)}`
        : remainQty > 0
          ? `🛍️ หยิบเพิ่มอีก <strong>${remainQty} ชิ้น${condText}</strong>${minSpend > 0 ? ` (ยอดครบ ฿${minSpend})` : ''} ลดทันที ฿${roundMoney(s.multiBuyDiscount)}`
          : `🛍️ ยอดอีก <strong>฿${remainSpend}</strong> รับส่วนลดซื้อเหมาทันที ฿${roundMoney(s.multiBuyDiscount)}`
    });
  }

  if (!state.expressMode && s.stampEnabled !== false) {
    const step = Math.max(1, roundMoney(s.stampBahtPerPoint || 20));
    const mod = roundMoney(subtotal % step);
    const remain = mod === 0 ? 0 : roundMoney(step - mod);
    if (remain > 0 && remain <= step * 0.6) {
      const pct = Math.min(100, Math.round(((step - remain) / step) * 100));
      messages.push({
        pct,
        done: false,
        text: `★ อีกแค่ <strong>฿${remain}</strong> ได้แต้มสะสมเพิ่มอีก 1 ดวง!`
      });
    }
  }

  if (!messages.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  box.classList.remove('hidden');
  box.innerHTML = messages.map(m => `
    <div class="space-y-1">
      <p class="text-[11px] ${m.done ? 'text-emerald-700 font-semibold' : 'text-slate-700'}">${m.text}</p>
      <div class="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
        <div class="h-full rounded-full transition-all ${m.done ? 'bg-emerald-500' : 'bg-orange-500'}" style="width:${m.pct}%"></div>
      </div>
    </div>`).join('');
}

export function renderCheckoutAddons() {
  const box = document.getElementById('checkout-addons-box');
  if (!box) return;
  const maxPrice = Number(state.settings.addonMaxPrice ?? 10);
  if (maxPrice <= 0) {
    box.classList.add('hidden');
    return;
  }

  const addons = state.products
    .filter(p => p.stock > 0 && getEffectivePrice(p) <= maxPrice && (state.cart[p.id] || 0) < p.stock)
    .sort((a, b) => getEffectivePrice(a) - getEffectivePrice(b))
    .slice(0, 6);

  if (!addons.length) {
    box.classList.add('hidden');
    return;
  }

  box.classList.remove('hidden');
  box.innerHTML = `
    <p class="text-xs font-bold text-slate-700 mb-2">🍬 หยิบเพิ่มก่อนจ่าย (ชิ้นละไม่เกิน ฿${maxPrice})</p>
    <div class="flex gap-2 overflow-x-auto no-scrollbar pb-1">
      ${addons.map(p => {
        const price = getEffectivePrice(p);
        return `
          <div class="w-[108px] shrink-0 bg-white border border-slate-200 rounded-xl p-2 flex flex-col justify-between gap-1 text-center">
            <div class="w-12 h-12 mx-auto rounded-lg bg-slate-50 overflow-hidden flex items-center justify-center text-2xl">
              ${renderProductThumb(p)}
            </div>
            <p class="text-[11px] font-medium text-slate-800 line-clamp-1">${escapeHtml(p.name)}</p>
            <p class="text-xs font-bold text-orange-600">฿${price}</p>
            <button type="button" onclick="app.quickAddAddon('${p.id}')" class="w-full py-1 rounded-lg bg-orange-50 hover:bg-orange-500 hover:text-white text-orange-600 text-[11px] font-semibold transition">
              + หยิบ
            </button>
          </div>`;
      }).join('')}
    </div>`;
}

// ---------- 5. รหัสชวนเพื่อน (Referral) ----------
export function getMyReferralCode(uid) {
  if (!uid) return '';
  return 'REF-' + uid.slice(0, 6).toUpperCase();
}

// ---------- 6. คำสั่งที่ผูกกับปุ่มใน HTML ----------
export const growthActions = {
  openBudgetModal() {
    if (state.settings.budgetRandomizerEnabled === false) return;
    state.budgetDraft = [];
    const sel = document.getElementById('budget-macro-select');
    if (sel) {
      const macros = state.settings.macroCategories || ['อาหารและขนม', 'ของใช้ส่วนตัว', 'เครื่องเขียน', 'อาหารสัตว์', 'อื่นๆ'];
      sel.innerHTML = ['ทั้งหมด', ...macros].map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m === 'ทั้งหมด' ? 'ทุกหมวดหมู่รวมกัน' : m)}</option>`).join('');
    }
    document.getElementById('budget-result-box').innerHTML =
      '<p class="text-center text-xs text-slate-400 py-6">เลือกหมวดหมู่ กรอกงบด้านบน แล้วกดปุ่มสุ่มได้เลยครับ 🎲</p>';
    document.getElementById('budget-add-btn').classList.add('hidden');
    document.getElementById('budget-modal').classList.remove('hidden');
  },

  closeBudgetModal() {
    document.getElementById('budget-modal').classList.add('hidden');
  },

  generateBudgetSet(presetBudget) {
    const input = document.getElementById('budget-amount-input');
    if (presetBudget) input.value = presetBudget;
    const budget = roundMoney(input.value);
    if (budget <= 0) return alert('กรุณากรอกงบที่ต้องการก่อนครับ');

    const selectedMacro = document.getElementById('budget-macro-select')?.value || 'ทั้งหมด';

    const available = state.products
      .filter(p => {
        if (p.stock <= 0 || getEffectivePrice(p) > budget) return false;
        if (selectedMacro !== 'ทั้งหมด') {
          const pMacro = p.macroCategory || 'อาหารและขนม';
          if (pMacro !== selectedMacro) return false;
        }
        return true;
      })
      .map(p => ({ ...p, effPrice: getEffectivePrice(p) }));

    const resBox = document.getElementById('budget-result-box');
    const addBtn = document.getElementById('budget-add-btn');

    if (!available.length) {
      state.budgetDraft = [];
      addBtn.classList.add('hidden');
      resBox.innerHTML = `<p class="text-center text-xs text-rose-500 py-6">ไม่มีสินค้าในหมวด "${escapeHtml(selectedMacro)}" ที่ราคาไม่เกิน ฿${budget} ในสต็อกตอนนี้ครับ</p>`;
      return;
    }

    const pickedMap = {};
    let remaining = budget;
    let safety = 0;

    while (safety < 30) {
      safety++;
      const candidates = available.filter(p => {
        const used = pickedMap[p.id]?.qty || 0;
        return used < p.stock && p.effPrice <= remaining + 1e-9;
      });
      if (!candidates.length) break;
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      if (!pickedMap[chosen.id]) {
        pickedMap[chosen.id] = { id: chosen.id, name: chosen.name, price: chosen.effPrice, qty: 0, product: chosen };
      }
      pickedMap[chosen.id].qty++;
      remaining = roundMoney(remaining - chosen.effPrice);
    }

    const items = Object.values(pickedMap);
    const total = roundMoney(budget - remaining);
    state.budgetDraft = items;

    resBox.innerHTML = `
      <div class="space-y-2">
        ${items.map(it => `
          <div class="flex items-center justify-between gap-2 bg-slate-50 border rounded-xl p-2 text-xs">
            <div class="flex items-center gap-2 min-w-0">
              <div class="w-9 h-9 rounded-lg bg-white border overflow-hidden flex items-center justify-center text-lg shrink-0">
                ${renderProductThumb(it.product)}
              </div>
              <div class="min-w-0">
                <p class="font-semibold text-slate-800 truncate">${escapeHtml(it.name)}</p>
                <p class="text-[11px] text-slate-500">฿${it.price} x ${it.qty}</p>
              </div>
            </div>
            <span class="font-bold text-orange-600 shrink-0">฿${roundMoney(it.price * it.qty)}</span>
          </div>`).join('')}
        <div class="flex justify-between items-center pt-2 border-t text-sm">
          <span class="text-slate-600">รวมทั้งหมด (${items.reduce((s, x) => s + x.qty, 0)} ชิ้น)</span>
          <span class="font-bold text-orange-600">฿${total} ${remaining > 0 ? `<span class="text-xs text-slate-400 font-normal">(เหลือทอน ฿${remaining})</span>` : '<span class="text-xs text-emerald-600 font-normal">(พอดีงบเป๊ะ!)</span>'}</span>
        </div>
      </div>`;

    addBtn.classList.remove('hidden');
  },

  addBudgetSetToCart() {
    if (!state.budgetDraft?.length) return;
    const avail = getShopAvailability();
    if (!avail.canOrder) return alert(`ไม่สามารถสั่งซื้อได้ตอนนี้ (${avail.badgeText})`);

    for (const it of state.budgetDraft) {
      const p = state.products.find(x => x.id === it.id);
      if (!p || p.stock <= 0) continue;
      state.cart[p.id] = Math.min(p.stock, (state.cart[p.id] || 0) + it.qty);
    }
    this.closeBudgetModal();
    this.renderProducts();
    updateCartBar();
  },

  quickAddAddon(prodId) {
    const p = state.products.find(x => x.id === prodId);
    if (!p) return;
    const next = (state.cart[prodId] || 0) + 1;
    if (next > p.stock) return alert(`สินค้าเหลือแค่ ${p.stock} ชิ้นครับ`);
    state.cart[prodId] = next;
    this.renderProducts();
    updateCartBar();
    this.refreshCheckoutModal?.();
  },

  async copyReferralCode() {
    if (!state.user) return;
    const code = getMyReferralCode(state.user.uid);
    try {
      await navigator.clipboard.writeText(code);
      alert(`คัดลอกรหัสชวนเพื่อน "${code}" แล้วครับ! ส่งให้เพื่อนกรอกตอนสมัครสมาชิกได้เลย`);
    } catch {
      prompt('คัดลอกรหัสชวนเพื่อนนี้ส่งให้เพื่อนได้เลยครับ:', code);
    }
  }
};