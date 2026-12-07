import {
  collection, doc, setDoc, updateDoc, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./config.js";
import { escapeHtml, getBangkokNow } from "./utils.js";
import {
  isSelectableDeliveryDate,
  getFirstAvailableDeliveryDate,
  formatThaiDate,
  buildCalendarHTML
} from "./calendar.js";
import {
  state,
  statusMap,
  reqStatusMap,
  roundMoney,
  renderAvatarContent,
  renderProductThumb,
  getShopAvailability
} from "./state.js";
import { getThemeEffectLevel, setThemeEffectLevel } from "./themes.js";

// ---------- 1. ข้อมูล Update Log ----------
export const UPDATE_LOGS = [
  {
    version: 'v2.6',
    date: '7 ธ.ค. 2569',
    badge: 'ล่าสุด',
    items: [
      '🎫 สะสมดาวครบ 10 ดวง กดรับโค้ดส่วนลดแบบใช้ครั้งเดียวเข้ากระเป๋า (🎒) แล้วเริ่มสะสมรอบใหม่ได้ทันที',
      '🎛️ เพิ่มตัวกรองค้นหาสินค้า (เรียงราคา, ใหม่สุด/เก่าสุด, ขายดีสุด, ช่วงราคา และเฉพาะสินค้ามีโปรโมชัน)',
      '🗂️ เพิ่มหมวดใหญ่ (เช่น อาหารและขนม, ของใช้ส่วนตัว, อาหารสัตว์) และเลือกหมวดตอนสุ่มตามงบได้',
      '🔔 เพิ่มปุ่ม "อยากได้! เตือนเมื่อของเข้า" สำหรับสินค้าหมดสต็อก, แถบประกาศด่วนหน้าร้าน และบัตรรับของ (Pickup Pass)',
      '🛠️ อัปเกรดหลังบ้าน: การ์ดสินค้าพร้อมรูปในหน้าออเดอร์, เช็กลิสต์จัดของรายถุง และแจ้งเตือนสต็อกใกล้หมด'
    ]
  },
  {
    version: 'v2.5',
    date: '7 ธ.ค. 2569',
    badge: '',
    items: [
      '🎒 เพิ่มระบบ "กระเป๋าของฉัน" เก็บของแถมและโค้ดส่วนลด กดเลือกวันจัดส่งของแถมได้เองเมื่อพร้อม',
      '💬 เพิ่มแชทติดต่อแอดมิน 1 ต่อ 1 บันทึกประวัติครบ แสดงเวลาและสถานะ "อ่านแล้ว"',
      '⚙️ เปลี่ยนปุ่มฟันเฟืองเป็นเมนูตั้งค่าลูกค้า (คู่มือการใช้งาน, ประวัติรีเควสต์, ปรับความละเอียดธีม 0–100%)',
      '📦 ปรับโควตารายวันเป็นระบบ "ความจุ" ตามขนาดสินค้าจริง และเพิ่มส่วนลดแบบเป็นช่วงรายสินค้า'
    ]
  },
  {
    version: 'v2.4',
    date: '6 ธ.ค. 2569',
    badge: '',
    items: [
      '📱 ปรับหน้าร้านเป็น 3 คอลัมน์บนมือถือ พร้อมแถบสินค้าพิเศษ (แนะนำ/ขายดี/มาใหม่/ราคาพิเศษ) ไม่ซ้ำแถวปกติ',
      '🎲 เพิ่มตัวสุ่มจัดเซตตามงบ, Flash Sale นับถอยหลัง, แถบความคืบหน้าหน้าตะกร้า และรหัสชวนเพื่อน',
      '🎄 เพิ่มระบบธีมเทศกาล (คริสต์มาส / ปีใหม่ / วาเลนไทน์) และสิทธิ์ลบรีเควสต์ตัวเองภายใน 7 วัน'
    ]
  },
  {
    version: 'v2.3',
    date: '5 ธ.ค. 2569',
    badge: '',
    items: [
      '✂️ เพิ่มตัวจัดกรอบรูปสี่เหลี่ยม 1:1 สำหรับสินค้า/รีเควสต์ และกรอบวงกลมสำหรับโปรไฟล์',
      '💰 รองรับการตั้งราคาและคำนวณยอดทศนิยม 2 ตำแหน่งทุกจุด'
    ]
  }
];

function formatChatTime(ms) {
  if (!ms) return '';
  const d = new Date(Number(ms));
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------- 2. เรนเดอร์กระเป๋าของลูกค้า (Bag / Inventory) ----------
export function renderBagModal() {
  const box = document.getElementById('bag-items-list');
  const countBadge = document.getElementById('bag-count-badge');
  const bag = Array.isArray(state.userProfile?.bag) ? state.userProfile.bag : [];

  if (countBadge) {
    countBadge.textContent = bag.length;
    countBadge.classList.toggle('hidden', bag.length === 0);
  }
  if (!box) return;

  if (!state.user || !state.userProfile) {
    box.innerHTML = '<p class="text-center text-sm text-slate-400 py-8">กรุณาเข้าสู่ระบบสมาชิกเพื่อเปิดกระเป๋าของคุณครับ</p>';
    return;
  }

  if (!bag.length) {
    box.innerHTML = `
      <div class="text-center py-10 space-y-2 text-slate-400">
        <div class="text-4xl">🎒</div>
        <p class="text-sm font-medium text-slate-600">กระเป๋าของคุณยังว่างอยู่ครับ</p>
        <p class="text-xs">ของแถมจากการสั่งครบยอด หรือโค้ดส่วนลดจากแต้มสะสม/แอดมินจะถูกเก็บไว้ที่นี่</p>
      </div>`;
    return;
  }

  box.innerHTML = bag.map(item => {
    if (item.type === 'gift') {
      const prod = state.products.find(p => p.id === item.productId);
      const inStock = prod && Number(prod.stock || 0) > 0;
      const thumb = prod
        ? renderProductThumb(prod)
        : (item.photoData ? `<img src="${item.photoData}" class="w-full h-full object-contain bg-white" alt="">` : escapeHtml(item.icon || '🎁'));

      return `
        <div class="bg-white border border-emerald-200 rounded-2xl p-3 flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center overflow-hidden text-2xl shrink-0">
              ${thumb}
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">🎁 ของแถม</span>
                <p class="font-semibold text-sm text-slate-900 truncate">${escapeHtml(prod?.name || item.name || 'ของแถมพิเศษ')}</p>
              </div>
              <p class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(item.note || 'เก็บไว้ได้ตลอด กดเลือกวันรับของเมื่อพร้อม')}</p>
              <p class="text-[11px] mt-0.5 ${inStock ? 'text-emerald-600 font-medium' : 'text-rose-500 font-medium'}">
                ${inStock ? `พร้อมจัดส่ง (สต็อกเหลือ ${prod.stock})` : '⏳ สต็อกหมดชั่วคราว (รอเติมของเพื่อกดรับ)'}
              </p>
            </div>
          </div>
          <button type="button" onclick="app.openRedeemBagGift('${item.id}')" ${inStock ? '' : 'disabled'}
            class="shrink-0 px-3 py-2 rounded-xl text-xs font-semibold transition ${inStock ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : 'bg-slate-100 text-slate-400 cursor-not-allowed'}">
            📅 เลือกวันส่ง
          </button>
        </div>`;
    }

    if (item.type === 'coupon') {
      return `
        <div class="bg-white border border-orange-200 rounded-2xl p-3 flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-12 h-12 rounded-xl bg-orange-50 border border-orange-100 flex items-center justify-center text-2xl shrink-0">🎟️</div>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-700">${item.singleUse ? 'ใช้ได้ 1 ครั้ง' : 'โค้ดส่วนลด'}</span>
                <span class="font-bold text-sm text-slate-900 tracking-wide">${escapeHtml(item.code || '')}</span>
              </div>
              <p class="text-xs text-slate-500 mt-0.5">${escapeHtml(item.note || item.name || 'ใช้กรอกเป็นส่วนลดในหน้าชำระเงิน')}</p>
            </div>
          </div>
          <button type="button" onclick="app.copyBagCoupon('${escapeHtml(item.code || '')}')"
            class="shrink-0 px-3 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold transition">
            คัดลอกโค้ด
          </button>
        </div>`;
    }

    return `
      <div class="bg-white border border-slate-200 rounded-2xl p-3 flex items-center gap-3">
        <div class="w-12 h-12 rounded-xl bg-slate-50 border flex items-center justify-center text-2xl shrink-0">${escapeHtml(item.icon || '✨')}</div>
        <div class="min-w-0">
          <p class="font-semibold text-sm text-slate-900">${escapeHtml(item.name || 'ไอเทมพิเศษ')}</p>
          ${item.note ? `<p class="text-xs text-slate-500 mt-0.5">${escapeHtml(item.note)}</p>` : ''}
        </div>
      </div>`;
  }).join('');
}

// ---------- 3. เรนเดอร์แชท (ฝั่งลูกค้า & ฝั่งแอดมิน) ----------
function buildChatMessagesHTML(chatDoc, viewerRole) {
  const msgs = Array.isArray(chatDoc?.messages) ? chatDoc.messages : [];
  const otherReadMs = viewerRole === 'user'
    ? Number(chatDoc?.lastReadByAdminMs || 0)
    : Number(chatDoc?.lastReadByUserMs || 0);

  const welcomeBubble = `
    <div class="flex justify-start">
      <div class="max-w-[82%] bg-slate-100 text-slate-800 rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-xs sm:text-sm space-y-1">
        <p class="font-semibold text-[11px] text-orange-600">🏪 แอดมินร้าน</p>
        <p>สวัสดีครับ! มีอะไรให้แอดมินช่วยไหมครับ สอบถามเรื่องสินค้า ออเดอร์ หรือแจ้งปัญหาไว้ได้เลย เดี๋ยวแอดมินรีบมาตอบครับ 😊</p>
      </div>
    </div>`;

  const bubbles = msgs.map(m => {
    const isMine = (viewerRole === 'user' && m.sender === 'user') || (viewerRole === 'admin' && m.sender === 'admin');
    const isRead = isMine && otherReadMs >= Number(m.createdAtMs || 0);
    return `
      <div class="flex ${isMine ? 'justify-end' : 'justify-start'}">
        <div class="max-w-[82%] ${isMine ? 'bg-orange-500 text-white rounded-2xl rounded-tr-sm' : 'bg-slate-100 text-slate-800 rounded-2xl rounded-tl-sm'} px-3.5 py-2 text-xs sm:text-sm">
          <p class="whitespace-pre-wrap break-words">${escapeHtml(m.text || '')}</p>
          <div class="flex items-center justify-end gap-1.5 mt-1 text-[10px] ${isMine ? 'text-orange-100' : 'text-slate-400'}">
            ${isRead ? '<span>อ่านแล้ว</span><span>·</span>' : ''}
            <span>${formatChatTime(m.createdAtMs)}</span>
          </div>
        </div>
      </div>`;
  }).join('');

  return welcomeBubble + bubbles;
}

export function renderCustomerChat() {
  const box = document.getElementById('customer-chat-messages');
  if (!box) return;
  box.innerHTML = buildChatMessagesHTML(state.myChat, 'user');
  box.scrollTop = box.scrollHeight;

  const modal = document.getElementById('customer-chat-modal');
  if (modal && !modal.classList.contains('hidden') && state.user && state.myChat) {
    const msgs = state.myChat.messages || [];
    const lastAdminMsg = [...msgs].reverse().find(m => m.sender === 'admin');
    if (lastAdminMsg && Number(state.myChat.lastReadByUserMs || 0) < Number(lastAdminMsg.createdAtMs || 0)) {
      setDoc(doc(db, 'chats', state.user.uid), { lastReadByUserMs: Date.now() }, { merge: true }).catch(() => {});
    }
  }
}

export function renderAdminChatUI() {
  const listEl = document.getElementById('admin-chat-user-list');
  if (!listEl) return;
  const kw = (document.getElementById('admin-chat-search')?.value || '').trim().toLowerCase();

  const chatMap = {};
  (state.allChats || []).forEach(c => { chatMap[c.id] = c; });

  const users = state.members
    .filter(m =>
      !kw ||
      (m.nickname || '').toLowerCase().includes(kw) ||
      (m.firstName || '').toLowerCase().includes(kw) ||
      (m.classRoom || '').toLowerCase().includes(kw) ||
      (m.studentId || '').toLowerCase().includes(kw)
    )
    .sort((a, b) => Number(chatMap[b.id]?.lastMessageAtMs || 0) - Number(chatMap[a.id]?.lastMessageAtMs || 0));

  listEl.innerHTML = users.length
    ? users.map(m => {
        const c = chatMap[m.id];
        const msgs = c?.messages || [];
        const lastMsg = msgs[msgs.length - 1];
        const unread = msgs.filter(x => x.sender === 'user' && Number(x.createdAtMs || 0) > Number(c?.lastReadByAdminMs || 0)).length;
        const active = state.activeAdminChatUid === m.id;
        return `
          <button type="button" onclick="app.selectAdminChatUser('${m.id}')"
            class="w-full text-left p-2.5 rounded-xl border transition flex items-center justify-between gap-2 ${active ? 'bg-orange-50 border-orange-300' : 'bg-white border-slate-200 hover:bg-slate-50'}">
            <div class="flex items-center gap-2 min-w-0">
              <div class="w-8 h-8 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center overflow-hidden text-sm shrink-0">
                ${renderAvatarContent(m.photoData, '👤')}
              </div>
              <div class="min-w-0">
                <p class="font-semibold text-xs text-slate-900 truncate">${escapeHtml(m.nickname)} <span class="text-[10px] text-slate-500 font-normal">${escapeHtml(m.classRoom || '')}</span></p>
                <p class="text-[10px] text-slate-400 truncate">${lastMsg ? escapeHtml(lastMsg.text) : 'ยังไม่มีข้อความ'}</p>
              </div>
            </div>
            ${unread > 0 ? `<span class="shrink-0 bg-rose-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">${unread}</span>` : ''}
          </button>`;
      }).join('')
    : '<p class="text-center text-xs text-slate-400 py-6">ไม่พบรายชื่อสมาชิก</p>';

  const totalUnread = (state.allChats || []).reduce((sum, c) => {
    const msgs = c.messages || [];
    return sum + msgs.filter(x => x.sender === 'user' && Number(x.createdAtMs || 0) > Number(c.lastReadByAdminMs || 0)).length;
  }, 0);
  const badge = document.getElementById('admin-chat-unread-badge');
  if (badge) {
    badge.textContent = totalUnread;
    badge.classList.toggle('hidden', totalUnread === 0);
  }

  const msgBox = document.getElementById('admin-chat-messages');
  const titleEl = document.getElementById('admin-chat-active-title');
  const formEl = document.getElementById('admin-chat-form');
  if (!msgBox || !titleEl || !formEl) return;

  if (!state.activeAdminChatUid) {
    titleEl.textContent = 'เลือกลูกค้าจากรายชื่อเพื่อเริ่มแชท';
    msgBox.innerHTML = '<p class="text-center text-xs text-slate-400 py-10">คลิกชื่อสมาชิกด้านซ้ายเพื่อดูประวัติแชทและตอบกลับ</p>';
    formEl.classList.add('hidden');
    return;
  }

  const target = state.members.find(m => m.id === state.activeAdminChatUid);
  const activeChat = chatMap[state.activeAdminChatUid] || { messages: [] };
  titleEl.textContent = target ? `💬 ${target.nickname} (${target.classRoom || '-'})` : '💬 แชทลูกค้า';
  formEl.classList.remove('hidden');
  msgBox.innerHTML = buildChatMessagesHTML(activeChat, 'admin');
  msgBox.scrollTop = msgBox.scrollHeight;

  const modal = document.getElementById('admin-chat-modal');
  if (modal && !modal.classList.contains('hidden')) {
    const lastUserMsg = [...(activeChat.messages || [])].reverse().find(m => m.sender === 'user');
    if (lastUserMsg && Number(activeChat.lastReadByAdminMs || 0) < Number(lastUserMsg.createdAtMs || 0)) {
      setDoc(doc(db, 'chats', state.activeAdminChatUid), { lastReadByAdminMs: Date.now() }, { merge: true }).catch(() => {});
    }
  }
}

// ---------- 4. คำสั่งทั้งหมดของ extras.js ----------
export const extrasActions = {
  toggleCustomerSettingsMenu() {
    document.getElementById('customer-settings-dropdown')?.classList.toggle('hidden');
  },

  closeCustomerSettingsMenu() {
    document.getElementById('customer-settings-dropdown')?.classList.add('hidden');
  },

  // กดรับโค้ดส่วนลดเข้ากระเป๋าเมื่อสะสมดาวครบ (ใช้ได้ 1 ครั้ง แล้วรีเซ็ตดาวรอบนี้)
  async claimStampRewardToBag() {
    if (!state.user || !state.userProfile) return;
    if (state.settings.stampEnabled === false) return;
    const target = Math.max(1, Number(state.settings.stampRedeemTarget || 10));
    const reward = Math.max(0.01, roundMoney(state.settings.stampRedeemDiscount || 15));
    const curStamps = Number(state.userProfile.stamps || 0);
    if (curStamps < target) return alert(`คุณมี ${curStamps} ดวง (ต้องครบ ${target} ดวงจึงจะกดรับโค้ดได้ครับ)`);
    if (!confirm(`ใช้ ${target} ดวง แลกรับโค้ดส่วนลด ฿${reward} (ใช้ได้ 1 ครั้ง) เก็บเข้ากระเป๋าของคุณ?`)) return;

    const code = 'STMP-' + Math.random().toString(36).substring(2, 7).toUpperCase();
    try {
      await runTransaction(db, async (tx) => {
        const userRef = doc(db, 'users', state.user.uid);
        const uSnap = await tx.get(userRef);
        if (!uSnap.exists()) throw new Error('ไม่พบข้อมูลสมาชิก');
        const stamps = Number(uSnap.data().stamps || 0);
        if (stamps < target) throw new Error('แต้มสะสมไม่พอแล้วครับ');
        const curBag = Array.isArray(uSnap.data().bag) ? [...uSnap.data().bag] : [];
        curBag.push({
          id: 'stmp_' + Date.now(),
          type: 'coupon',
          code,
          singleUse: true,
          name: `โค้ดแลกแต้ม ลด ฿${reward}`,
          note: `แลกจากแต้มสะสม ${target} ดวง (ลด ฿${reward} · ใช้ได้ 1 ครั้ง)`,
          createdAtMs: Date.now()
        });
        tx.update(userRef, { stamps: stamps - target, bag: curBag });
        tx.set(doc(db, 'coupons', code), {
          code,
          type: 'fixed',
          value: reward,
          minSpend: 0,
          maxUses: 1,
          usedCount: 0,
          active: true,
          ownerUid: state.user.uid,
          createdAt: serverTimestamp()
        });
      });
      alert(`🎉 รับโค้ด "${code}" (ลด ฿${reward}) เข้ากระเป๋า (🎒) เรียบร้อยแล้ว! เริ่มสะสมดาวรอบใหม่ได้เลยครับ`);
      this.openBagModal();
    } catch (err) {
      alert('รับโค้ดไม่สำเร็จ: ' + err.message);
    }
  },

  // บัตรรับของ (Pickup Pass)
  openPickupPassModal(orderId) {
    const o = (state.myOrders || []).find(x => x.id === orderId) || (state.orders || []).find(x => x.id === orderId);
    if (!o) return;
    const st = statusMap[o.status] || statusMap.pending;
    const body = document.getElementById('pickup-pass-body');
    if (body) {
      body.innerHTML = `
        <div class="text-center bg-orange-50 border-2 border-orange-300 rounded-2xl p-4 space-y-1">
          <p class="text-xs text-orange-700 font-medium">ยื่นหน้านี้ให้แอดมินดูตอนมารับของ</p>
          <p class="text-3xl font-extrabold tracking-widest text-orange-600">${escapeHtml(o.orderCode || '')}</p>
          <span class="inline-block text-xs font-semibold px-3 py-0.5 rounded-full ${st.cls}">${st.label}</span>
        </div>
        <div class="text-xs bg-slate-50 border rounded-2xl p-3 space-y-1">
          <p><strong>ผู้รับ:</strong> ${escapeHtml(o.customerName)} (${escapeHtml(o.room || '-')})</p>
          <p><strong>วันนัดรับ:</strong> ${o.deliveryDate ? formatThaiDate(o.deliveryDate) : '-'}</p>
          <p><strong>จุดรับของ:</strong> ${escapeHtml(o.pickup || state.settings.pickupLocation || 'ห้อง ม.5/1')}</p>
        </div>
        <div class="space-y-1.5 max-h-52 overflow-y-auto">
          ${(o.items || []).map(it => {
            const p = state.products.find(x => x.id === it.productId || x.name === it.name);
            return `
              <div class="flex items-center justify-between gap-2 bg-white border rounded-xl p-2 text-xs">
                <div class="flex items-center gap-2 min-w-0">
                  <div class="w-8 h-8 rounded-lg bg-slate-50 border overflow-hidden flex items-center justify-center text-base shrink-0">
                    ${p ? renderProductThumb(p) : '📦'}
                  </div>
                  <span class="font-medium text-slate-800 truncate">${escapeHtml(it.name)}</span>
                </div>
                <span class="font-bold text-orange-600 shrink-0">x ${it.qty}</span>
              </div>`;
          }).join('')}
        </div>`;
    }
    document.getElementById('pickup-pass-modal')?.classList.remove('hidden');
  },

  closePickupPassModal() {
    document.getElementById('pickup-pass-modal')?.classList.add('hidden');
  },

  // Update Log
  openUpdateLogModal() {
    this.closeCustomerSettingsMenu();
    const box = document.getElementById('update-log-body');
    if (box) {
      box.innerHTML = UPDATE_LOGS.map(u => `
        <div class="border rounded-2xl p-3.5 space-y-2 ${u.badge ? 'bg-orange-50/60 border-orange-200' : 'bg-white border-slate-200'}">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="font-bold text-sm text-slate-900">${escapeHtml(u.version)}</span>
              ${u.badge ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-500 text-white">${escapeHtml(u.badge)}</span>` : ''}
            </div>
            <span class="text-[11px] text-slate-400">${escapeHtml(u.date)}</span>
          </div>
          <ul class="space-y-1 text-xs text-slate-700 list-disc pl-4">
            ${u.items.map(it => `<li>${escapeHtml(it)}</li>`).join('')}
          </ul>
        </div>`).join('');
    }
    document.getElementById('update-log-modal')?.classList.remove('hidden');
  },

  closeUpdateLogModal() {
    document.getElementById('update-log-modal')?.classList.add('hidden');
  },

  // คู่มือการใช้งาน & กฎระเบียบร้าน
  openGuideModal() {
    this.closeCustomerSettingsMenu();
    const s = state.settings;
    const box = document.getElementById('guide-modal-body');
    if (box) {
      box.innerHTML = `
        <div class="space-y-3 text-xs sm:text-sm text-slate-700 leading-relaxed">
          <div class="p-3.5 rounded-2xl bg-orange-50 border border-orange-200 space-y-1">
            <p class="font-bold text-orange-900">1. การสั่งซื้อ, ค้นหา & ชำระเงิน</p>
            <p>• เลือกดูตาม <strong>หมวดใหญ่ / หมวดย่อย</strong> หรือกดปุ่ม <strong>🎛️ ตัวกรอง</strong> เพื่อเรียงราคา, ช่วงราคา, ขายดีสุด หรือดูเฉพาะสินค้ามีโปรโมชัน</p>
            <p>• สินค้าที่หมดสต็อกสามารถกดปุ่ม <strong>🔔 เตือนเมื่อของเข้า</strong> เพื่อให้แอดมินรู้ว่ามีคนอยากได้กี่คน</p>
            <p>• ชำระเงินผ่าน <strong>PromptPay QR</strong> (ล็อกยอดสุทธิอัตโนมัติ) พร้อมแนบสลิป และตอนมารับของสามารถกดเปิด <strong>🎫 บัตรรับของ</strong> ในหน้าออเดอร์เพื่อยื่นให้แอดมินดูได้ทันที</p>
            <p>• <strong>⚡ โหมดสั่งด่วน:</strong> ไม่ต้องสมัครสมาชิก กรอกแค่ชื่อแล้วจ่ายได้เลย (รับวันเร็วที่สุด, ไม่สะสมแต้ม และ<strong>ไม่สามารถยกเลิกได้</strong>)</p>
          </div>

          <div class="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 space-y-1">
            <p class="font-bold text-blue-900">2. วันจัดส่ง จุดรับของ & โควตาความจุ</p>
            <p>• <strong>จุดรับของ:</strong> ${escapeHtml(s.pickupLocation || 'ห้อง ม.5/1')}</p>
            <p>• สั่งล่วงหน้าได้ทุกวัน เลือกรับได้ภายใน 7 วัน (หยุดเสาร์–อาทิตย์ และวันงดส่งตามปฏิทิน) ร้านใช้ระบบ <strong>โควตาความจุต่อวัน</strong> ตามขนาดของสินค้าจริง</p>
          </div>

          <div class="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-1">
            <p class="font-bold text-emerald-900">3. โปรโมชัน, สุ่มตามงบ & กระเป๋าของฉัน (🎒)</p>
            <p>• <strong>ลดเป็นช่วงรายสินค้า / ซื้อเหมา:</strong> ซื้อครบตามจำนวนที่กำหนด ลดราคาให้อัตโนมัติทันทีในตะกร้า</p>
            <p>• <strong>⚡ Flash Sale & 🎲 สุ่มตามงบ:</strong> สินค้าลดด่วนจำกัดเวลา และตัวช่วยสุ่มจัดเซตโดยเลือกหมวดใหญ่ที่ต้องการได้</p>
            <p>• <strong>🎒 กระเป๋าของฉัน:</strong> เก็บของแถมและโค้ดส่วนลด ของแถมอยู่ได้ตลอดไปและกดเลือกวันจัดส่งได้ฟรีเมื่อสินค้ามีสต็อก</p>
          </div>

          <div class="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 space-y-1">
            <p class="font-bold text-amber-900">4. บัตรสะสมแต้ม & ชวนเพื่อน</p>
            <p>• ซื้อครบทุก <strong>฿${Number(s.stampBahtPerPoint || 20)}</strong> รับ 1 ดวง (เข้าบัญชีเมื่อแอดมินยืนยันสลิป) เมื่อสะสมครบ <strong>${Number(s.stampRedeemTarget || 10)} ดวง</strong> กดรับโค้ดส่วนลด <strong>฿${Number(s.stampRedeemDiscount || 15)}</strong> (ใช้ได้ 1 ครั้ง) เข้ากระเป๋าแล้วเริ่มเก็บดาวรอบใหม่ได้เลย</p>
            <p>• ส่งรหัสชวนเพื่อนในหน้าโปรไฟล์ให้เพื่อนกรอกตอนสมัคร รับแต้มโบนัสเพิ่ม (จำกัดสูงสุด ${Number(s.referralMaxPerUser || 5)} คนต่อบัญชี)</p>
          </div>

          <div class="p-3.5 rounded-2xl bg-violet-50 border border-violet-200 space-y-1">
            <p class="font-bold text-violet-900">5. รีเควสต์ของ, ยกเลิก/คืนเงิน & ติดต่อแอดมิน</p>
            <p>• <strong>💡 รีเควสต์ของ:</strong> เสนอของที่อยากให้เอามาลงพร้อมแนบรูปและกดโหวตได้ ลบโพสต์ตัวเองได้ภายใน 7 วันหากคนโหวตไม่เกิน 5 คน</p>
            <p>• <strong>💸 ยกเลิก & คืนเงิน:</strong> สมาชิกกดยกเลิกบิลก่อนรับของได้ในหน้า "🧾 ออเดอร์" และกรอกพร้อมเพย์/เลขบัญชีรับเงินคืน</p>
            <p>• <strong>💬 ติดต่อแอดมิน & ปรับธีม:</strong> กดปุ่ม <strong>⚙️</strong> ด้านบนเพื่อทักแชทหาแอดมิน หรือปรับความละเอียดเอฟเฟกต์ธีม (0–100%) ได้ตามสบายครับ</p>
          </div>
        </div>`;
    }
    document.getElementById('guide-modal')?.classList.remove('hidden');
  },

  closeGuideModal() {
    document.getElementById('guide-modal')?.classList.add('hidden');
  },

  // ประวัติการรีเควสต์ของฉัน
  openMyRequestsHistoryModal() {
    this.closeCustomerSettingsMenu();
    if (!state.user) {
      alert('กรุณาเข้าสู่ระบบสมาชิกก่อนดูประวัติรีเควสต์ครับ');
      this.openMemberAuth();
      return;
    }
    const box = document.getElementById('my-requests-history-list');
    const mine = (state.allRequests || state.requests).filter(r => r.userId === state.user.uid);
    if (box) {
      box.innerHTML = mine.length
        ? mine.map(r => {
            const st = reqStatusMap[r.status] || reqStatusMap.open;
            const deletedBadge = r.isDeleted
              ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">🗑️ ลบแล้ว</span>'
              : `<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full ${st.cls}">${st.label}</span>`;
            return `
              <div class="border rounded-2xl p-3 flex items-center justify-between gap-2 ${r.isDeleted ? 'bg-slate-50 opacity-75' : 'bg-white'}">
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <p class="font-semibold text-sm text-slate-900">${escapeHtml(r.name)}</p>
                    ${deletedBadge}
                  </div>
                  ${r.note ? `<p class="text-xs text-slate-500 mt-0.5">${escapeHtml(r.note)}</p>` : ''}
                </div>
                <span class="shrink-0 text-xs font-bold px-2.5 py-1 rounded-xl bg-violet-50 text-violet-700">👍 ${Number(r.voteCount || 0)}</span>
              </div>`;
          }).join('')
        : '<p class="text-center text-sm text-slate-400 py-8">คุณยังไม่เคยส่งรีเควสต์เลยครับ</p>';
    }
    document.getElementById('my-requests-history-modal')?.classList.remove('hidden');
  },

  closeMyRequestsHistoryModal() {
    document.getElementById('my-requests-history-modal')?.classList.add('hidden');
  },

  // ปรับความละเอียดเอฟเฟกต์ธีม (0–100%)
  openThemeEffectModal() {
    this.closeCustomerSettingsMenu();
    const pct = getThemeEffectLevel();
    const slider = document.getElementById('theme-effect-slider');
    const label = document.getElementById('theme-effect-pct-label');
    if (slider) slider.value = pct;
    if (label) label.textContent = `${pct}%`;
    document.getElementById('theme-effect-modal')?.classList.remove('hidden');
  },

  closeThemeEffectModal() {
    document.getElementById('theme-effect-modal')?.classList.add('hidden');
  },

  handleThemeEffectSlider(val) {
    const pct = setThemeEffectLevel(val, state.settings.theme);
    const label = document.getElementById('theme-effect-pct-label');
    if (label) label.textContent = `${pct}%`;
  },

  // กระเป๋าของฉัน (Bag)
  openBagModal() {
    this.closeCustomerSettingsMenu();
    if (!state.user) {
      alert('กรุณาเข้าสู่ระบบสมาชิกเพื่อเปิดกระเป๋าของคุณครับ');
      this.openMemberAuth();
      return;
    }
    renderBagModal();
    document.getElementById('bag-modal')?.classList.remove('hidden');
  },

  closeBagModal() {
    document.getElementById('bag-modal')?.classList.add('hidden');
  },

  async copyBagCoupon(code) {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      alert(`คัดลอกโค้ด "${code}" แล้วครับ! นำไปวางในหน้าชำระเงินได้เลย`);
    } catch {
      prompt('คัดลอกโค้ดส่วนลดนี้ไปใช้ได้เลยครับ:', code);
    }
  },

  openRedeemBagGift(itemId) {
    const bag = Array.isArray(state.userProfile?.bag) ? state.userProfile.bag : [];
    const item = bag.find(x => x.id === itemId && x.type === 'gift');
    if (!item) return;
    const prod = state.products.find(p => p.id === item.productId);
    if (!prod || Number(prod.stock || 0) <= 0) {
      return alert('สินค้านี้หมดสต็อกชั่วคราว กรุณารอแอดมินเติมสต็อกก่อนนะครับ ของแถมยังอยู่ในกระเป๋าของคุณเหมือนเดิม');
    }
    const avail = getShopAvailability();
    if (!avail.canOrder) return alert(`ไม่สามารถทำรายการได้ตอนนี้ (${avail.badgeText})`);

    state.redeemingBagItemId = itemId;
    state.bagRedeemDate = getFirstAvailableDeliveryDate(state.currentDateKey, state.settings.closedDeliveryDates);
    state.calOffset.bagRedeem = 0;

    document.getElementById('bag-redeem-title').textContent = `🎁 รับของแถม: ${prod.name}`;
    this.renderBagRedeemCalendar();
    document.getElementById('bag-redeem-modal')?.classList.remove('hidden');
  },

  closeBagRedeemModal() {
    document.getElementById('bag-redeem-modal')?.classList.add('hidden');
    state.redeemingBagItemId = null;
  },

  renderBagRedeemCalendar() {
    const closed = state.settings.closedDeliveryDates || [];
    const today = state.currentDateKey;
    if (state.bagRedeemDate && !isSelectableDeliveryDate(state.bagRedeemDate, today, closed)) {
      state.bagRedeemDate = getFirstAvailableDeliveryDate(today, closed);
    }
    const lbl = document.getElementById('bag-redeem-date-label');
    if (lbl) lbl.textContent = state.bagRedeemDate ? formatThaiDate(state.bagRedeemDate) : 'ไม่มีวันว่างใน 7 วันนี้';
    const calEl = document.getElementById('bag-redeem-calendar-box');
    if (calEl) {
      calEl.innerHTML = buildCalendarHTML({
        calKey: 'bagRedeem',
        mode: 'picker',
        todayKey: today,
        monthOffset: state.calOffset.bagRedeem || 0,
        closedDates: closed,
        selectedDate: state.bagRedeemDate,
        clickAction: 'app.selectBagDeliveryDate'
      });
    }
  },

  selectBagDeliveryDate(dateKey) {
    state.bagRedeemDate = dateKey;
    this.renderBagRedeemCalendar();
  },

  async confirmRedeemBagGift() {
    const itemId = state.redeemingBagItemId;
    if (!itemId || !state.user || !state.userProfile) return;
    const chosenDate = state.bagRedeemDate;
    if (!chosenDate || !isSelectableDeliveryDate(chosenDate, state.currentDateKey, state.settings.closedDeliveryDates)) {
      return alert('กรุณาเลือกวันรับของที่เปิดให้บริการก่อนครับ');
    }

    const btn = document.getElementById('bag-redeem-confirm-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'กำลังยืนยัน...'; }

    try {
      const u = state.userProfile;
      const orderCode = 'GFT-' + Math.random().toString(36).substring(2, 6).toUpperCase();
      const todayKey = getBangkokNow().dateKey;
      const pickupVal = state.settings.pickupLocation || 'ห้อง ม.5/1';

      await runTransaction(db, async (tx) => {
        const userRef = doc(db, 'users', state.user.uid);
        const uSnap = await tx.get(userRef);
        if (!uSnap.exists()) throw new Error('ไม่พบข้อมูลสมาชิก');
        const curBag = Array.isArray(uSnap.data().bag) ? [...uSnap.data().bag] : [];
        const idx = curBag.findIndex(x => x.id === itemId && x.type === 'gift');
        if (idx < 0) throw new Error('ไม่พบของแถมนี้ในกระเป๋าแล้ว');
        const item = curBag[idx];

        const pRef = doc(db, 'products', item.productId);
        const pSnap = await tx.get(pRef);
        if (!pSnap.exists()) throw new Error('ไม่พบสินค้านี้ในระบบแล้ว');
        const pData = pSnap.data();
        if (Number(pData.stock || 0) < 1) throw new Error(`"${pData.name}" หมดสต็อกพอดีครับ ของแถมยังอยู่ในกระเป๋าเหมือนเดิม`);

        curBag.splice(idx, 1);
        tx.update(pRef, { stock: Number(pData.stock) - 1 });
        tx.update(userRef, { bag: curBag });

        const orderRef = doc(collection(db, 'orders'));
        tx.set(orderRef, {
          orderCode,
          isExpress: false,
          isGiftRedeem: true,
          dateKey: todayKey,
          deliveryDate: chosenDate,
          needsReschedule: false,
          userId: state.user.uid,
          customerName: u.nickname,
          firstName: u.firstName,
          studentId: u.studentId,
          room: u.classRoom,
          contact: u.contact,
          pickup: pickupVal,
          note: '🎁 เบิกของแถมจากกระเป๋า (ฟรี)',
          items: [{ productId: item.productId, name: pData.name, price: 0, qty: 1 }],
          subtotal: 0,
          discount: 0,
          stampDiscount: 0,
          stampsUsed: 0,
          stampsAwarded: 0,
          total: 0,
          slipData: '',
          packed: false,
          isTrashed: false,
          stockRestored: false,
          refundStatus: 'none',
          status: 'confirmed',
          createdAt: serverTimestamp()
        });
      });

      this.closeBagRedeemModal();
      alert(`🎉 ยืนยันจัดส่งของแถมเรียบร้อย! รหัส ${orderCode} มารับของวัน ${formatThaiDate(chosenDate)} ได้เลยครับ`);
    } catch (err) {
      alert('ไม่สามารถเบิกของแถมได้: ' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '✅ ยืนยันรับของแถม (ฟรี)'; }
    }
  },

  // แชทฝั่งลูกค้า
  openCustomerChatModal() {
    this.closeCustomerSettingsMenu();
    if (!state.user) {
      alert('กรุณาเข้าสู่ระบบสมาชิกก่อนแชทกับแอดมินครับ');
      this.openMemberAuth();
      return;
    }
    document.getElementById('customer-chat-modal')?.classList.remove('hidden');
    renderCustomerChat();
  },

  closeCustomerChatModal() {
    document.getElementById('customer-chat-modal')?.classList.add('hidden');
  },

  async sendCustomerChatMessage(e) {
    e.preventDefault();
    if (!state.user) return;
    const input = document.getElementById('customer-chat-input');
    const text = (input?.value || '').trim();
    if (!text) return;
    input.value = '';

    const now = Date.now();
    const prevMsgs = Array.isArray(state.myChat?.messages) ? state.myChat.messages : [];
    const nextMsgs = [...prevMsgs, { id: 'm_' + now, sender: 'user', text, createdAtMs: now }];

    try {
      await setDoc(doc(db, 'chats', state.user.uid), {
        userId: state.user.uid,
        userName: state.userProfile?.nickname || 'นักเรียน',
        userRoom: state.userProfile?.classRoom || '',
        messages: nextMsgs,
        lastMessageAtMs: now,
        lastReadByUserMs: now
      }, { merge: true });
    } catch (err) {
      alert('ส่งข้อความไม่สำเร็จ: ' + err.message);
    }
  },

  // แชทฝั่งแอดมิน
  openAdminChatModal() {
    if (!state.isAdmin) return;
    document.getElementById('admin-chat-modal')?.classList.remove('hidden');
    renderAdminChatUI();
  },

  closeAdminChatModal() {
    document.getElementById('admin-chat-modal')?.classList.add('hidden');
  },

  selectAdminChatUser(uid) {
    state.activeAdminChatUid = uid;
    renderAdminChatUI();
  },

  async sendAdminChatMessage(e) {
    e.preventDefault();
    if (!state.isAdmin || !state.activeAdminChatUid) return;
    const input = document.getElementById('admin-chat-input');
    const text = (input?.value || '').trim();
    if (!text) return;
    input.value = '';

    const uid = state.activeAdminChatUid;
    const target = state.members.find(m => m.id === uid);
    const existing = (state.allChats || []).find(c => c.id === uid);
    const now = Date.now();
    const prevMsgs = Array.isArray(existing?.messages) ? existing.messages : [];
    const nextMsgs = [...prevMsgs, { id: 'm_' + now, sender: 'admin', text, createdAtMs: now }];

    try {
      await setDoc(doc(db, 'chats', uid), {
        userId: uid,
        userName: target?.nickname || existing?.userName || 'นักเรียน',
        userRoom: target?.classRoom || existing?.userRoom || '',
        messages: nextMsgs,
        lastMessageAtMs: now,
        lastReadByAdminMs: now
      }, { merge: true });
    } catch (err) {
      alert('ส่งข้อความไม่สำเร็จ: ' + err.message);
    }
  },

  // แอดมินส่งโค้ดส่วนลดเข้ากระเป๋าลูกค้า
  async adminSendCouponToBag(uid) {
    if (!state.isAdmin || !uid) return;
    const activeCoupons = state.coupons.filter(c => c.active);
    const hint = activeCoupons.map(c => c.code || c.id).join(', ');
    const code = prompt(`พิมพ์รหัสโค้ดส่วนลดที่จะส่งเข้ากระเป๋าสมาชิกคนนี้\n(โค้ดที่เปิดใช้อยู่: ${hint || 'ยังไม่มี'})`)?.trim().toUpperCase();
    if (!code) return;
    const cp = state.coupons.find(c => (c.code || c.id) === code);
    const note = cp
      ? (cp.type === 'percent' ? `ลด ${cp.value}%` : `ลด ฿${cp.value}`) + (cp.minSpend > 0 ? ` (ขั้นต่ำ ฿${cp.minSpend})` : '')
      : 'โค้ดส่วนลดพิเศษจากแอดมิน';

    try {
      const m = state.members.find(x => x.id === uid);
      const curBag = Array.isArray(m?.bag) ? [...m.bag] : [];
      curBag.push({
        id: 'cp_' + Date.now(),
        type: 'coupon',
        code,
        name: `โค้ด ${code}`,
        note,
        createdAtMs: Date.now()
      });
      await updateDoc(doc(db, 'users', uid), { bag: curBag });
      alert(`ส่งโค้ด "${code}" เข้ากระเป๋าของ ${m?.nickname || 'สมาชิก'} เรียบร้อยครับ!`);
    } catch (err) {
      alert('ส่งโค้ดไม่สำเร็จ: ' + err.message);
    }
  }
};