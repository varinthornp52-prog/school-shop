import {
  doc, setDoc, updateDoc, deleteDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./config.js";
import { escapeHtml } from "./utils.js";
import {
  state,
  getOrderDateKey,
  renderAvatarContent,
  renderProductMedia,
  getShopAvailability
} from "./state.js";

const THAI_MONTHS_FULL = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
];

export function getMonthKey(dateKey) {
  return String(dateKey || state.currentDateKey).slice(0, 7);
}

export function formatThaiMonthLabel(monthKey) {
  const [y, m] = String(monthKey || '').split('-').map(Number);
  if (!y || !m) return '';
  return `${THAI_MONTHS_FULL[m - 1]} ${y + 543}`;
}

export function getUserWishlist() {
  if (state.user && state.userProfile && Array.isArray(state.userProfile.wishlist)) {
    return state.userProfile.wishlist;
  }
  return Array.isArray(state.localWishlist) ? state.localWishlist : [];
}

export function getProductRatingStats(productId) {
  const list = state.reviews.filter(r => r.productId === productId);
  if (!list.length) return { avg: 0, count: 0 };
  const sum = list.reduce((s, r) => s + Number(r.rating || 0), 0);
  return { avg: sum / list.length, count: list.length };
}

export function hasUserPurchasedProduct(productId, productName = '') {
  if (!state.user) return false;
  if (state.isAdmin) return true;
  return state.myOrders.some(o =>
    !o.isTrashed &&
    (o.status === 'confirmed' || o.status === 'delivered') &&
    (o.items || []).some(it => it.productId === productId || (productName && it.name === productName))
  );
}

// ---------- 1. บัตรสะสมแต้ม (Stamp Card) ----------
export function buildStampCardHTML(compact = false) {
  const target = Math.max(1, Number(state.settings.stampRedeemTarget || 10));
  const bahtPer = Math.max(1, Number(state.settings.stampBahtPerPoint || 20));
  const reward = Math.max(1, Number(state.settings.stampRedeemDiscount || 15));

  if (!state.user || !state.userProfile) {
    return `
      <div class="text-center py-2 space-y-2">
        <p class="text-xs text-slate-600">ซื้อครบทุก <strong>฿${bahtPer}</strong> รับ <strong>1 ดวง</strong><br>สะสมครบ <strong>${target} ดวง</strong> แลกส่วนลด <strong>฿${reward}</strong></p>
        <button onclick="app.openMemberAuth()" class="w-full py-1.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold transition">
          เข้าสู่ระบบเพื่อสะสมแต้ม
        </button>
      </div>`;
  }

  const stamps = Math.max(0, Number(state.userProfile.stamps || 0));
  const filled = Math.min(target, stamps);
  const canRedeem = stamps >= target;
  const slots = [];
  for (let i = 0; i < target; i++) {
    const active = i < filled;
    slots.push(`
      <div class="aspect-square rounded-full flex items-center justify-center text-xs font-bold border ${
        active
          ? 'bg-orange-500 text-white border-orange-500 shadow-sm'
          : 'bg-slate-50 text-slate-300 border-dashed border-slate-300'
      }">${active ? '★' : i + 1}</div>`);
  }

  return `
    <div class="space-y-2.5">
      <div class="flex items-center justify-between text-xs">
        <span class="text-slate-500">แต้มสะสมของคุณ</span>
        <span class="font-bold text-sm ${canRedeem ? 'text-emerald-600' : 'text-orange-600'}">${stamps} / ${target} ดวง</span>
      </div>
      <div class="grid ${target <= 5 ? 'grid-cols-5' : 'grid-cols-5'} gap-1.5">${slots.join('')}</div>
      <p class="text-[11px] ${canRedeem ? 'text-emerald-700 font-semibold bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 rounded-xl text-center' : 'text-slate-500'}">
        ${canRedeem
          ? `🎉 แลกส่วนลด ฿${reward} ได้เลยตอนชำระเงิน!`
          : `ซื้อทุก ฿${bahtPer} = 1 ดวง (รับแต้มหลังตรวจสลิป) · ขาดอีก ${target - stamps} ดวงแลก ฿${reward}`}
      </p>
      ${!compact ? '' : ''}
    </div>`;
}

export function renderStampWidgets() {
  const sidebarEl = document.getElementById('store-stamp-box');
  if (sidebarEl) sidebarEl.innerHTML = buildStampCardHTML(true);
  const profEl = document.getElementById('prof-stamp-box');
  if (profEl) profEl.innerHTML = buildStampCardHTML(false);
}

