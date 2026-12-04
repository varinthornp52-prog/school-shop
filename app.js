import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection, doc, addDoc, setDoc, updateDoc, deleteDoc,
  onSnapshot, query, where, orderBy, runTransaction, serverTimestamp, increment
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db, ADMIN_UID } from "./config.js";
import { escapeHtml, generatePromptPayPayload, compressImage, compressAvatar } from "./utils.js";

const googleProvider = new GoogleAuthProvider();

const state = {
  user: null,
  userProfile: null,
  isAdmin: false,
  authMode: 'login',
  pendingCheckout: false,
  avatarDraft: undefined, // undefined = ไม่เปลี่ยน, '' = ลบรูป, 'data:image/...' = รูปใหม่
  products: [],
  orders: [],
  myOrders: [],
  members: [],
  cart: {},
  selectedCategory: 'ทั้งหมด',
  displayCategories: ['ทั้งหมด'],
  slipBase64: '',
  adminTab: 'picking',
  orderFilter: 'all',
  unsubs: { orders: null, members: null, profile: null, myOrders: null },
  settings: {
    shopName: 'ร้านชำห้อง 5/1',
    promptpayId: '0800000000',
    promptpayName: 'ยังไม่ตั้งชื่อบัญชี (ตั้งในหลังบ้าน)',
    pickupLocation: 'ห้อง ม.5/1 (มารับเองที่ห้อง)',
    inviteCode: 'PRY501',
    cutoffNote: 'ปิดรับออเดอร์ 21.00 น. มารับของพรุ่งนี้ที่ห้อง ม.5/1',
    isOpen: true,
    categories: ['มาม่าดิบ', 'ขนมขบเคี้ยว', 'เครื่องเขียน', 'อื่นๆ']
  }
};

function clearUserListeners() {
  Object.keys(state.unsubs).forEach(k => {
    if (state.unsubs[k]) { state.unsubs[k](); state.unsubs[k] = null; }
  });
}

function renderAvatarContent(photoData, fallbackIcon = '👤') {
  if (photoData && typeof photoData === 'string' && photoData.startsWith('data:image/')) {
    return `<img src="${photoData}" class="w-full h-full object-cover" alt="profile">`;
  }
  return fallbackIcon;
}

// ---------- ระบบ Auth & ฟังข้อมูลแบบ Real-time ----------
onAuthStateChanged(auth, (user) => {
  clearUserListeners();
  state.user = user && !user.isAnonymous ? user : null;
  state.isAdmin = !!state.user && state.user.uid === ADMIN_UID;
  state.userProfile = null;
  state.orders = [];
  state.myOrders = [];
  state.members = [];

  if (!state.user) {
    updateMemberHeaderUI();
    return;
  }

  // ฟังโปรไฟล์สมาชิกของตัวเอง
  state.unsubs.profile = onSnapshot(doc(db, 'users', state.user.uid), (snap) => {
    state.userProfile = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    updateMemberHeaderUI();

    // อัปเดตหน้าต่างดูโปรไฟล์ทันทีถ้ากำลังเปิดอยู่
    if (state.userProfile && !document.getElementById('profile-view-section').classList.contains('hidden')) {
      renderProfileView();
    }

    if (!state.userProfile && !state.isAdmin) {
      window.app.openProfileModal(true, true);
    } else if (state.userProfile && state.pendingCheckout) {
      state.pendingCheckout = false;
      document.getElementById('profile-modal').classList.add('hidden');
      window.app.openCheckout();
    }
  });

  // ฟังออเดอร์ของตัวเอง
  const myQ = query(collection(db, 'orders'), where('userId', '==', state.user.uid));
  state.unsubs.myOrders = onSnapshot(myQ, (snap) => {
    state.myOrders = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    renderMyOrders();
  });

  // ถ้าเป็นแอดมิน -> โหลดออเดอร์ทั้งหมดและรายชื่อสมาชิกทั้งหมด
  if (state.isAdmin) {
    document.getElementById('admin-user-email').textContent = `แอดมิน: ${state.user.email}`;
    const ordQ = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
    state.unsubs.orders = onSnapshot(ordQ, (snap) => {
      state.orders = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderPickingList();
      renderAdminOrders();
    });
    state.unsubs.members = onSnapshot(collection(db, 'users'), (snap) => {
      state.members = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.classRoom || '').localeCompare(b.classRoom || '', 'th') || (a.nickname || '').localeCompare(b.nickname || '', 'th'));
      window.app.renderAdminMembers();
    });
  }
});

// ฟังค่าตั้งค่าร้าน
onSnapshot(doc(db, 'settings', 'shop'), (snap) => {
  if (snap.exists()) {
    const data = snap.data();
    state.settings = {
      ...state.settings,
      ...data,
      categories: Array.isArray(data.categories) && data.categories.length > 0
        ? data.categories
        : state.settings.categories
    };
  }
  applySettingsToUI();
  renderCategories();
  renderAdminCategories();
});

// ฟังรายการสินค้า
onSnapshot(collection(db, 'products'), (snap) => {
  state.products = snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.category || '').localeCompare(b.category || '', 'th') || (a.name || '').localeCompare(b.name || '', 'th'));
  renderCategories();
  renderAdminCategories();
  window.app.renderProducts();
  renderAdminStock();
  updateCartBar();
}, (err) => {
  document.getElementById('products-grid').innerHTML =
    `<div class="col-span-full text-center py-10 text-rose-500 text-sm">เชื่อมต่อฐานข้อมูลไม่ได้ (${escapeHtml(err.message)})</div>`;
});

