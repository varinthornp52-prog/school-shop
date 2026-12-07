import {
  doc, setDoc, updateDoc, addDoc, collection, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./config.js";
import { escapeHtml } from "./utils.js";
import {
  state,
  roundMoney,
  getOrderDateKey,
  renderAvatarContent,
  renderProductMedia,
  getShopAvailability
} from "./state.js";
import { getThemeConfig } from "./themes.js";
import { isFlashSaleActive, getEffectivePrice } from "./growth.js";

export function getMonthKey(dateKey) {
  return String(dateKey || state.currentDateKey || '').slice(0, 7);
}

export function getUserWishlist() {
  if (state.user && state.userProfile && Array.isArray(state.userProfile.wishlist)) {
    return state.userProfile.wishlist;
  }
  return Array.isArray(state.localWishlist) ? state.localWishlist : [];
}

export function getProductRatingStats(productId) {
  const list = (state.reviews || []).filter(r => r.productId === productId);
  if (!list.length) return { avg: 0, count: 0 };
  const sum = list.reduce((s, r) => s + Number(r.rating || 0), 0);
  return { avg: sum / list.length, count: list.length };
}

// ---------- บัตรสะสมแต้ม (ครบ 10 ดวง กดรับโค้ดเข้ากระเป๋า) ----------
export function renderStampWidgets() {
  const storeBox = document.getElementById('store-stamp-box');
  const profBox = document.getElementById('prof-stamp-box');
  const profWrap = document.getElementById('prof-stamp-wrap');

  const enabled = state.settings.stampEnabled !== false;
  if (profWrap) profWrap.classList.toggle('hidden', !enabled);
  if (!enabled) return;

  const bahtPer = Math.max(0.01, roundMoney(state.settings.stampBahtPerPoint || 20));
  const target = Math.max(1, Number(state.settings.stampRedeemTarget || 10));
  const reward = Math.max(0.01, roundMoney(state.settings.stampRedeemDiscount || 15));

  let html = '';
  if (!state.user || !state.userProfile) {
    html = `
      <div class="text-xs text-slate-600 space-y-2">
        <p>ซื้อทุก <strong>฿${bahtPer}</strong> รับ 1 ดวง · สะสมครบ <strong>${target} ดวง</strong> รับโค้ดลด <strong>฿${reward}</strong> เข้ากระเป๋า!</p>
        <button type="button" onclick="app.openMemberAuth()" class="w-full py-2 rounded-xl bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 font-semibold transition">
          เข้าสู่ระบบเพื่อสะสมแต้ม
        </button>
      </div>`;
  } else {
    const stamps = Math.max(0, Number(state.userProfile.stamps || 0));
    const displayCount = Math.min(stamps, target);
    const pct = Math.min(100, Math.round((displayCount / target) * 100));
    const ready = stamps >= target;

    const slots = Array.from({ length: Math.min(target, 10) }, (_, i) => {
      const filled = i < displayCount;
      return `<div class="h-6 rounded-lg flex items-center justify-center text-xs font-bold border ${filled ? 'bg-amber-400 border-amber-500 text-white shadow-sm' : 'bg-slate-50 border-slate-200 text-slate-300'}">★</div>`;
    }).join('');

    html = `
      <div class="space-y-2">
        <div class="flex items-center justify-between text-xs">
          <span class="font-semibold text-slate-700">แต้มสะสมของคุณ</span>
          <span class="font-bold text-amber-600">${stamps} / ${target} ดวง</span>
        </div>
        <div class="grid grid-cols-5 gap-1.5">${slots}</div>
        <div class="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
          <div class="h-full bg-amber-400 rounded-full transition-all" style="width:${pct}%"></div>
        </div>
        ${ready
          ? `<button type="button" onclick="app.claimStampRewardToBag()" class="w-full mt-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition shadow-sm">
              🎁 ครบ ${target} ดวงแล้ว! กดรับโค้ดลด ฿${reward} เข้ากระเป๋า
            </button>`
          : `<p class="text-[11px] text-slate-500">ซื้อทุก ฿${bahtPer} = 1 ดวง · อีก ${target - stamps} ดวงรับโค้ดลด ฿${reward}</p>`
        }
      </div>`;
  }

  if (storeBox) storeBox.innerHTML = html;
  if (profBox) profBox.innerHTML = html;
}

// ---------- บอร์ดนักช้อปประจำเดือน ----------
export function renderLeaderboardSidebar() {
  const monthEl = document.getElementById('store-leaderboard-month');
  const box = document.getElementById('store-leaderboard-box');
  if (!box) return;

  const mk = getMonthKey(state.currentDateKey);
  if (monthEl) monthEl.textContent = mk;

  const entries = Array.isArray(state.leaderboard?.entries) ? state.leaderboard.entries : [];
  if (!entries.length) {
    box.innerHTML = '<p class="text-xs text-slate-400 text-center py-3">ยังไม่มีอันดับในเดือนนี้ มาประเดิมคนแรกกันเลย!</p>';
    return;
  }

  const medals = ['🥇', '🥈', '🥉', '4.', '5.'];
  box.innerHTML = entries.slice(0, 5).map((e, idx) => {
    const isHidden = state.hiddenLeaderboardUids?.has(e.uid);
    const name = isHidden ? 'นักช้อปปริศนา' : escapeHtml(e.nickname || 'นักเรียน');
    const room = isHidden ? '' : (e.classRoom ? ` (${escapeHtml(e.classRoom)})` : '');
    const avatar = isHidden
      ? '🕵️'
      : renderAvatarContent(e.photoData, getThemeConfig(state.settings.theme).memberFallbackIcon || '👤');

    return `
      <div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 border border-slate-100 text-xs">
        <div class="flex items-center gap-2 min-w-0">
          <span class="w-5 text-center font-bold shrink-0">${medals[idx] || (idx + 1) + '.'}</span>
          <div class="w-7 h-7 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center overflow-hidden text-xs shrink-0 border border-white">
            ${avatar}
          </div>
          <span class="font-medium text-slate-800 truncate">${name}<span class="text-[10px] text-slate-400">${room}</span></span>
        </div>
        <span class="font-bold text-orange-600 shrink-0">฿${roundMoney(e.total).toLocaleString()}</span>
      </div>`;
  }).join('');
}

export async function syncMonthlyLeaderboard() {
  if (!state.isAdmin) return;
  const monthKey = getMonthKey(state.currentDateKey);
  const memberMap = {};
  state.members.forEach(m => { memberMap[m.id] = m; });

  const totals = {};
  state.orders.forEach(o => {
    if (o.isTrashed || !o.userId) return;
    if (o.status !== 'confirmed' && o.status !== 'delivered') return;
    if (getMonthKey(getOrderDateKey(o)) !== monthKey) return;
    totals[o.userId] = roundMoney((totals[o.userId] || 0) + Number(o.total || 0));
  });

  const entries = Object.entries(totals)
    .map(([uid, total]) => {
      const m = memberMap[uid] || {};
      return {
        uid,
        total,
        nickname: m.nickname || 'นักเรียน',
        classRoom: m.classRoom || '',
        photoData: m.photoData || ''
      };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  await setDoc(doc(db, 'leaderboard', monthKey), {
    monthKey,
    entries,
    updatedAt: serverTimestamp()
  });
}

// ---------- หน้าต่างรายละเอียดสินค้า & รีวิว ----------
export function renderProductDetailModal() {
  const modal = document.getElementById('product-detail-modal');
  const body = document.getElementById('product-detail-body');
  if (!modal || !body || modal.classList.contains('hidden') || !state.activeProductModalId) return;

  const p = state.products.find(x => x.id === state.activeProductModalId);
  if (!p) {
    modal.classList.add('hidden');
    return;
  }

  const avail = getShopAvailability();
  const inCart = state.cart[p.id] || 0;
  const out = p.stock <= 0;
  const isFlash = isFlashSaleActive(p);
  const effPrice = getEffectivePrice(p);
  const rating = getProductRatingStats(p.id);
  const reviews = (state.reviews || [])
    .filter(r => r.productId === p.id)
    .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));

  const hasPurchased = !!state.user && (state.myOrders || []).some(o =>
    (o.status === 'confirmed' || o.status === 'delivered') &&
    (o.items || []).some(it => it.productId === p.id || it.name === p.name)
  );

  const starsPicker = [1, 2, 3, 4, 5].map(n => `
    <button type="button" onclick="app.setReviewRating(${n})" class="text-xl ${n <= state.reviewRatingDraft ? 'text-amber-400' : 'text-slate-300'}">★</button>
  `).join('');

  body.innerHTML = `
    <div class="space-y-3.5">
      ${renderProductMedia(p, 'detail')}
      <div>
        <div class="flex items-start justify-between gap-2">
          <h3 class="font-bold text-lg text-slate-900">${escapeHtml(p.name)}</h3>
          <div class="text-right shrink-0">
            ${isFlash
              ? `<p class="font-bold text-lg text-rose-600">⚡฿${effPrice}</p><p class="text-xs text-slate-400 line-through">฿${p.price}</p>`
              : `<p class="font-bold text-lg text-orange-600">฿${p.price}</p>`}
          </div>
        </div>
        <p class="text-xs text-slate-500 mt-0.5">${escapeHtml(p.category || '')} · ${out ? '<span class="text-rose-600 font-semibold">สินค้าหมด</span>' : `คงเหลือ ${p.stock} ชิ้น`}</p>
        ${p.description ? `<p class="text-xs sm:text-sm text-slate-700 mt-2 bg-slate-50 border rounded-xl p-3">${escapeHtml(p.description)}</p>` : ''}
      </div>

      ${out || !avail.canOrder
        ? `<button disabled class="w-full py-2.5 rounded-xl bg-slate-100 text-slate-400 text-sm font-semibold">${out ? 'สินค้าหมดชั่วคราว' : avail.badgeText}</button>`
        : inCart === 0
          ? `<button onclick="app.changeCart('${p.id}', 1)" class="w-full py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition">+ ใส่ตะกร้า (฿${effPrice})</button>`
          : `<div class="flex items-center justify-between bg-orange-500 text-white rounded-xl p-1.5">
              <button onclick="app.changeCart('${p.id}', -1)" class="w-9 h-8 rounded-lg bg-white/20 font-bold">-</button>
              <span class="font-bold text-sm">อยู่ในตะกร้า ${inCart} ชิ้น</span>
              <button onclick="app.changeCart('${p.id}', 1)" class="w-9 h-8 rounded-lg bg-white/20 font-bold">+</button>
            </div>`
      }

      <div class="border-t pt-3 space-y-3">
        <div class="flex items-center justify-between">
          <h4 class="font-bold text-sm text-slate-900">⭐ รีวิวจากเพื่อน (${rating.count})</h4>
          ${rating.count > 0 ? `<span class="text-xs font-bold text-amber-500">★ ${rating.avg.toFixed(1)} / 5.0</span>` : ''}
        </div>

        ${hasPurchased ? `
          <form onsubmit="app.submitProductReview(event)" class="bg-slate-50 border rounded-2xl p-3 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold text-slate-700">ให้คะแนนสินค้านี้:</span>
              <div class="flex gap-0.5">${starsPicker}</div>
            </div>
            <input id="review-comment-input" maxlength="160" placeholder="เขียนรีวิวสั้นๆ เช่น อร่อยมาก คุ้มสุดๆ..." class="w-full px-3 py-2 rounded-xl border bg-white text-xs outline-none focus:ring-2 focus:ring-orange-400">
            <button type="submit" class="w-full py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold">ส่งรีวิว</button>
          </form>` : '<p class="text-[11px] text-slate-400">เฉพาะเพื่อนที่เคยสั่งซื้อสินค้านี้และยืนยันยอดแล้วจึงจะรีวิวได้ครับ</p>'}

        <div class="space-y-2 max-h-52 overflow-y-auto">
          ${reviews.length ? reviews.map(r => `
            <div class="bg-white border rounded-xl p-2.5 text-xs space-y-1">
              <div class="flex items-center justify-between">
                <span class="font-semibold text-slate-800">${escapeHtml(r.authorName || 'นักเรียน')} ${r.authorRoom ? `(${escapeHtml(r.authorRoom)})` : ''}</span>
                <span class="text-amber-500">${'★'.repeat(Number(r.rating || 5))}</span>
              </div>
              ${r.comment ? `<p class="text-slate-600">${escapeHtml(r.comment)}</p>` : ''}
            </div>`).join('') : '<p class="text-center text-xs text-slate-400 py-4">ยังไม่มีรีวิวสำหรับสินค้านี้</p>'}
        </div>
      </div>
    </div>`;
}

// ---------- คำสั่งของ engagement.js ----------
export const engagementActions = {
  async toggleWishlist(productId) {
    if (state.expressMode) return;
    const current = [...getUserWishlist()];
    const idx = current.indexOf(productId);
    if (idx >= 0) current.splice(idx, 1);
    else current.push(productId);

    if (state.user && state.userProfile) {
      await updateDoc(doc(db, 'users', state.user.uid), { wishlist: current }).catch(() => {});
    } else {
      state.localWishlist = current;
      localStorage.setItem('shop_wishlist', JSON.stringify(current));
      window.app?.renderProducts();
    }
  },

  openProductModal(productId) {
    if (state.expressMode) return;
    state.activeProductModalId = productId;
    state.reviewRatingDraft = 5;
    document.getElementById('product-detail-modal')?.classList.remove('hidden');
    renderProductDetailModal();
  },

  closeProductModal() {
    document.getElementById('product-detail-modal')?.classList.add('hidden');
    state.activeProductModalId = null;
  },

  setReviewRating(n) {
    state.reviewRatingDraft = Math.max(1, Math.min(5, Number(n) || 5));
    renderProductDetailModal();
  },

  async submitProductReview(e) {
    e.preventDefault();
    if (!state.user || !state.userProfile || !state.activeProductModalId) return;
    const comment = (document.getElementById('review-comment-input')?.value || '').trim();
    try {
      await addDoc(collection(db, 'reviews'), {
        productId: state.activeProductModalId,
        userId: state.user.uid,
        authorName: state.userProfile.nickname || 'นักเรียน',
        authorRoom: state.userProfile.classRoom || '',
        rating: state.reviewRatingDraft,
        comment,
        createdAt: serverTimestamp()
      });
      const input = document.getElementById('review-comment-input');
      if (input) input.value = '';
    } catch (err) {
      alert('ส่งรีวิวไม่สำเร็จ: ' + err.message);
    }
  },

  async toggleLeaderboardPrivacy(hidden) {
    if (!state.user) return;
    try {
      await setDoc(doc(db, 'leaderboardPrivacy', state.user.uid), { hidden: !!hidden }, { merge: true });
    } catch (err) {
      alert('บันทึกการตั้งค่าไม่สำเร็จ: ' + err.message);
    }
  },

  async adminSyncLeaderboard() {
    try {
      await syncMonthlyLeaderboard();
      alert('ซิงก์อันดับนักช้อปประจำเดือนเรียบร้อยครับ!');
    } catch (err) {
      alert('ซิงก์ไม่สำเร็จ: ' + err.message);
    }
  }
};