import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  sendPasswordResetEmail,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  doc, getDoc, setDoc, updateDoc, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db } from "./config.js";
import { escapeHtml } from "./utils.js";
import {
  isSelectableDeliveryDate,
  getFirstAvailableDeliveryDate,
  formatThaiDate
} from "./calendar.js";
import {
  state,
  statusMap,
  refundStatusMap,
  RETENTION_MS,
  renderAvatarContent,
  renderAllCalendars
} from "./state.js";
import { openImageCropper } from "./cropper.js";
import { getMyReferralCode } from "./growth.js";

const REFERRAL_UPDATE_MS = new Date('2026-12-08T20:00:00+07:00').getTime();
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

state.profileRoleDraft = 'student';
state.showCompletedOrders = false;

function getReferralDeadlineMs(profile) {
  const createdMs = profile?.createdAt?.toMillis?.() || 0;
  const baseMs = Math.max(createdMs, REFERRAL_UPDATE_MS);
  return baseMs + ONE_DAY_MS;
}

export function updateMemberHeaderUI() {
  const isExp = !!state.expressMode;
  const loggedIn = !!state.user;

  document.getElementById('express-enter-btn')?.classList.toggle('hidden', loggedIn || isExp);
  document.getElementById('express-exit-header-btn')?.classList.toggle('hidden', !isExp);
  document.getElementById('member-login-btn')?.classList.toggle('hidden', loggedIn || isExp);
  document.getElementById('my-orders-btn')?.classList.toggle('hidden', !loggedIn || isExp);
  document.getElementById('bag-open-btn')?.classList.toggle('hidden', !loggedIn || isExp);
  document.getElementById('member-profile-btn')?.classList.toggle('hidden', !loggedIn || isExp);

  if (loggedIn) {
    const p = state.userProfile;
    const nickEl = document.getElementById('header-nickname');
    const avatarEl = document.getElementById('header-avatar-wrap');
    if (nickEl) nickEl.textContent = p?.nickname || (state.isAdmin ? 'แอดมิน' : 'ตั้งค่าโปรไฟล์');
    if (avatarEl) avatarEl.innerHTML = renderAvatarContent(p?.photoData, '👤');
  }
}

export function renderProfileView() {
  const p = state.userProfile;
  if (!p) return;

  const isTeacher = p.role === 'teacher';
  document.getElementById('prof-view-avatar').innerHTML = renderAvatarContent(p.photoData, '👤');
  document.getElementById('prof-view-nickname').textContent = p.nickname || '-';
  document.getElementById('prof-view-classroom').textContent = `${isTeacher ? '👩‍🏫 ครู · ' : '🎓 นักเรียน · '}${p.classRoom || '-'}`;
  document.getElementById('prof-view-firstname').textContent = p.firstName || '-';
  const phoneEl = document.getElementById('prof-view-phone') || document.getElementById('prof-view-student-id');
  if (phoneEl) phoneEl.textContent = p.phone || 'ยังไม่ระบุเบอร์โทร (กดแก้ไขเพื่อเพิ่ม)';
  document.getElementById('prof-view-contact').textContent = p.contact || '-';
  document.getElementById('prof-view-email').textContent = p.email || state.user?.email || '-';

  const hideChk = document.getElementById('prof-hide-leaderboard');
  if (hideChk && state.user) {
    hideChk.checked = state.hiddenLeaderboardUids?.has(state.user.uid);
  }

  const refWrap = document.getElementById('prof-referral-wrap');
  const enterRefWrap = document.getElementById('prof-enter-referral-wrap');
  if (refWrap && state.user) {
    const enabled = state.settings.referralEnabled !== false;
    refWrap.classList.toggle('hidden', !enabled);
    if (enabled) {
      const myCode = getMyReferralCode(state.user.uid);
      document.getElementById('prof-referral-code').textContent = myCode;
      document.getElementById('prof-referral-desc').textContent =
        `ส่งให้เพื่อนกรอกในหน้าโปรไฟล์ภายใน 24 ชม. หลังสมัคร เพื่อรับแต้ม +${Number(state.settings.referralBonusStamps || 2)} ดวง! (สูงสุด ${Number(state.settings.referralMaxPerUser || 5)} คน)`;

      setDoc(doc(db, 'referralCodes', myCode), {
        uid: state.user.uid,
        updatedAt: serverTimestamp()
      }, { merge: true }).catch(() => {});
    }

    if (enterRefWrap) {
      const deadlineMs = getReferralDeadlineMs(p);
      const remainMs = deadlineMs - Date.now();
      const canEnter = enabled && !p.referredByCode && remainMs > 0;
      enterRefWrap.classList.toggle('hidden', !canEnter);
      if (canEnter) {
        const hrs = Math.floor(remainMs / 3600000);
        const mins = Math.floor((remainMs % 3600000) / 60000);
        const timerEl = document.getElementById('prof-enter-referral-timer');
        if (timerEl) timerEl.textContent = `⏳ เหลือเวลากรอกโค้ดอีก ${hrs} ชม. ${mins} นาที`;
      }
    }
  }
}