// ---------- แสดงผลส่วนโปรไฟล์มุมขวาบน & หน้าร้าน ----------
function updateMemberHeaderUI() {
  const loginBtn = document.getElementById('member-login-btn');
  const profBtn = document.getElementById('member-profile-btn');
  const myOrdBtn = document.getElementById('my-orders-btn');
  const avatarWrap = document.getElementById('header-avatar-wrap');
  const nickEl = document.getElementById('header-nickname');

  if (!state.user) {
    loginBtn.classList.remove('hidden');
    profBtn.classList.add('hidden');
    myOrdBtn.classList.add('hidden');
    return;
  }

  loginBtn.classList.add('hidden');
  profBtn.classList.remove('hidden');
  myOrdBtn.classList.remove('hidden');

  if (state.userProfile) {
    avatarWrap.innerHTML = renderAvatarContent(state.userProfile.photoData, '👤');
    nickEl.textContent = state.userProfile.nickname || 'โปรไฟล์';
  } else if (state.isAdmin) {
    avatarWrap.innerHTML = '👑';
    nickEl.textContent = 'แอดมิน';
  } else {
    avatarWrap.innerHTML = '📝';
    nickEl.textContent = 'ลงทะเบียน';
  }
}

function renderProfileView() {
  const p = state.userProfile;
  if (!p) return;
  document.getElementById('prof-view-avatar').innerHTML = renderAvatarContent(p.photoData, '👤');
  document.getElementById('prof-view-nickname').textContent = p.nickname || '-';
  document.getElementById('prof-view-classroom').textContent = p.classRoom || '-';
  document.getElementById('prof-view-firstname').textContent = p.firstName || '-';
  document.getElementById('prof-view-student-id').textContent = p.studentId || '-';
  document.getElementById('prof-view-contact').textContent = p.contact || '-';
  document.getElementById('prof-view-email').textContent = p.email || state.user?.email || '-';
}

function applySettingsToUI() {
  const s = state.settings;
  document.title = s.shopName;
  document.getElementById('header-shop-name').textContent = s.shopName;
  document.getElementById('header-cutoff-note').textContent = s.cutoffNote || '';
  document.getElementById('storefront-pickup-text').textContent = s.pickupLocation || 'ห้อง ม.5/1';
  document.getElementById('checkout-pickup-text').textContent = s.pickupLocation || 'ห้อง ม.5/1';
  document.getElementById('success-pickup-note').textContent =
    `พรุ่งนี้มารับของที่ ${s.pickupLocation || 'ห้อง ม.5/1'} ได้เลยครับ เช็กสถานะได้ที่ปุ่ม "🧾 ออเดอร์"`;

  const badge = document.getElementById('header-status-badge');
  const closedBanner = document.getElementById('closed-banner');
  if (s.isOpen) {
    badge.textContent = 'เปิดรับออเดอร์';
    badge.className = 'text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 shrink-0';
    closedBanner.classList.add('hidden');
  } else {
    badge.textContent = 'ปิดรอบชั่วคราว';
    badge.className = 'text-[11px] font-medium px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 shrink-0';
    closedBanner.classList.remove('hidden');
  }

  document.getElementById('set-shop-name').value = s.shopName || '';
  document.getElementById('set-pickup-location').value = s.pickupLocation || '';
  document.getElementById('set-invite-code').value = s.inviteCode || '';
  document.getElementById('set-promptpay-id').value = s.promptpayId || '';
  document.getElementById('set-promptpay-name').value = s.promptpayName || '';
  document.getElementById('set-cutoff-note').value = s.cutoffNote || '';
  document.getElementById('set-is-open').checked = !!s.isOpen;
}

function renderCategories() {
  const catSet = new Set([
    ...(state.settings.categories || []),
    ...state.products.map(p => p.category).filter(Boolean)
  ]);
  state.displayCategories = ['ทั้งหมด', ...catSet];
  if (!state.displayCategories.includes(state.selectedCategory)) {
    state.selectedCategory = 'ทั้งหมด';
  }
  document.getElementById('category-tabs').innerHTML = state.displayCategories.map((c, idx) => `
    <button onclick="app.selectCategoryByIndex(${idx})"
      class="px-4 py-1.5 rounded-full text-xs font-medium shrink-0 transition ${state.selectedCategory === c ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600'}">
      ${escapeHtml(c)}
    </button>`).join('');
}

function renderAdminCategories() {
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
}

function renderIcon(icon) {
  if (icon && /^https?:\/\//i.test(icon.trim())) {
    return `<img src="${escapeHtml(icon.trim())}" class="w-full h-28 object-cover rounded-xl bg-slate-100" alt="">`;
  }
  return `<div class="w-full h-28 rounded-xl bg-orange-50/70 flex items-center justify-center text-5xl">${escapeHtml(icon || '📦')}</div>`;
}

function updateCartBar() {
  let totalQty = 0, totalPrice = 0;
  for (const [id, qty] of Object.entries(state.cart)) {
    const p = state.products.find(x => x.id === id);
    if (!p || qty <= 0) { delete state.cart[id]; continue; }
    if (qty > p.stock) state.cart[id] = p.stock;
    totalQty += state.cart[id];
    totalPrice += state.cart[id] * p.price;
  }
  const bar = document.getElementById('cart-bar');
  if (totalQty > 0 && state.settings.isOpen && !document.getElementById('storefront-view').classList.contains('hidden')) {
    bar.classList.remove('hidden');
    document.getElementById('cart-count-badge').textContent = totalQty;
    document.getElementById('cart-total-text').textContent = `฿${totalPrice.toLocaleString()}`;
  } else {
    bar.classList.add('hidden');
  }
}

const statusMap = {
  pending: { label: 'รอตรวจสลิป', cls: 'bg-amber-100 text-amber-800' },
  confirmed: { label: 'ยืนยันยอดแล้ว (รอรับของ)', cls: 'bg-blue-100 text-blue-800' },
  delivered: { label: 'รับของแล้ว', cls: 'bg-emerald-100 text-emerald-800' },
  cancelled: { label: 'ยกเลิกแล้ว', cls: 'bg-rose-100 text-rose-700' }
};