// ---------- 2. บอร์ดนักช้อปประจำเดือน (Top Spender Leaderboard) ----------
export function renderLeaderboardSidebar() {
  const box = document.getElementById('store-leaderboard-box');
  const titleEl = document.getElementById('store-leaderboard-month');
  if (!box) return;

  const monthKey = getMonthKey(state.currentDateKey);
  if (titleEl) titleEl.textContent = formatThaiMonthLabel(monthKey);

  const entries = Array.isArray(state.leaderboard?.entries) ? state.leaderboard.entries : [];
  if (!entries.length) {
    box.innerHTML = '<p class="text-xs text-slate-400 text-center py-3">ยังไม่มีอันดับในเดือนนี้ มาเป็นอันดับ 1 กันเลย!</p>';
    return;
  }

  const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
  box.innerHTML = entries.slice(0, 5).map((item, idx) => {
    const isHidden = state.hiddenLeaderboardUids.has(item.userId);
    const displayName = isHidden ? 'นักช้อปปริศนา' : (item.nickname || 'สมาชิก');
    const avatarHtml = isHidden ? '🕵️' : renderAvatarContent(item.photoData, '👤');
    const isMe = state.user && state.user.uid === item.userId;
    return `
      <div class="flex items-center justify-between gap-2 p-2 rounded-xl ${isMe ? 'bg-orange-50 border border-orange-200' : 'bg-slate-50'}">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-sm shrink-0 w-5 text-center">${medals[idx] || (idx + 1)}</span>
          <div class="w-7 h-7 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center overflow-hidden text-xs shrink-0 border border-white shadow-sm">
            ${avatarHtml}
          </div>
          <div class="min-w-0">
            <p class="text-xs font-semibold text-slate-900 truncate">${escapeHtml(displayName)}${isMe ? ' (คุณ)' : ''}</p>
            <p class="text-[10px] text-slate-500">${escapeHtml(item.classRoom || '-')} · ${item.orderCount} บิล</p>
          </div>
        </div>
        <span class="text-xs font-bold text-orange-600 shrink-0">฿${Number(item.totalSpent || 0).toLocaleString()}</span>
      </div>`;
  }).join('');
}

// ฟังก์ชันฝั่งแอดมิน: คำนวณยอดนักช้อปเดือนปัจจุบันแล้วบันทึกขึ้น leaderboard/{YYYY-MM}
export async function syncMonthlyLeaderboard() {
  if (!state.isAdmin) return;
  const monthKey = getMonthKey(state.currentDateKey);
  const memberMap = {};
  state.members.forEach(m => { memberMap[m.id] = m; });

  const totals = {};
  state.orders.forEach(o => {
    if (o.isTrashed || !o.userId) return;
    if (o.status !== 'confirmed' && o.status !== 'delivered') return;
    if (getOrderDateKey(o).slice(0, 7) !== monthKey) return;

    if (!totals[o.userId]) {
      const m = memberMap[o.userId];
      totals[o.userId] = {
        userId: o.userId,
        nickname: m?.nickname || o.customerName || 'สมาชิก',
        classRoom: m?.classRoom || o.room || '',
        photoData: m?.photoData || '',
        totalSpent: 0,
        orderCount: 0
      };
    }
    totals[o.userId].totalSpent += Number(o.total || 0);
    totals[o.userId].orderCount += 1;
  });

  const topEntries = Object.values(totals)
    .sort((a, b) => b.totalSpent - a.totalSpent || b.orderCount - a.orderCount)
    .slice(0, 5);

  try {
    await setDoc(doc(db, 'leaderboard', monthKey), {
      monthKey,
      entries: topEntries,
      updatedAt: serverTimestamp()
    });
  } catch {}
}