function buildCustomerOrderCardHTML(o, isLargeActive = false) {
  const st = statusMap[o.status] || statusMap.pending;
  const rf = o.refundStatus && o.refundStatus !== 'none' ? refundStatusMap[o.refundStatus] : null;
  const canCancel = o.status === 'pending' || o.status === 'confirmed';
  const canDeleteHistory = o.status === 'delivered' || o.status === 'cancelled';

  return `
    <div class="border rounded-2xl ${isLargeActive ? 'p-4 border-orange-300 shadow-sm bg-white' : 'p-3.5 bg-white'} space-y-2.5">
      <div class="flex items-start justify-between gap-2">
        <div>
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="font-bold ${isLargeActive ? 'text-base' : 'text-sm'} text-slate-900">${escapeHtml(o.orderCode)}</span>
            ${o.isPreorder ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700">⭐ รับหิ้ว</span>' : ''}
            <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full ${st.cls}">${st.label}</span>
            ${rf ? `<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full ${rf.cls}">${rf.label}</span>` : ''}
          </div>
          <p class="text-xs text-slate-500 mt-0.5">
            📅 นัดรับ: <strong>${o.deliveryDate ? formatThaiDate(o.deliveryDate) : '-'}</strong> · ยอดสุทธิ <strong class="text-orange-600 ${isLargeActive ? 'text-sm' : ''}">฿${Number(o.total || 0).toLocaleString()}</strong>
          </p>
        </div>
        ${o.slipData ? `<button onclick="app.viewSlip('${o.id}')" class="text-[11px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 shrink-0">ดูสลิป</button>` : ''}
      </div>

      <div class="text-xs text-slate-600 bg-slate-50 rounded-xl p-2.5 space-y-0.5">
        ${(o.items || []).map(it => `<div class="flex justify-between"><span>${escapeHtml(it.name)} x ${it.qty}</span><span>฿${Number(it.price || 0) * Number(it.qty || 0)}</span></div>`).join('')}
      </div>

      ${o.needsReschedule && o.status !== 'cancelled' && o.status !== 'delivered' ? `
        <div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-2 text-xs">
          <span class="text-rose-700 font-medium">⚠️ วันรับของเดิมงดส่ง กรุณาเลือกวันใหม่</span>
          <button onclick="app.openRescheduleModal('${o.id}')" class="px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold shrink-0">เลือกวันใหม่</button>
        </div>` : ''}

      ${o.refundStatus === 'need_info' ? `
        <div class="p-2.5 rounded-xl bg-rose-50 border border-rose-300 flex items-center justify-between gap-2 text-xs">
          <span class="text-rose-800 font-medium">💸 แอดมินยกเลิกบิลและรอเลขบัญชีคืนเงิน</span>
          <button onclick="app.openCustomerRefundInfoModal('${o.id}')" class="px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold shrink-0">ส่งเลขบัญชี</button>
        </div>` : ''}

      ${o.refundSlipData ? `
        <button onclick="app.viewRefundSlip('${o.id}')" class="w-full py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-semibold">
          ✅ ดูสลิปโอนเงินคืนจากแอดมิน
        </button>` : ''}

      <div class="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
        ${o.status !== 'cancelled'
          ? `<button type="button" onclick="app.openPickupPassModal('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 font-semibold">
              🎫 บัตรรับของ
            </button>`
          : '<span></span>'}
        <div class="flex items-center gap-1.5">
          ${canCancel
            ? `<button type="button" onclick="app.openCustomerCancelModal('${o.id}')" class="text-xs px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 font-medium">
                ❌ ยกเลิก / ขอคืนเงิน
              </button>`
            : ''}
          ${canDeleteHistory
            ? `<button type="button" onclick="app.moveMyOrderToTrash('${o.id}')" class="text-xs px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-medium">
                🗑️ ลบประวัติ
              </button>`
            : ''}
        </div>
      </div>
    </div>`;
}

export function renderMyOrders() {
  const listEl = document.getElementById('my-orders-list');
  const rescheduleBanner = document.getElementById('reschedule-alert-banner');
  const refundBanner = document.getElementById('refund-info-alert-banner');

  const allVisible = (state.myOrders || []).filter(o => !o.customerHidden);

  // ล้างถังขยะลูกค้าที่เกิน 30 วันอัตโนมัติ
  const now = Date.now();
  allVisible.forEach(o => {
    if (o.customerTrashed) {
      const tMs = o.customerTrashedAt?.toMillis?.() || o.createdAt?.toMillis?.();
      if (tMs && (now - tMs >= RETENTION_MS)) {
        updateDoc(doc(db, 'orders', o.id), { customerHidden: true }).catch(() => {});
      }
    }
  });

  const orders = allVisible.filter(o => !o.customerTrashed);
  const needReschedule = !state.expressMode && orders.some(o => o.needsReschedule && o.status !== 'cancelled' && o.status !== 'delivered');
  const needRefundInfo = !state.expressMode && orders.some(o => o.refundStatus === 'need_info');

  if (rescheduleBanner) rescheduleBanner.classList.toggle('hidden', !needReschedule);
  if (refundBanner) refundBanner.classList.toggle('hidden', !needRefundInfo);

  if (!listEl) return;
  if (!orders.length) {
    listEl.innerHTML = '<p class="text-center text-sm text-slate-400 py-8">ยังไม่มีประวัติการสั่งซื้อครับ</p>';
    return;
  }

  // 1. รายการจองรับหิ้วแบบเก่าที่ยังไม่จ่ายเงิน -> แจ้งเตือนให้สั่งซื้อใหม่พร้อมชำระเงิน
  const legacyUnpaidPreorders = orders.filter(o => o.status === 'preorder_pending' || o.status === 'preorder_approved');

  // 2. รายการที่กำลังสั่ง / รอดำเนินการ -> ขึ้นแยกด้านบนใหญ่ๆ ชัดเจน
  const activeOrders = orders.filter(o =>
    o.status === 'pending' ||
    o.status === 'confirmed' ||
    (o.status === 'cancelled' && o.refundStatus && o.refundStatus !== 'none' && o.refundStatus !== 'completed')
  );

  // 3. รายการที่สำเร็จแล้ว / ปิดงานแล้ว -> รวมอยู่ในกล่องสี่เหลี่ยม กดเข้าไปดูได้
  const completedOrders = orders.filter(o =>
    o.status === 'delivered' ||
    (o.status === 'cancelled' && (!o.refundStatus || o.refundStatus === 'none' || o.refundStatus === 'completed'))
  );

  const legacyHtml = legacyUnpaidPreorders.length ? `
    <div class="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 space-y-2.5 text-xs">
      <p class="font-bold text-amber-900 text-sm">📢 แจ้งเตือนออเดอร์จองรับหิ้วเดิม (${legacyUnpaidPreorders.length} รายการ)</p>
      <p class="text-amber-800">ตอนนี้หน้ารับหิ้วเปลี่ยนเป็น <strong>เลือกวันรับของและชำระเงินทันที</strong> แล้วครับ สำหรับรายการที่เคยจองไว้ก่อนหน้านี้ กรุณากดสั่งซื้อใหม่อีกครั้งพร้อมชำระเงินตามปกติได้เลยครับ</p>
      <div class="space-y-2 pt-1">
        ${legacyUnpaidPreorders.map(o => `
          <div class="bg-white border border-amber-200 rounded-xl p-2.5 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <p class="font-bold text-slate-900">${escapeHtml(o.orderCode)} · ฿${Number(o.total || 0).toLocaleString()}</p>
              <p class="text-[11px] text-slate-500 truncate">${(o.items || []).map(it => `${it.name} x${it.qty}`).join(', ')}</p>
            </div>
            <div class="flex gap-1.5 shrink-0">
              <button onclick="app.switchBottomTab('preorder')" class="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold">ไปสั่งใหม่</button>
              <button onclick="app.moveMyOrderToTrash('${o.id}')" class="px-2 py-1.5 rounded-lg bg-slate-100 text-slate-600">ลบออก</button>
            </div>
          </div>`).join('')}
      </div>
    </div>` : '';

  const activeHtml = activeOrders.length ? `
    <div class="space-y-3">
      <div class="flex items-center justify-between">
        <span class="text-xs font-bold text-orange-600 uppercase tracking-wide">🔥 กำลังดำเนินการ (${activeOrders.length})</span>
      </div>
      ${activeOrders.map(o => buildCustomerOrderCardHTML(o, true)).join('')}
    </div>` : '';

  const completedHtml = completedOrders.length ? `
    <div class="pt-2">
      <button type="button" onclick="app.toggleCompletedOrdersBox()"
        class="w-full p-4 rounded-2xl bg-emerald-50/80 hover:bg-emerald-100/70 border-2 border-emerald-200 flex items-center justify-between gap-3 text-left transition">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold text-sm shrink-0">
            ${completedOrders.length}
          </div>
          <div>
            <p class="font-bold text-sm text-emerald-950">✅ รายการที่สำเร็จแล้ว & ประวัติย้อนหลัง</p>
            <p class="text-xs text-emerald-700">กดเพื่อ${state.showCompletedOrders ? 'ซ่อน' : 'ดู'}รายการที่เคยสั่งทั้งหมด (${completedOrders.length} บิล)</p>
          </div>
        </div>
        <span class="text-emerald-700 font-bold text-sm shrink-0">${state.showCompletedOrders ? '▲ ซ่อน' : '▼ เปิดดู'}</span>
      </button>
      ${state.showCompletedOrders ? `
        <div class="mt-3 space-y-2.5 pl-1">
          ${completedOrders.map(o => buildCustomerOrderCardHTML(o, false)).join('')}
        </div>` : ''}
    </div>` : '';

  listEl.innerHTML = legacyHtml + activeHtml + completedHtml;
}

export const memberActions = {
  toggleCompletedOrdersBox() {
    state.showCompletedOrders = !state.showCompletedOrders;
    renderMyOrders();
  },

  async moveMyOrderToTrash(orderId) {
    if (!confirm('ย้ายประวัติออเดอร์นี้ไปที่ถังขยะของฉัน? (จะถูกลบถาวรอัตโนมัติใน 30 วัน)')) return;
    try {
      await updateDoc(doc(db, 'orders', orderId), {
        customerTrashed: true,
        customerTrashedAt: serverTimestamp()
      });
    } catch (err) {
      alert('ลบประวัติไม่สำเร็จ: ' + err.message);
    }
  },

  selectProfileRole(role) {
    state.profileRoleDraft = role === 'teacher' ? 'teacher' : 'student';
    const isTeacher = state.profileRoleDraft === 'teacher';

    const stuBtn = document.getElementById('prof-role-student-btn');
    const tchBtn = document.getElementById('prof-role-teacher-btn');
    if (stuBtn) stuBtn.className = !isTeacher
      ? 'py-2 rounded-xl bg-orange-500 text-white font-semibold text-xs shadow-sm'
      : 'py-2 rounded-xl bg-slate-100 text-slate-600 font-medium text-xs';
    if (tchBtn) tchBtn.className = isTeacher
      ? 'py-2 rounded-xl bg-indigo-600 text-white font-semibold text-xs shadow-sm'
      : 'py-2 rounded-xl bg-slate-100 text-slate-600 font-medium text-xs';

    document.getElementById('prof-student-fields')?.classList.toggle('hidden', isTeacher);
    document.getElementById('prof-teacher-fields')?.classList.toggle('hidden', !isTeacher);

    const roomInput = document.getElementById('prof-room');
    const teacherInput = document.getElementById('prof-teacher-room');
    if (roomInput) roomInput.required = !isTeacher;
    if (teacherInput) teacherInput.required = isTeacher;
  },

  openMemberAuth() {
    document.getElementById('member-auth-error').classList.add('hidden');
    this.switchAuthMode('login');
    document.getElementById('member-auth-modal').classList.remove('hidden');
  },

  closeMemberAuth() {
    document.getElementById('member-auth-modal').classList.add('hidden');
  },

  switchAuthMode(mode) {
    state.authMode = mode;
    const isLogin = mode === 'login';
    document.getElementById('auth-tab-login').className = isLogin
      ? 'py-1.5 rounded-lg bg-white text-slate-900 shadow-sm'
      : 'py-1.5 rounded-lg text-slate-500';
    document.getElementById('auth-tab-register').className = !isLogin
      ? 'py-1.5 rounded-lg bg-white text-slate-900 shadow-sm'
      : 'py-1.5 rounded-lg text-slate-500';
    document.getElementById('member-auth-submit').textContent = isLogin ? 'เข้าสู่ระบบ' : 'สมัครสมาชิกใหม่';
    document.getElementById('member-forgot-pw-btn').classList.toggle('hidden', !isLogin);
  },

  async loginWithGoogle() {
    const errEl = document.getElementById('member-auth-error');
    errEl.classList.add('hidden');
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
      this.closeMemberAuth();
    } catch (err) {
      errEl.textContent = 'เข้าสู่ระบบด้วย Google ไม่สำเร็จ: ' + err.message;
      errEl.classList.remove('hidden');
    }
  },

  async submitMemberAuth(e) {
    e.preventDefault();
    const errEl = document.getElementById('member-auth-error');
    const btn = document.getElementById('member-auth-submit');
    errEl.classList.add('hidden');
    btn.disabled = true;

    const email = document.getElementById('member-email').value.trim();
    const password = document.getElementById('member-password').value;
    try {
      if (state.authMode === 'register') {
        await createUserWithEmailAndPassword(auth, email, password);
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
      this.closeMemberAuth();
    } catch (err) {
      errEl.textContent = state.authMode === 'register'
        ? 'สมัครไม่สำเร็จ (อีเมลนี้อาจถูกใช้แล้ว หรือรหัสผ่านสั้นเกินไป)'
        : 'อีเมลหรือรหัสผ่านไม่ถูกต้องครับ';
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  },

  async forgotPassword() {
    const email = document.getElementById('member-email').value.trim();
    if (!email) return alert('กรุณากรอกอีเมลของคุณในช่องด้านบนก่อนกดลืมรหัสผ่านครับ');
    try {
      await sendPasswordResetEmail(auth, email);
      alert(`ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่ ${email} แล้วครับ เช็กในกล่องขาเข้าหรือ Spam ได้เลย`);
    } catch (err) {
      alert('ส่งลิงก์ไม่สำเร็จ: ' + err.message);
    }
  },

  openProfileModal(forceSetup = false, startInEdit = false) {
    if (!state.user) return this.openMemberAuth();
    const hasProfile = !!state.userProfile;
    const showEdit = forceSetup || startInEdit || !hasProfile;

    document.getElementById('profile-close-btn').classList.toggle('hidden', forceSetup && !hasProfile);
    document.getElementById('profile-view-section').classList.toggle('hidden', showEdit);
    document.getElementById('profile-edit-section').classList.toggle('hidden', !showEdit);
    document.getElementById('profile-password-section').classList.add('hidden');

    if (showEdit) {
      state.avatarDraft = undefined;
      const p = state.userProfile || {};
      document.getElementById('profile-modal-title').textContent = hasProfile ? '✏️ แก้ไขโปรไฟล์' : '🎓 ลงทะเบียนข้อมูลสมาชิก';
      document.getElementById('profile-modal-subtitle').textContent = hasProfile ? 'อัปเดตข้อมูลส่วนตัวหรือเปลี่ยนรูปโปรไฟล์' : 'กรอกครั้งเดียว ใช้สั่งของได้ตลอดเลยครับ';
      document.getElementById('profile-invite-wrap').classList.toggle('hidden', hasProfile || !state.settings.inviteCode);

      document.getElementById('prof-edit-avatar').innerHTML = renderAvatarContent(p.photoData, '👤');
      document.getElementById('prof-remove-avatar-btn').classList.toggle('hidden', !(p.photoData && p.photoData.startsWith('data:image/')));
      document.getElementById('prof-nickname').value = p.nickname || '';
      document.getElementById('prof-firstname').value = p.firstName || '';
      document.getElementById('prof-grade').value = p.grade || 'ม.5';
      document.getElementById('prof-room').value = p.room || '';
      if (document.getElementById('prof-teacher-room')) {
        document.getElementById('prof-teacher-room').value = p.teacherRoom || (p.role === 'teacher' ? p.classRoom : '') || '';
      }
      const phoneInput = document.getElementById('prof-phone') || document.getElementById('prof-student-id');
      if (phoneInput) phoneInput.value = p.phone || '';
      document.getElementById('prof-contact').value = p.contact || '';
      document.getElementById('profile-cancel-edit-btn').classList.toggle('hidden', !hasProfile);

      this.selectProfileRole(p.role || 'student');
    } else {
      document.getElementById('profile-modal-title').textContent = '👤 โปรไฟล์ของฉัน';
      document.getElementById('profile-modal-subtitle').textContent = 'ข้อมูลส่วนตัวสำหรับสั่งซื้อสินค้า';
      renderProfileView();
    }
    document.getElementById('profile-modal').classList.remove('hidden');
  },

  closeProfileModal() {
    document.getElementById('profile-modal').classList.add('hidden');
  },

  enterProfileEditMode() {
    this.openProfileModal(false, true);
  },

  cancelProfileEdit() {
    this.closeProfileModal();
  },

  async handleAvatarSelect(e) {
    const input = e.target;
    const file = input.files[0];
    if (!file) return;
    input.value = '';
    try {
      const cropped = await openImageCropper({
        file,
        shape: 'circle',
        outputSize: 360,
        quality: 0.85,
        title: '✂️ จัดกรอบรูปโปรไฟล์',
        subtitle: 'ลากและซูมให้ใบหน้าอยู่กลางวงกลม'
      });
      if (!cropped) return;
      state.avatarDraft = cropped;
      document.getElementById('prof-edit-avatar').innerHTML = `<img src="${cropped}" class="w-full h-full object-cover" alt="">`;
      document.getElementById('prof-remove-avatar-btn').classList.remove('hidden');
    } catch {
      alert('อ่านไฟล์รูปไม่สำเร็จ กรุณาลองใหม่ครับ');
    }
  },

  removeAvatar() {
    state.avatarDraft = '';
    document.getElementById('prof-edit-avatar').innerHTML = renderAvatarContent('', '👤');
    document.getElementById('prof-remove-avatar-btn').classList.add('hidden');
  },

  async saveProfile(e) {
    e.preventDefault();
    if (!state.user) return;
    const isNew = !state.userProfile;

    if (isNew && state.settings.inviteCode) {
      const inv = (document.getElementById('prof-invite')?.value || '').trim().toUpperCase();
      if (inv !== String(state.settings.inviteCode).trim().toUpperCase()) {
        return alert('รหัสลับไม่ถูกต้องครับ กรุณาถามรหัสจากเจ้าของร้าน');
      }
    }

    const isTeacher = state.profileRoleDraft === 'teacher';
    const grade = isTeacher ? 'ครู' : document.getElementById('prof-grade').value;
    const room = isTeacher ? '' : document.getElementById('prof-room').value.trim();
    const teacherRoomRaw = isTeacher ? (document.getElementById('prof-teacher-room')?.value || '').trim() : '';
    const classRoom = isTeacher
      ? (teacherRoomRaw.startsWith('ห้องพักครู') ? teacherRoomRaw : `ห้องพักครู${teacherRoomRaw}`)
      : `${grade}/${room}`;

    const phoneEl = document.getElementById('prof-phone') || document.getElementById('prof-student-id');
    const phone = (phoneEl?.value || '').trim();

    const data = {
      role: isTeacher ? 'teacher' : 'student',
      nickname: document.getElementById('prof-nickname').value.trim(),
      firstName: document.getElementById('prof-firstname').value.trim(),
      grade,
      room,
      teacherRoom: teacherRoomRaw,
      classRoom,
      phone,
      studentId: '',
      contact: document.getElementById('prof-contact').value.trim(),
      email: state.user.email || '',
      updatedAt: serverTimestamp()
    };

    if (state.avatarDraft !== undefined) data.photoData = state.avatarDraft;
    else if (isNew) data.photoData = '';

    if (isNew) {
      data.stamps = Math.max(0, Number(state.settings.welcomeStamps || 0));
      data.bag = [];
      data.createdAt = serverTimestamp();
    }

    try {
      await setDoc(doc(db, 'users', state.user.uid), data, { merge: true });
      const myCode = getMyReferralCode(state.user.uid);
      setDoc(doc(db, 'referralCodes', myCode), { uid: state.user.uid, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
      if (!state.pendingCheckout) this.closeProfileModal();
    } catch (err) {
      alert('บันทึกข้อมูลไม่สำเร็จ: ' + err.message);
    }
  },

  async submitPostSignupReferral() {
    if (!state.user || !state.userProfile) return;
    if (state.settings.referralEnabled === false) return alert('ระบบชวนเพื่อนปิดใช้งานอยู่ครับ');
    if (state.userProfile.referredByCode) return alert('คุณเคยกรอกโค้ดชวนเพื่อนไปแล้วครับ');

    const deadlineMs = getReferralDeadlineMs(state.userProfile);
    if (Date.now() > deadlineMs) {
      renderProfileView();
      return alert('หมดเวลากรอกโค้ดชวนเพื่อนแล้ว (เกิน 24 ชม. หลังสมัครสมาชิกครับ)');
    }

    const inputEl = document.getElementById('prof-enter-referral-input');
    const code = (inputEl?.value || '').trim().toUpperCase();
    const myCode = getMyReferralCode(state.user.uid);

    if (!code || !code.startsWith('REF-')) return alert('กรุณากรอกรหัสชวนเพื่อนให้ถูกต้อง (ขึ้นต้นด้วย REF-)');
    if (code === myCode) return alert('ไม่สามารถกรอกรหัสชวนเพื่อนของตัวเองได้ครับ');

    const bonus = Math.max(1, Number(state.settings.referralBonusStamps || 2));
    const maxPerUser = Math.max(1, Number(state.settings.referralMaxPerUser || 5));

    try {
      const codeSnap = await getDoc(doc(db, 'referralCodes', code));
      if (!codeSnap.exists() || !codeSnap.data().uid) {
        return alert('ไม่พบรหัสชวนเพื่อนนี้ครับ (ให้เพื่อนลองกดเปิดหน้าโปรไฟล์ของตัวเอง 1 ครั้งเพื่อเปิดใช้งานโค้ดก่อนนะครับ)');
      }
      const referrerUid = codeSnap.data().uid;
      if (referrerUid === state.user.uid) return alert('ไม่สามารถกรอกรหัสของตัวเองได้ครับ');

      const myRef = doc(db, 'users', state.user.uid);
      const friendRef = doc(db, 'users', referrerUid);

      await runTransaction(db, async (tx) => {
        const mySnap = await tx.get(myRef);
        const friendSnap = await tx.get(friendRef);
        if (!friendSnap.exists()) throw new Error('ไม่พบบัญชีเพื่อนเจ้าของโค้ดนี้');
        if (mySnap.data()?.referredByCode) throw new Error('คุณเคยกรอกโค้ดชวนเพื่อนไปแล้วครับ');

        const curCount = Number(friendSnap.data().referralCount || 0);
        if (curCount >= maxPerUser) {
          throw new Error(`เพื่อนเจ้าของโค้ดนี้ชวนเพื่อนครบโควตาสูงสุด ${maxPerUser} คนแล้วครับ`);
        }
        const curStamps = Number(friendSnap.data().stamps || 0);

        tx.update(myRef, {
          referredByCode: code,
          referredByUid: referrerUid,
          referredAt: serverTimestamp()
        });
        tx.update(friendRef, {
          stamps: curStamps + bonus,
          referralCount: curCount + 1
        });
      });

      if (inputEl) inputEl.value = '';
      alert(`✅ ยืนยันโค้ด ${code} สำเร็จ! เพื่อนของคุณได้รับแต้มสะสม +${bonus} ดวงแล้วครับ`);
      renderProfileView();
    } catch (err) {
      alert('ไม่สามารถใช้โค้ดได้: ' + err.message);
    }
  },

  openChangePasswordSection() {
    document.getElementById('profile-modal').classList.remove('hidden');
    document.getElementById('profile-view-section').classList.add('hidden');
    document.getElementById('profile-edit-section').classList.add('hidden');
    document.getElementById('profile-password-section').classList.remove('hidden');

    const hasPasswordProvider = (state.user?.providerData || []).some(p => p.providerId === 'password');
    document.getElementById('pw-google-notice').classList.toggle('hidden', hasPasswordProvider);
    document.getElementById('pw-change-form').classList.toggle('hidden', !hasPasswordProvider);
    document.getElementById('pw-change-error').classList.add('hidden');
  },

  async sendOwnPasswordResetEmail() {
    if (!state.user?.email) return;
    try {
      await sendPasswordResetEmail(auth, state.user.email);
      alert(`ส่งลิงก์ตั้งรหัสผ่านไปที่ ${state.user.email} เรียบร้อยแล้วครับ!`);
    } catch (err) {
      alert('ส่งลิงก์ไม่สำเร็จ: ' + err.message);
    }
  },

  async changeOwnPassword(e) {
    e.preventDefault();
    const errEl = document.getElementById('pw-change-error');
    const btn = document.getElementById('pw-change-submit');
    errEl.classList.add('hidden');

    const curPw = document.getElementById('pw-current').value;
    const newPw = document.getElementById('pw-new').value;
    const confirmPw = document.getElementById('pw-confirm').value;
    if (newPw !== confirmPw) {
      errEl.textContent = 'รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกันครับ';
      errEl.classList.remove('hidden');
      return;
    }

    btn.disabled = true;
    try {
      const cred = EmailAuthProvider.credential(state.user.email, curPw);
      await reauthenticateWithCredential(state.user, cred);
      await updatePassword(state.user, newPw);
      document.getElementById('pw-change-form').reset();
      alert('เปลี่ยนรหัสผ่านเรียบร้อยแล้วครับ!');
      this.closeProfileModal();
    } catch {
      errEl.textContent = 'รหัสผ่านปัจจุบันไม่ถูกต้องครับ';
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  },

  async logoutMember() {
    await signOut(auth);
    this.closeProfileModal();
  },

  openMyOrders() {
    if (!state.user) return this.openMemberAuth();
    renderMyOrders();
    document.getElementById('my-orders-modal').classList.remove('hidden');
  },

  closeMyOrders() {
    document.getElementById('my-orders-modal').classList.add('hidden');
  },

  openRescheduleModal(orderId) {
    const o = (state.myOrders || []).find(x => x.id === orderId);
    if (!o) return;
    state.rescheduleOrderId = orderId;
    state.calOffset.reschedule = 0;
    state.rescheduleDate = getFirstAvailableDeliveryDate(state.currentDateKey, state.settings.closedDeliveryDates);
    document.getElementById('reschedule-order-info').textContent = `ออเดอร์ ${o.orderCode}`;
    document.getElementById('reschedule-modal').classList.remove('hidden');
    renderAllCalendars();
  },

  closeRescheduleModal() {
    document.getElementById('reschedule-modal').classList.add('hidden');
    state.rescheduleOrderId = null;
  },

  selectRescheduleDate(dateKey) {
    state.rescheduleDate = dateKey;
    renderAllCalendars();
  },

  async confirmReschedule() {
    if (!state.rescheduleOrderId || !state.rescheduleDate) return;
    if (!isSelectableDeliveryDate(state.rescheduleDate, state.currentDateKey, state.settings.closedDeliveryDates)) {
      return alert('กรุณาเลือกวันเปิดส่งที่ว่างภายใน 7 วันครับ');
    }
    try {
      await updateDoc(doc(db, 'orders', state.rescheduleOrderId), {
        deliveryDate: state.rescheduleDate,
        needsReschedule: false
      });
      this.closeRescheduleModal();
      alert(`เปลี่ยนวันรับของเป็น ${formatThaiDate(state.rescheduleDate)} เรียบร้อยครับ!`);
    } catch (err) {
      alert('เปลี่ยนวันไม่สำเร็จ: ' + err.message);
    }
  },

  viewSlip(orderId) {
    const o = (state.orders || []).find(x => x.id === orderId) || (state.myOrders || []).find(x => x.id === orderId);
    if (!o?.slipData) return;
    document.getElementById('slip-modal-img').src = o.slipData;
    document.getElementById('slip-modal').classList.remove('hidden');
  }
};