function renderMyOrders() {
  const box = document.getElementById('my-orders-list');
  if (!box) return;
  if (!state.myOrders.length) {
    box.innerHTML = '<p class="text-center text-sm text-slate-400 py-8">ยังไม่มีประวัติการสั่งซื้อครับ</p>';
    return;
  }
  box.innerHTML = state.myOrders.map(o => {
    const st = statusMap[o.status] || statusMap.pending;
    const timeStr = o.createdAt?.toDate ? o.createdAt.toDate().toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : 'เมื่อสักครู่';
    return `
      <div class="border rounded-2xl p-3.5 space-y-2 bg-slate-50/70">
        <div class="flex items-center justify-between gap-2">
          <span class="font-bold text-sm text-orange-600">${escapeHtml(o.orderCode || o.id.slice(0, 6))}</span>
          <span class="text-[11px] px-2.5 py-0.5 rounded-full font-medium ${st.cls}">${st.label}</span>
        </div>
        <p class="text-xs text-slate-500">🕒 ${timeStr} · 📍 ${escapeHtml(o.pickup || 'ห้อง ม.5/1')}</p>
        <div class="bg-white rounded-xl p-2.5 text-xs space-y-1 border border-slate-100">
          ${(o.items || []).map(it => `<div class="flex justify-between"><span>${escapeHtml(it.name)} x ${it.qty}</span><span>฿${(it.price * it.qty).toLocaleString()}</span></div>`).join('')}
        </div>
        <div class="flex justify-between items-center text-sm font-bold pt-1">
          <span class="text-xs font-normal text-slate-500">${o.note ? '📝 ' + escapeHtml(o.note) : ''}</span>
          <span>รวม ฿${Number(o.total || 0).toLocaleString()}</span>
        </div>
      </div>`;
  }).join('');
}

// ---------- แสดงผลหลังบ้าน ----------
function renderPickingList() {
  const box = document.getElementById('admin-tab-picking');
  const activeOrders = state.orders.filter(o => o.status === 'pending' || o.status === 'confirmed');
  const totals = {};
  let sumMoney = 0;
  activeOrders.forEach(o => {
    sumMoney += Number(o.total || 0);
    (o.items || []).forEach(it => {
      totals[it.name] = (totals[it.name] || 0) + Number(it.qty || 0);
    });
  });
  const todayKey = 'picked_' + new Date().toISOString().slice(0, 10);
  const pickedMap = JSON.parse(localStorage.getItem(todayKey) || '{}');
  const entries = Object.entries(totals).sort((a, b) => b[1] - a[1]);

  box.innerHTML = `
    <div class="grid grid-cols-2 gap-3">
      <div class="bg-white p-4 rounded-2xl border">
        <p class="text-xs text-slate-500">ออเดอร์ที่รอส่งมอบ</p>
        <p class="text-2xl font-bold text-slate-900">${activeOrders.length} <span class="text-sm font-normal">บิล</span></p>
      </div>
      <div class="bg-white p-4 rounded-2xl border">
        <p class="text-xs text-slate-500">ยอดรวมรอบนี้</p>
        <p class="text-2xl font-bold text-orange-600">฿${sumMoney.toLocaleString()}</p>
      </div>
    </div>
    <div class="bg-white p-4 rounded-2xl border space-y-2">
      <h3 class="font-bold text-sm mb-2">📋 รวมของที่ต้องหยิบจากชั้นที่บ้าน</h3>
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
    </div>`;
}

function renderAdminOrders() {
  const box = document.getElementById('admin-tab-orders');
  const filtered = state.orderFilter === 'all' ? state.orders : state.orders.filter(o => o.status === state.orderFilter);
  const filterBtns = [
    ['all', 'ทั้งหมด'], ['pending', 'รอตรวจสลิป'], ['confirmed', 'ยืนยันแล้ว'], ['delivered', 'รับของแล้ว'], ['cancelled', 'ยกเลิก']
  ].map(([k, lbl]) => `
    <button onclick="app.setOrderFilter('${k}')" class="px-3 py-1.5 rounded-full text-xs font-medium shrink-0 ${state.orderFilter === k ? 'bg-slate-900 text-white' : 'bg-white border text-slate-600'}">${lbl}</button>
  `).join('');

  box.innerHTML = `
    <div class="flex gap-2 overflow-x-auto no-scrollbar pb-1">${filterBtns}</div>
    ${filtered.length === 0 ? '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ไม่มีออเดอร์ในหมวดนี้</div>' :
      filtered.map(o => {
        const st = statusMap[o.status] || statusMap.pending;
        const timeStr = o.createdAt?.toDate ? o.createdAt.toDate().toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : 'เมื่อสักครู่';
        return `
          <div class="bg-white rounded-2xl border p-4 space-y-3">
            <div class="flex items-start justify-between gap-2">
              <div>
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-bold text-sm text-orange-600">${escapeHtml(o.orderCode || o.id.slice(0, 6))}</span>
                  <span class="text-[11px] px-2 py-0.5 rounded-full font-medium ${st.cls}">${st.label}</span>
                </div>
                <p class="font-semibold text-sm mt-1">
                  ${escapeHtml(o.customerName)} ${o.firstName ? `(${escapeHtml(o.firstName)})` : ''} · ${escapeHtml(o.room)}
                  ${o.studentId ? `<span class="text-xs font-normal text-slate-400">· รหัส ${escapeHtml(o.studentId)}</span>` : ''}
                </p>
                <p class="text-xs text-slate-500">💬 ${escapeHtml(o.contact)} · 🕒 ${timeStr}</p>
                ${o.note ? `<p class="text-xs text-amber-700 mt-0.5">📝 ${escapeHtml(o.note)}</p>` : ''}
              </div>
              <span class="font-bold text-lg text-slate-900">฿${Number(o.total || 0).toLocaleString()}</span>
            </div>
            <div class="bg-slate-50 rounded-xl p-2.5 text-xs space-y-1">
              ${(o.items || []).map(it => `<div class="flex justify-between"><span>${escapeHtml(it.name)} x ${it.qty}</span><span>฿${(it.price * it.qty).toLocaleString()}</span></div>`).join('')}
            </div>
            <div class="flex flex-wrap items-center gap-2 pt-1">
              ${o.slipData ? `<button onclick="app.viewSlip('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 font-medium">🧾 ดูสลิป</button>` : ''}
              ${o.status === 'pending' ? `<button onclick="app.updateOrderStatus('${o.id}', 'confirmed')" class="text-xs px-3 py-1.5 rounded-xl bg-blue-600 text-white">✅ ยืนยันยอด</button>` : ''}
              ${o.status === 'confirmed' || o.status === 'pending' ? `<button onclick="app.updateOrderStatus('${o.id}', 'delivered')" class="text-xs px-3 py-1.5 rounded-xl bg-emerald-600 text-white">🎒 มารับของแล้ว</button>` : ''}
              ${o.status !== 'cancelled' ? `<button onclick="app.cancelOrder('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-rose-50 text-rose-600 border border-rose-200">↩️ ยกเลิก & คืนสต็อก</button>` : ''}
            </div>
          </div>`;
      }).join('')}`;
}