// ---------- 3. หน้าต่างรายละเอียดสินค้า & รีวิว (Product Detail & Reviews) ----------
export function renderProductDetailModal() {
  const modal = document.getElementById('product-detail-modal');
  const body = document.getElementById('product-detail-body');
  if (!modal || !body || !state.activeProductModalId) return;

  const p = state.products.find(x => x.id === state.activeProductModalId);
  if (!p) {
    modal.classList.add('hidden');
    return;
  }

  const stats = getProductRatingStats(p.id);
  const wishlist = getUserWishlist();
  const isFav = wishlist.includes(p.id);
  const avail = getShopAvailability();
  const inCart = state.cart[p.id] || 0;
  const out = p.stock <= 0;

  const prodReviews = state.reviews
    .filter(r => r.productId === p.id)
    .sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));

  const myReview = state.user ? prodReviews.find(r => r.userId === state.user.uid) : null;
  const canReview = hasUserPurchasedProduct(p.id, p.name);

  const starButtons = [1, 2, 3, 4, 5].map(n => `
    <button type="button" onclick="app.setReviewRating(${n})" class="text-2xl leading-none transition ${n <= state.reviewRatingDraft ? 'text-amber-400 scale-110' : 'text-slate-300'}">★</button>
  `).join('');

  body.innerHTML = `
    <div class="space-y-4">
      <div class="relative">
        ${renderProductMedia(p, 'h-48')}
        <button onclick="app.toggleWishlist('${p.id}')" title="บันทึกของโปรด"
          class="absolute top-2 right-2 z-10 w-9 h-9 rounded-full bg-white/90 hover:bg-white shadow flex items-center justify-center text-lg transition">
          ${isFav ? '❤️' : '🤍'}
        </button>
      </div>

      <div class="space-y-1">
        <div class="flex items-start justify-between gap-2">
          <div>
            <h3 class="font-bold text-lg text-slate-900">${escapeHtml(p.name)}</h3>
            <p class="text-xs text-slate-500">${escapeHtml(p.category)} · ${out ? 'สินค้าหมด' : `คงเหลือ ${p.stock} ชิ้น`}</p>
          </div>
          <span class="font-bold text-xl text-orange-600 shrink-0">฿${p.price}</span>
        </div>
        <div class="flex items-center gap-1.5 text-xs pt-0.5">
          <span class="text-amber-500 font-bold">${stats.count > 0 ? `★ ${stats.avg.toFixed(1)}` : '☆ ยังไม่มีคะแนน'}</span>
          <span class="text-slate-400">(${stats.count} รีวิว)</span>
        </div>
      </div>

      ${p.description ? `
        <div class="p-3 rounded-2xl bg-amber-50/80 border border-amber-200 text-xs text-amber-900 whitespace-pre-line">
          <p class="font-bold mb-0.5">📦 รายละเอียดสินค้า / ในเซต:</p>
          ${escapeHtml(p.description)}
        </div>` : ''}

      <div>
        ${out || !avail.canOrder
          ? `<button disabled class="w-full py-2.5 rounded-xl bg-slate-100 text-slate-400 text-sm font-medium">${out ? 'สินค้าหมด' : avail.badgeText}</button>`
          : inCart === 0
            ? `<button onclick="app.changeCart('${p.id}', 1)" class="w-full py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold transition">+ ใส่ตะกร้า (฿${p.price})</button>`
            : `<div class="flex items-center justify-between bg-orange-500 text-white rounded-xl p-1.5">
                <button onclick="app.changeCart('${p.id}', -1)" class="w-9 h-9 rounded-lg bg-white/20 font-bold text-lg">-</button>
                <span class="font-bold text-sm">อยู่ในตะกร้าแล้ว ${inCart} ชิ้น</span>
                <button onclick="app.changeCart('${p.id}', 1)" class="w-9 h-9 rounded-lg bg-white/20 font-bold text-lg">+</button>
              </div>`}
      </div>

      <!-- ส่วนเขียนรีวิว -->
      <div class="border-t pt-4 space-y-3">
        <h4 class="font-bold text-sm text-slate-900">💬 รีวิวจากเพื่อนที่เคยซื้อ (${prodReviews.length})</h4>

        ${canReview ? `
          <form onsubmit="app.submitProductReview(event)" class="bg-slate-50 border rounded-2xl p-3 space-y-2.5">
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold text-slate-700">${myReview ? '✏️ แก้ไขรีวิวของคุณ' : '⭐ ให้คะแนนสินค้านี้'}</span>
              <div class="flex gap-1">${starButtons}</div>
            </div>
            <div class="flex gap-2">
              <input id="review-comment-input" maxlength="120" value="${escapeHtml(myReview?.comment || '')}"
                placeholder="เขียนรีวิวสั้นๆ เช่น อร่อยมาก เผ็ดกำลังดี..."
                class="flex-1 min-w-0 px-3 py-2 rounded-xl border bg-white text-xs outline-none focus:ring-2 focus:ring-orange-400">
              <button type="submit" class="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shrink-0">
                ${myReview ? 'อัปเดต' : 'ส่งรีวิว'}
              </button>
            </div>
          </form>` : `
          <p class="text-xs text-slate-500 bg-slate-50 border rounded-xl p-2.5 text-center">
            ${state.user ? '🛒 ซื้อสินค้านี้และรอตรวจสลิปก่อน จึงจะเขียนรีวิวได้ครับ' : '👤 เข้าสู่ระบบและซื้อสินค้านี้ก่อน จึงจะเขียนรีวิวได้ครับ'}
          </p>`}

        <div class="space-y-2 max-h-56 overflow-y-auto">
          ${prodReviews.length === 0
            ? '<p class="text-xs text-slate-400 text-center py-4">ยังไม่มีรีวิวสำหรับสินค้านี้</p>'
            : prodReviews.map(r => {
                const canDel = state.isAdmin || (state.user && state.user.uid === r.userId);
                const starsText = '★'.repeat(Number(r.rating || 5)) + '☆'.repeat(5 - Number(r.rating || 5));
                return `
                  <div class="border rounded-xl p-2.5 bg-white space-y-1">
                    <div class="flex items-center justify-between gap-2">
                      <div class="flex items-center gap-1.5 min-w-0">
                        <span class="text-xs font-semibold text-slate-800 truncate">${escapeHtml(r.authorName || 'นักเรียน')}</span>
                        ${r.authorRoom ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-orange-50 text-orange-700">${escapeHtml(r.authorRoom)}</span>` : ''}
                      </div>
                      <div class="flex items-center gap-2 shrink-0">
                        <span class="text-xs text-amber-500 tracking-tighter">${starsText}</span>
                        ${canDel ? `<button onclick="app.deleteProductReview('${r.id}')" class="text-[10px] text-rose-500 hover:underline">ลบ</button>` : ''}
                      </div>
                    </div>
                    ${r.comment ? `<p class="text-xs text-slate-600">${escapeHtml(r.comment)}</p>` : ''}
                  </div>`;
              }).join('')}
        </div>
      </div>
    </div>`;
}