function renderAdminStock() {
  const box = document.getElementById('admin-stock-list');
  if (!state.products.length) {
    box.innerHTML = '<div class="bg-white rounded-2xl border p-6 text-center text-sm text-slate-400">ยังไม่มีสินค้า กดปุ่ม "✨ ลงสินค้าตัวอย่าง" ด้านบนเพื่อเริ่มต้นได้เลยครับ</div>';
    return;
  }
  box.innerHTML = state.products.map(p => `
    <div class="bg-white rounded-2xl border p-3 flex items-center justify-between gap-2">
      <div class="min-w-0">
        <p class="font-semibold text-sm truncate">${escapeHtml(p.name)}</p>
        <p class="text-xs text-slate-500">${escapeHtml(p.category)} · ฿${p.price} · คงเหลือ <strong class="${p.stock <= 3 ? 'text-rose-600' : 'text-emerald-600'}">${p.stock}</strong></p>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button onclick="app.adjustStock('${p.id}', -1)" class="w-8 h-8 rounded-lg bg-slate-100 font-bold">-</button>
        <button onclick="app.adjustStock('${p.id}', 1)" class="w-8 h-8 rounded-lg bg-slate-100 font-bold">+</button>
        <button onclick="app.adjustStock('${p.id}', 5)" class="px-2 h-8 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-bold">+5</button>
        <button onclick="app.editProduct('${p.id}')" class="px-2.5 h-8 rounded-lg bg-blue-50 text-blue-700 text-xs">แก้</button>
        <button onclick="app.deleteProduct('${p.id}')" class="px-2.5 h-8 rounded-lg bg-rose-50 text-rose-600 text-xs">ลบ</button>
      </div>
    </div>`).join('');
}

// ---------- ฟังก์ชันที่เรียกจากปุ่ม HTML ----------
window.app = {
  selectCategoryByIndex(idx) {
    state.selectedCategory = state.displayCategories[idx] || 'ทั้งหมด';
    renderCategories();
    this.renderProducts();
  },

  renderProducts() {
    const kw = (document.getElementById('search-input')?.value || '').trim().toLowerCase();
    const list = state.products.filter(p =>
      (state.selectedCategory === 'ทั้งหมด' || p.category === state.selectedCategory) &&
      (!kw || (p.name || '').toLowerCase().includes(kw))
    );
    const grid = document.getElementById('products-grid');
    if (!list.length) {
      grid.innerHTML = '<div class="col-span-full text-center py-12 text-slate-400 text-sm">ไม่พบสินค้าในหมวดนี้</div>';
      return;
    }
    grid.innerHTML = list.map(p => {
      const inCart = state.cart[p.id] || 0;
      const out = p.stock <= 0;
      return `
        <div class="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col justify-between gap-2 ${out ? 'opacity-60' : ''}">
          <div>
            ${renderIcon(p.icon)}
            <p class="font-semibold text-sm text-slate-900 mt-2 line-clamp-2">${escapeHtml(p.name)}</p>
            <div class="flex items-center justify-between mt-1">
              <span class="font-bold text-orange-600">฿${p.price}</span>
              <span class="text-[11px] ${out ? 'text-rose-500 font-semibold' : 'text-slate-400'}">${out ? 'หมดแล้ว' : `เหลือ ${p.stock}`}</span>
            </div>
          </div>
          ${out || !state.settings.isOpen
            ? `<button disabled class="w-full py-2 rounded-xl bg-slate-100 text-slate-400 text-xs font-medium">${out ? 'สินค้าหมด' : 'ปิดรับชั่วคราว'}</button>`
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
  },

  // ---------- ระบบสมาชิก (ล็อกอิน / สมัคร / โปรไฟล์ / รูปโปรไฟล์) ----------
  openMemberAuth() {
    document.getElementById('member-auth-error').classList.add('hidden');
    document.getElementById('member-auth-modal').classList.remove('hidden');
  },

  closeMemberAuth() {
    state.pendingCheckout = false;
    document.getElementById('member-auth-modal').classList.add('hidden');
  },

  switchAuthMode(mode) {
    state.authMode = mode;
    const isReg = mode === 'register';
    document.getElementById('auth-tab-login').className = isReg ? 'py-1.5 rounded-lg text-slate-500' : 'py-1.5 rounded-lg bg-white text-slate-900 shadow-sm';
    document.getElementById('auth-tab-register').className = isReg ? 'py-1.5 rounded-lg bg-white text-slate-900 shadow-sm' : 'py-1.5 rounded-lg text-slate-500';
    document.getElementById('member-auth-submit').textContent = isReg ? 'สมัครสมาชิกใหม่' : 'เข้าสู่ระบบ';
    document.getElementById('member-auth-error').classList.add('hidden');
  },

  async loginWithGoogle() {
    const errEl = document.getElementById('member-auth-error');
    errEl.classList.add('hidden');
    try {
      await signInWithPopup(auth, googleProvider);
      document.getElementById('member-auth-modal').classList.add('hidden');
    } catch (err) {
      if (err.code === 'auth/popup-closed-by-user') return;
      errEl.textContent = 'เปิดหน้าต่าง Google ไม่ได้ (หากเปิดลิงก์จากในแชท IG/LINE ให้กดเปิดใน Chrome/Safari หรือสมัครด้วยอีเมลด้านล่างแทนครับ)';
      errEl.classList.remove('hidden');
    }
  },

  async submitMemberAuth(e) {
    e.preventDefault();
    const errEl = document.getElementById('member-auth-error');
    const btn = document.getElementById('member-auth-submit');
    const email = document.getElementById('member-email').value.trim();
    const pass = document.getElementById('member-password').value;
    errEl.classList.add('hidden');
    btn.disabled = true;

    try {
      if (state.authMode === 'register') {
        await createUserWithEmailAndPassword(auth, email, pass);
      } else {
        await signInWithEmailAndPassword(auth, email, pass);
      }
      document.getElementById('member-auth-modal').classList.add('hidden');
    } catch (err) {
      const msgMap = {
        'auth/email-already-in-use': 'อีเมลนี้สมัครสมาชิกไปแล้ว กรุณากดแท็บ "เข้าสู่ระบบ" ครับ',
        'auth/invalid-credential': 'อีเมลหรือรหัสผ่านไม่ถูกต้องครับ',
        'auth/wrong-password': 'รหัสผ่านไม่ถูกต้องครับ',
        'auth/user-not-found': 'ยังไม่มีบัญชีนี้ กรุณากดแท็บ "สมัครสมาชิกใหม่" ครับ',
        'auth/weak-password': 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษรครับ'
      };
      errEl.textContent = msgMap[err.code] || ('เกิดข้อผิดพลาด: ' + err.message);
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  },

  openProfileModal(isFirstTime = false, startInEdit = false) {
    const hasProfile = !!state.userProfile;
    document.getElementById('profile-close-btn').classList.toggle('hidden', isFirstTime && !hasProfile);

    if (!hasProfile || startInEdit) {
      this.enterProfileEditMode();
    } else {
      document.getElementById('profile-modal-title').textContent = '👤 โปรไฟล์ของฉัน';
      document.getElementById('profile-modal-subtitle').textContent = 'ข้อมูลส่วนตัวสำหรับสั่งซื้อสินค้า';
      renderProfileView();
      document.getElementById('profile-view-section').classList.remove('hidden');
      document.getElementById('profile-edit-section').classList.add('hidden');
    }
    document.getElementById('profile-modal').classList.remove('hidden');
  },

  enterProfileEditMode() {
    const p = state.userProfile;
    state.avatarDraft = undefined;
    document.getElementById('prof-avatar-input').value = '';

    const needInvite = !p && !state.isAdmin && !!(state.settings.inviteCode || '').trim();
    document.getElementById('profile-invite-wrap').classList.toggle('hidden', !needInvite);
    document.getElementById('prof-invite').required = needInvite;
    document.getElementById('prof-invite').value = '';

    document.getElementById('profile-modal-title').textContent = p ? '✏️ แก้ไขข้อมูลส่วนตัว' : '📝 ลงทะเบียนนักเรียนพิริยาลัยฯ';
    document.getElementById('profile-modal-subtitle').textContent = 'ข้อมูลนี้จะถูกกรอกให้อัตโนมัติทุกครั้งที่สั่งซื้อ';
    document.getElementById('profile-cancel-edit-btn').classList.toggle('hidden', !p);
    document.getElementById('profile-logout-edit-btn').classList.toggle('hidden', !!p);

    // ตั้งค่ารูปโปรไฟล์ในโหมดแก้ไข
    const currentPhoto = p?.photoData || '';
    document.getElementById('prof-edit-avatar').innerHTML = renderAvatarContent(currentPhoto, '👤');
    document.getElementById('prof-remove-avatar-btn').classList.toggle('hidden', !currentPhoto);

    if (p) {
      document.getElementById('prof-nickname').value = p.nickname || '';
      document.getElementById('prof-firstname').value = p.firstName || '';
      document.getElementById('prof-grade').value = p.grade || 'ม.5';
      document.getElementById('prof-room').value = p.room || '';
      document.getElementById('prof-student-id').value = p.studentId || '';
      document.getElementById('prof-contact').value = p.contact || '';
    }

    document.getElementById('profile-view-section').classList.add('hidden');
    document.getElementById('profile-edit-section').classList.remove('hidden');
  },

  cancelProfileEdit() {
    if (!state.userProfile) return;
    if (state.pendingCheckout) {
      state.pendingCheckout = false;
      this.closeProfileModal();
      return;
    }
    this.openProfileModal(false, false);
  },

  async handleAvatarSelect(e) {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const compressed = await compressAvatar(file);
      state.avatarDraft = compressed;
      document.getElementById('prof-edit-avatar').innerHTML = renderAvatarContent(compressed, '👤');
      document.getElementById('prof-remove-avatar-btn').classList.remove('hidden');
    } catch {
      alert('อ่านไฟล์รูปไม่สำเร็จ กรุณาลองเลือกรูปใหม่ครับ');
    }
  },

  removeAvatar() {
    state.avatarDraft = '';
    document.getElementById('prof-avatar-input').value = '';
    document.getElementById('prof-edit-avatar').innerHTML = '👤';
    document.getElementById('prof-remove-avatar-btn').classList.add('hidden');
  },

  closeProfileModal() {
    state.pendingCheckout = false;
    document.getElementById('profile-modal').classList.add('hidden');
  },

  async saveProfile(e) {
    e.preventDefault();
    if (!state.user) return;

    const wasNew = !state.userProfile;
    const requiredCode = (state.settings.inviteCode || '').trim().toUpperCase();
    if (wasNew && !state.isAdmin && requiredCode) {
      const typed = document.getElementById('prof-invite').value.trim().toUpperCase();
      if (typed !== requiredCode) {
        return alert('รหัสลับนักเรียนพิริยาลัยฯ ไม่ถูกต้องครับ กรุณาสอบถามรหัสจากเจ้าของร้าน');
      }
    }

    const grade = document.getElementById('prof-grade').value;
    const room = document.getElementById('prof-room').value.trim();
    const data = {
      nickname: document.getElementById('prof-nickname').value.trim(),
      firstName: document.getElementById('prof-firstname').value.trim(),
      grade,
      room,
      classRoom: `${grade}/${room}`,
      studentId: document.getElementById('prof-student-id').value.trim(),
      contact: document.getElementById('prof-contact').value.trim(),
      email: state.user.email || '',
      updatedAt: serverTimestamp()
    };
    if (state.avatarDraft !== undefined) {
      data.photoData = state.avatarDraft;
    }
    if (wasNew) data.createdAt = serverTimestamp();

    try {
      await setDoc(doc(db, 'users', state.user.uid), data, { merge: true });
      state.avatarDraft = undefined;
      if (wasNew || state.pendingCheckout) {
        document.getElementById('profile-modal').classList.add('hidden');
      } else {
        // กลับมาแสดงการ์ดข้อมูลที่อัปเดตแล้ว
        state.userProfile = { ...(state.userProfile || {}), ...data };
        this.openProfileModal(false, false);
      }
    } catch (err) {
      alert('บันทึกข้อมูลไม่สำเร็จ: ' + err.message);
    }
  },

  async logoutMember() {
    await signOut(auth);
    document.getElementById('profile-modal').classList.add('hidden');
  },

  openMyOrders() { document.getElementById('my-orders-modal').classList.remove('hidden'); },
  closeMyOrders() { document.getElementById('my-orders-modal').classList.add('hidden'); },

  // ---------- ชำระเงิน ----------
  openCheckout() {
    if (!state.user) {
      state.pendingCheckout = true;
      this.openMemberAuth();
      return;
    }
    if (!state.userProfile) {
      state.pendingCheckout = true;
      this.openProfileModal(true, true);
      return;
    }

    const itemsEl = document.getElementById('checkout-items');
    let total = 0;
    const rows = [];
    for (const [id, qty] of Object.entries(state.cart)) {
      const p = state.products.find(x => x.id === id);
      if (!p || qty <= 0) continue;
      total += p.price * qty;
      rows.push(`<div class="flex justify-between py-1 border-b border-slate-100">
        <span>${escapeHtml(p.name)} <span class="text-slate-400">x ${qty}</span></span>
        <span class="font-medium">฿${(p.price * qty).toLocaleString()}</span>
      </div>`);
    }
    if (!rows.length) return;

    const u = state.userProfile;
    document.getElementById('checkout-member-info').textContent =
      `${u.nickname} (${u.firstName}) · ${u.classRoom} · รหัส ${u.studentId} · ${u.contact}`;
    document.getElementById('checkout-pickup-text').textContent = state.settings.pickupLocation || 'ห้อง ม.5/1';

    itemsEl.innerHTML = rows.join('');
    document.getElementById('checkout-total').textContent = `฿${total.toLocaleString()}`;

    const qrContainer = document.getElementById('promptpay-qr');
    qrContainer.innerHTML = '';
    const payload = generatePromptPayPayload(state.settings.promptpayId, total);
    if (payload) {
      new QRCode(qrContainer, { text: payload, width: 200, height: 200, correctLevel: QRCode.CorrectLevel.M });
      document.getElementById('promptpay-info').innerHTML =
        `<strong>${escapeHtml(state.settings.promptpayName)}</strong><br>พร้อมเพย์: ${escapeHtml(state.settings.promptpayId)} · ยอด ฿${total.toLocaleString()}`;
    } else {
      qrContainer.innerHTML = '<p class="text-xs text-rose-500 p-4">แอดมินยังไม่ได้ตั้งค่าเบอร์พร้อมเพย์ให้ถูกต้อง</p>';
    }
    document.getElementById('checkout-modal').classList.remove('hidden');
  },

  editProfileFromCheckout() {
    this.closeCheckout();
    state.pendingCheckout = true;
    this.openProfileModal(false, true);
  },

  closeCheckout() { document.getElementById('checkout-modal').classList.add('hidden'); },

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
    if (!state.user || !state.userProfile) return alert('กรุณาเข้าสู่ระบบสมาชิกก่อนสั่งซื้อครับ');
    if (!state.slipBase64) return alert('กรุณาแนบรูปสลิปโอนเงินก่อนครับ');
    const btn = document.getElementById('submit-order-btn');
    btn.disabled = true;
    btn.textContent = 'กำลังตรวจสอบสต็อก & บันทึกออเดอร์...';

    try {
      const cartEntries = Object.entries(state.cart).filter(([, qty]) => qty > 0);
      const orderCode = 'ORD-' + Math.random().toString(36).substring(2, 6).toUpperCase();
      let finalTotal = 0;
      const u = state.userProfile;

      await runTransaction(db, async (tx) => {
        const snaps = [];
        for (const [prodId, qty] of cartEntries) {
          const pRef = doc(db, 'products', prodId);
          const pSnap = await tx.get(pRef);
          if (!pSnap.exists()) throw new Error('ไม่พบสินค้าบางรายการแล้ว');
          const pData = pSnap.data();
          if (pData.stock < qty) throw new Error(`"${pData.name}" เหลือแค่ ${pData.stock} ชิ้นแล้วครับ`);
          snaps.push({ ref: pRef, data: pData, qty, id: prodId });
        }

        const orderItems = [];
        for (const s of snaps) {
          tx.update(s.ref, { stock: s.data.stock - s.qty });
          finalTotal += s.data.price * s.qty;
          orderItems.push({ productId: s.id, name: s.data.name, price: s.data.price, qty: s.qty });
        }

        const orderRef = doc(collection(db, 'orders'));
        tx.set(orderRef, {
          orderCode,
          userId: state.user.uid,
          customerName: u.nickname,
          firstName: u.firstName,
          studentId: u.studentId,
          room: u.classRoom,
          contact: u.contact,
          pickup: state.settings.pickupLocation || 'ห้อง ม.5/1',
          note: document.getElementById('cust-note').value.trim(),
          items: orderItems,
          total: finalTotal,
          slipData: state.slipBase64,
          status: 'pending',
          createdAt: serverTimestamp()
        });
      });

      state.cart = {};
      state.slipBase64 = '';
      document.getElementById('checkout-form').reset();
      document.getElementById('slip-preview').classList.add('hidden');
      this.closeCheckout();
      this.renderProducts();
      updateCartBar();

      document.getElementById('success-order-code').textContent = orderCode;
      document.getElementById('success-order-summary').textContent = `ยอดชำระ ฿${finalTotal.toLocaleString()} · รอตรวจสลิป`;
      document.getElementById('success-modal').classList.remove('hidden');
    } catch (err) {
      alert('ไม่สามารถสั่งซื้อได้: ' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'ยืนยันการสั่งซื้อ';
    }
  },

  closeSuccess() { document.getElementById('success-modal').classList.add('hidden'); },

  // ---------- จัดการระบบหลังบ้าน (เฉพาะแอดมิน) ----------
  openAdmin() {
    if (state.isAdmin) {
      document.getElementById('storefront-view').classList.add('hidden');
      document.getElementById('cart-bar').classList.add('hidden');
      document.getElementById('admin-view').classList.remove('hidden');
    } else {
      document.getElementById('login-error').classList.add('hidden');
      document.getElementById('login-modal').classList.remove('hidden');
    }
  },

  closeLogin() { document.getElementById('login-modal').classList.add('hidden'); },

  async handleAdminLogin(e) {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    const btn = document.getElementById('login-submit-btn');
    errEl.classList.add('hidden');
    btn.disabled = true; btn.textContent = 'กำลังเข้าสู่ระบบ...';
    try {
      const cred = await signInWithEmailAndPassword(
        auth,
        document.getElementById('admin-email').value.trim(),
        document.getElementById('admin-password').value
      );
      if (cred.user.uid !== ADMIN_UID) {
        errEl.textContent = 'บัญชีนี้ไม่มีสิทธิ์แอดมิน (หากคุณคือเจ้าของร้าน เช็ก ADMIN_UID ใน config.js ครับ)';
        errEl.classList.remove('hidden');
        return;
      }
      this.closeLogin();
      document.getElementById('storefront-view').classList.add('hidden');
      document.getElementById('cart-bar').classList.add('hidden');
      document.getElementById('admin-view').classList.remove('hidden');
    } catch {
      errEl.textContent = 'อีเมลหรือรหัสผ่านไม่ถูกต้องครับ';
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false; btn.textContent = 'เข้าสู่ระบบ';
    }
  },

  showStorefront() {
    document.getElementById('admin-view').classList.add('hidden');
    document.getElementById('storefront-view').classList.remove('hidden');
    updateCartBar();
  },

  async logoutAdmin() {
    await signOut(auth);
    this.showStorefront();
  },

  switchAdminTab(tab) {
    state.adminTab = tab;
    ['picking', 'orders', 'stock', 'members', 'settings'].forEach(t => {
      document.getElementById('admin-tab-' + t).classList.toggle('hidden', t !== tab);
      const btn = document.getElementById('tab-btn-' + t);
      btn.className = t === tab ? 'py-2.5 rounded-xl bg-orange-500 text-white' : 'py-2.5 rounded-xl bg-white border text-slate-600';
    });
  },

  togglePicked(name) {
    const key = 'picked_' + new Date().toISOString().slice(0, 10);
    const map = JSON.parse(localStorage.getItem(key) || '{}');
    map[name] = !map[name];
    localStorage.setItem(key, JSON.stringify(map));
    renderPickingList();
  },

  setOrderFilter(f) { state.orderFilter = f; renderAdminOrders(); },

  viewSlip(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o?.slipData) return;
    document.getElementById('slip-modal-img').src = o.slipData;
    document.getElementById('slip-modal').classList.remove('hidden');
  },

  async updateOrderStatus(orderId, status) {
    await updateDoc(doc(db, 'orders', orderId), { status });
  },

  async cancelOrder(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o || o.status === 'cancelled') return;
    if (!confirm(`ยืนยันยกเลิกออเดอร์ ${o.orderCode} และคืนสต็อกทั้งหมด?`)) return;
    await updateDoc(doc(db, 'orders', orderId), { status: 'cancelled' });
    for (const it of (o.items || [])) {
      try { await updateDoc(doc(db, 'products', it.productId), { stock: increment(it.qty) }); } catch {}
    }
  },

  // ---------- จัดการสมาชิกในหลังบ้าน (พร้อมโชว์รูปโปรไฟล์) ----------
  renderAdminMembers() {
    const countEl = document.getElementById('admin-members-count');
    const listEl = document.getElementById('admin-members-list');
    if (!listEl) return;

    const kw = (document.getElementById('admin-members-search')?.value || '').trim().toLowerCase();
    const list = state.members.filter(m =>
      !kw ||
      (m.nickname || '').toLowerCase().includes(kw) ||
      (m.firstName || '').toLowerCase().includes(kw) ||
      (m.classRoom || '').toLowerCase().includes(kw) ||
      (m.studentId || '').toLowerCase().includes(kw)
    );
    countEl.textContent = `ทั้งหมด ${state.members.length} คน`;

    if (!list.length) {
      listEl.innerHTML = '<div class="bg-white rounded-2xl border p-8 text-center text-sm text-slate-400">ยังไม่มีรายชื่อสมาชิกครับ</div>';
      return;
    }
    listEl.innerHTML = list.map(m => `
      <div class="bg-white rounded-2xl border p-3.5 flex items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-10 h-10 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center overflow-hidden shrink-0 text-lg border border-orange-200">
            ${renderAvatarContent(m.photoData, '👤')}
          </div>
          <div class="min-w-0">
            <p class="font-semibold text-sm text-slate-900 truncate">
              ${escapeHtml(m.nickname)} (${escapeHtml(m.firstName)})
              <span class="text-xs font-medium px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 ml-1">${escapeHtml(m.classRoom)}</span>
            </p>
            <p class="text-xs text-slate-500 mt-0.5 truncate">รหัส ${escapeHtml(m.studentId)} · ${escapeHtml(m.contact)} · ${escapeHtml(m.email)}</p>
          </div>
        </div>
        <button onclick="app.deleteMember('${m.id}')" class="shrink-0 text-xs px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-100">ลบ</button>
      </div>`).join('');
  },

  async deleteMember(uid) {
    if (!confirm('ลบข้อมูลสมาชิกคนนี้ออกจากระบบ?')) return;
    await deleteDoc(doc(db, 'users', uid));
  },

  // ---------- จัดการประเภทสินค้า ----------
  async addCategory(e) {
    e.preventDefault();
    const input = document.getElementById('new-cat-name');
    const name = input.value.trim();
    if (!name) return;
    if (name === 'ทั้งหมด' || state.settings.categories.includes(name)) {
      return alert('มีประเภทสินค้านี้อยู่แล้วครับ');
    }
    try {
      const next = [...state.settings.categories, name];
      await setDoc(doc(db, 'settings', 'shop'), { categories: next }, { merge: true });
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
    if (newName === 'ทั้งหมด' || state.settings.categories.includes(newName)) {
      return alert('ชื่อประเภทนี้ซ้ำกับที่มีอยู่แล้วครับ');
    }
    try {
      const next = [...state.settings.categories];
      next[idx] = newName;
      await setDoc(doc(db, 'settings', 'shop'), { categories: next }, { merge: true });
      const affected = state.products.filter(p => p.category === oldName);
      for (const p of affected) {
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
      for (const p of affected) {
        await updateDoc(doc(db, 'products', p.id), { category: fallback });
      }
    } catch (err) {
      alert('ลบหมวดหมู่ไม่สำเร็จ: ' + err.message);
    }
  },

  // ---------- จัดการสินค้า ----------
  async saveProduct(e) {
    e.preventDefault();
    const id = document.getElementById('prod-id').value;
    const data = {
      name: document.getElementById('prod-name').value.trim(),
      category: document.getElementById('prod-category').value,
      price: Number(document.getElementById('prod-price').value),
      stock: Number(document.getElementById('prod-stock').value),
      icon: document.getElementById('prod-icon').value.trim() || '📦'
    };
    try {
      if (id) await updateDoc(doc(db, 'products', id), data);
      else await addDoc(collection(db, 'products'), data);
      this.resetProductForm();
    } catch (err) {
      alert('บันทึกไม่สำเร็จ: ' + err.message);
    }
  },

  editProduct(id) {
    const p = state.products.find(x => x.id === id);
    if (!p) return;
    document.getElementById('prod-id').value = p.id;
    document.getElementById('prod-name').value = p.name;
    const catSelect = document.getElementById('prod-category');
    if (![...catSelect.options].some(o => o.value === p.category)) {
      const opt = document.createElement('option');
      opt.value = p.category; opt.textContent = p.category;
      catSelect.appendChild(opt);
    }
    catSelect.value = p.category;
    document.getElementById('prod-price').value = p.price;
    document.getElementById('prod-stock').value = p.stock;
    document.getElementById('prod-icon').value = p.icon || '';
    document.getElementById('product-form-title').textContent = '✏️ แก้ไขสินค้า';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  resetProductForm() {
    document.getElementById('product-form').reset();
    document.getElementById('prod-id').value = '';
    document.getElementById('product-form-title').textContent = '➕ เพิ่มสินค้าใหม่';
  },

  async adjustStock(id, delta) {
    const p = state.products.find(x => x.id === id);
    if (!p) return;
    await updateDoc(doc(db, 'products', id), { stock: Math.max(0, p.stock + delta) });
  },

  async deleteProduct(id) {
    if (!confirm('ลบสินค้านี้ออกจากร้าน?')) return;
    await deleteDoc(doc(db, 'products', id));
  },

  async seedSampleProducts() {
    if (!confirm('เพิ่มสินค้าตัวอย่าง 6 รายการลงฐานข้อมูล?')) return;
    const samples = [
      { name: 'มาม่าหมูสับ (ซอง)', category: 'มาม่าดิบ', price: 8, stock: 20, icon: '🍜' },
      { name: 'ไวไวรสปรุงสำเร็จ', category: 'มาม่าดิบ', price: 8, stock: 15, icon: '🥢' },
      { name: 'เลย์รสมันฝรั่งแท้ (ซองเล็ก)', category: 'ขนมขบเคี้ยว', price: 12, stock: 12, icon: '🥔' },
      { name: 'ปาร์ตี้รสคาราเมล', category: 'ขนมขบเคี้ยว', price: 10, stock: 10, icon: '🍿' },
      { name: 'ปากกาลูกลื่นน้ำเงิน 0.5', category: 'เครื่องเขียน', price: 10, stock: 15, icon: '🖊️' },
      { name: 'ลิควิดเทปลบคำผิด', category: 'เครื่องเขียน', price: 25, stock: 8, icon: '📎' }
    ];
    try {
      for (const item of samples) await addDoc(collection(db, 'products'), item);
      alert('ลงสินค้าตัวอย่างเรียบร้อยครับ!');
    } catch (err) {
      alert('เพิ่มไม่ได้: ' + err.message);
    }
  },

  async saveSettings(e) {
    e.preventDefault();
    try {
      await setDoc(doc(db, 'settings', 'shop'), {
        shopName: document.getElementById('set-shop-name').value.trim(),
        pickupLocation: document.getElementById('set-pickup-location').value.trim(),
        inviteCode: document.getElementById('set-invite-code').value.trim().toUpperCase(),
        promptpayId: document.getElementById('set-promptpay-id').value.trim(),
        promptpayName: document.getElementById('set-promptpay-name').value.trim(),
        cutoffNote: document.getElementById('set-cutoff-note').value.trim(),
        isOpen: document.getElementById('set-is-open').checked
      }, { merge: true });
      alert('บันทึกการตั้งค่าร้านเรียบร้อยครับ!');
    } catch (err) {
      alert('บันทึกไม่ได้: ' + err.message);
    }
  }
};