// ---------- คำสั่งที่ผูกกับปุ่มใน HTML (รวมเข้า window.app ใน app.js) ----------
export const engagementActions = {
  async toggleWishlist(productId) {
    const current = [...getUserWishlist()];
    const idx = current.indexOf(productId);
    if (idx >= 0) current.splice(idx, 1);
    else current.push(productId);

    if (state.user && state.userProfile) {
      try {
        state.userProfile.wishlist = current;
        this.renderProducts();
        if (state.activeProductModalId === productId) renderProductDetailModal();
        await updateDoc(doc(db, 'users', state.user.uid), { wishlist: current });
      } catch (err) {
        alert('บันทึกของโปรดไม่สำเร็จ: ' + err.message);
      }
    } else {
      state.localWishlist = current;
      localStorage.setItem('shop_wishlist', JSON.stringify(current));
      this.renderProducts();
      if (state.activeProductModalId === productId) renderProductDetailModal();
    }
  },

  openProductModal(productId) {
    state.activeProductModalId = productId;
    const myReview = state.user ? state.reviews.find(r => r.productId === productId && r.userId === state.user.uid) : null;
    state.reviewRatingDraft = myReview ? Number(myReview.rating || 5) : 5;
    renderProductDetailModal();
    document.getElementById('product-detail-modal').classList.remove('hidden');
  },

  closeProductModal() {
    state.activeProductModalId = null;
    document.getElementById('product-detail-modal').classList.add('hidden');
  },

  setReviewRating(stars) {
    state.reviewRatingDraft = stars;
    renderProductDetailModal();
  },

  async submitProductReview(e) {
    e.preventDefault();
    if (!state.user || !state.activeProductModalId) return;
    const p = state.products.find(x => x.id === state.activeProductModalId);
    if (!p) return;
    if (!hasUserPurchasedProduct(p.id, p.name)) {
      return alert('รีวิวได้เฉพาะสินค้าที่คุณเคยสั่งซื้อและยืนยันสลิปแล้วครับ');
    }

    const comment = (document.getElementById('review-comment-input')?.value || '').trim();
    const reviewId = `${p.id}_${state.user.uid}`;
    try {
      await setDoc(doc(db, 'reviews', reviewId), {
        productId: p.id,
        userId: state.user.uid,
        authorName: state.userProfile?.nickname || (state.isAdmin ? 'เจ้าของร้าน' : 'นักเรียน'),
        authorRoom: state.userProfile?.classRoom || '',
        rating: state.reviewRatingDraft,
        comment,
        updatedAt: serverTimestamp()
      });
    } catch (err) {
      alert('บันทึกรีวิวไม่สำเร็จ: ' + err.message);
    }
  },

  async deleteProductReview(reviewId) {
    if (!confirm('ลบรีวิวนี้?')) return;
    try {
      await deleteDoc(doc(db, 'reviews', reviewId));
    } catch (err) {
      alert('ลบรีวิวไม่สำเร็จ: ' + err.message);
    }
  },

  async toggleLeaderboardPrivacy(isHidden) {
    if (!state.user) return;
    try {
      await setDoc(doc(db, 'leaderboardPrivacy', state.user.uid), {
        hidden: !!isHidden,
        updatedAt: serverTimestamp()
      });
    } catch (err) {
      alert('บันทึกการตั้งค่าไม่สำเร็จ: ' + err.message);
    }
  },

  async adminSyncLeaderboard() {
    await syncMonthlyLeaderboard();
    alert('อัปเดตบอร์ดนักช้อปประจำเดือนเรียบร้อยครับ!');
  }
};