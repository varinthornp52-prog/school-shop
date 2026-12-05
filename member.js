import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { doc, setDoc, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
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
  renderAvatarContent,
  getShopAvailability,
  updateCartBar,
  renderAllCalendars
} from "./state.js";
import { renderStampWidgets } from "./engagement.js";
import { openImageCropper } from "./cropper.js";

const googleProvider = new GoogleAuthProvider();

// ---------- ส่วนแสดงผลมุมขวาบน, หน้าโปรไฟล์ และประวัติออเดอร์ของฉัน ----------
export function updateMemberHeaderUI() {
  const expressEnterBtn = document.getElementById('express-enter-btn');
  const expressExitBtn = document.getElementById('express-exit-header-btn');
  const loginBtn = document.getElementById('member-login-btn');
  const profBtn = document.getElementById('member-profile-btn');
  const myOrdBtn = document.getElementById('my-orders-btn');
  const adminBtn = document.getElementById('admin-open-btn');
  const avatarWrap = document.getElementById('header-avatar-wrap');
  const nickEl = document.getElementById('header-nickname');

  if (state.expressMode) {
    expressEnterBtn?.classList.add('hidden');
    expressExitBtn?.classList.remove('hidden');
    loginBtn?.classList.add('hidden');
    profBtn?.classList.add('hidden');
    myOrdBtn?.classList.add('hidden');
    adminBtn?.classList.add('hidden');
    return;
  }

  expressExitBtn?.classList.add('hidden');
  adminBtn?.classList.remove('hidden');

  if (!state.user) {
    expressEnterBtn?.classList.remove('hidden');
    loginBtn?.classList.remove('hidden');
    profBtn?.classList.add('hidden');
    myOrdBtn?.classList.add('hidden');
    return;
  }

  expressEnterBtn?.classList.add('hidden');
  loginBtn?.classList.add('hidden');
  profBtn?.classList.remove('hidden');
  myOrdBtn?.classList.remove('hidden');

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

export function renderProfileView() {
  const p = state.userProfile;
  if (!p) return;
  document.getElementById('prof-view-avatar').innerHTML = renderAvatarContent(p.photoData, '👤');
  document.getElementById('prof-view-nickname').textContent = p.nickname || '-';
  document.getElementById('prof-view-classroom').textContent = p.classRoom || '-';
  document.getElementById('prof-view-firstname').textContent = p.firstName || '-';
  document.getElementById('prof-view-student-id').textContent = p.studentId || '-';
  document.getElementById('prof-view-contact').textContent = p.contact || '-';
  document.getElementById('prof-view-email').textContent = p.email || state.user?.email || '-';

  const stampWrap = document.getElementById('prof-stamp-wrap');
  if (stampWrap) stampWrap.classList.toggle('hidden', state.settings.stampEnabled === false);
  renderStampWidgets();

  const hideChk = document.getElementById('prof-hide-leaderboard');
  if (hideChk) hideChk.checked = !!state.user && state.hiddenLeaderboardUids.has(state.user.uid);
}

export function renderMyOrders() {
  const reschedBanner = document.getElementById('reschedule-alert-banner');
  const needReschedCount = state.myOrders.filter(o => o.needsReschedule && (o.status === 'pending' || o.status === 'confirmed')).length;
  if (reschedBanner) reschedBanner.classList.toggle('hidden', state.expressMode || needReschedCount === 0);

  const refundBanner = document.getElementById('refund-info-alert-banner');
  const needRefundCount = state.myOrders.filter(o => o.status === 'cancelled' && o.refundStatus === 'need_info').length;
  if (refundBanner) refundBanner.classList.toggle('hidden', state.expressMode || needRefundCount === 0);

  const box = document.getElementById('my-orders-list');
  if (!box) return;
  if (!state.myOrders.length) {
    box.innerHTML = '<p class="text-center text-sm text-slate-400 py-8">ยังไม่มีประวัติการสั่งซื้อครับ</p>';
    return;
  }

  box.innerHTML = state.myOrders.map(o => {
    const st = statusMap[o.status] || statusMap.pending;
    const refSt = o.status === 'cancelled' && o.refundStatus ? refundStatusMap[o.refundStatus] : null;
    const isActive = o.status === 'pending' || o.status === 'confirmed';
    const canCustomerCancel = isActive && !o.packed;
    const needAction = o.needsReschedule || (o.status === 'cancelled' && o.refundStatus === 'need_info');

    const deliveryText = o.needsReschedule
      ? `<span class="text-rose-600 font-semibold">⚠️ วันเดิม (${formatThaiDate(o.rescheduleFrom)}) งดส่ง — กรุณาเลือกวันใหม่</span>`
      : `📅 นัดรับ: <strong>${formatThaiDate(o.deliveryDate)}</strong>`;

    let refundInfoHtml = '';
    if (o.status === 'cancelled') {
      const parts = [];
      if (o.cancelReason) {
        parts.push(`<p class="text-rose-700">📝 เหตุผล: ${escapeHtml(o.cancelReason)}</p>`);
      }
      if (o.refundStatus === 'need_info') {
        parts.push('<p class="text-rose-700 font-semibold">💸 แอดมินยกเลิกบิลนี้และรอโอนเงินคืน กรุณากดส่งเบอร์พร้อมเพย์หรือเลขบัญชีด้านล่างครับ</p>');
      } else if (o.refundStatus === 'requested' || o.refundStatus === 'completed') {
        const dest = o.refundMethod === 'promptpay'
          ? `PromptPay ${escapeHtml(o.refundPromptPay || '-')}`
          : `${escapeHtml(o.refundBank || '')} ${escapeHtml(o.refundAccount || '-')}`;
        parts.push(`<p class="${o.refundStatus === 'completed' ? 'text-emerald-700' : 'text-amber-800'}">🏦 ช่องทางรับเงินคืน: <strong>${dest}</strong> (${escapeHtml(o.refundAccountName || '-')})</p>`);
      }
      if (parts.length) {
        refundInfoHtml = `<div class="rounded-xl p-2.5 text-xs space-y-1 border ${o.refundStatus === 'completed' ? 'bg-emerald-50/70 border-emerald-200' : 'bg-rose-50/70 border-rose-200'}">${parts.join('')}</div>`;
      }
    }

    return `
      <div class="border rounded-2xl p-3.5 space-y-2.5 ${needAction ? 'bg-rose-50/70 border-rose-300' : 'bg-slate-50/70'}">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <span class="font-bold text-sm text-orange-600">${escapeHtml(o.orderCode || o.id.slice(0, 6))}</span>
          <div class="flex items-center gap-1.5 flex-wrap">
            ${o.stampsAwarded > 0 ? `<span class="text-[11px] px-2 py-0.5 rounded-full font-semibold bg-amber-100 text-amber-800">★ +${o.stampsAwarded} ดวง</span>` : ''}
            ${o.needsReschedule ? `<span class="text-[11px] px-2.5 py-0.5 rounded-full font-semibold bg-rose-600 text-white">ต้องเลือกวันใหม่</span>` : ''}
            ${isActive && !o.needsReschedule && o.packed ? `<span class="text-[11px] px-2.5 py-0.5 rounded-full font-semibold bg-violet-100 text-violet-700">🛍️ จัดถุงพร้อมรับแล้ว</span>` : ''}
            <span class="text-[11px] px-2.5 py-0.5 rounded-full font-medium ${st.cls}">${st.label}</span>
            ${refSt ? `<span class="text-[11px] px-2.5 py-0.5 rounded-full font-semibold ${refSt.cls}">${refSt.label}</span>` : ''}
          </div>
        </div>
        <p class="text-xs text-slate-600">${deliveryText} · 📍 ${escapeHtml(o.pickup || 'ห้อง ม.5/1')}</p>
        <div class="bg-white rounded-xl p-2.5 text-xs space-y-1 border border-slate-100">
          ${(o.items || []).map(it => `<div class="flex justify-between"><span>${escapeHtml(it.name)} x ${it.qty}</span><span>฿${(it.price * it.qty).toLocaleString()}</span></div>`).join('')}
          ${o.discount > 0 ? `<div class="flex justify-between text-emerald-700 font-medium border-t pt-1 mt-1"><span>🎟️ โค้ด ${escapeHtml(o.couponCode || '')}</span><span>-฿${Number(o.discount).toLocaleString()}</span></div>` : ''}
          ${o.stampDiscount > 0 ? `<div class="flex justify-between text-amber-700 font-medium ${o.discount > 0 ? '' : 'border-t pt-1 mt-1'}"><span>🎫 แลกแต้มสะสม (${Number(o.stampsUsed || 0)} ดวง)</span><span>-฿${Number(o.stampDiscount).toLocaleString()}</span></div>` : ''}
        </div>
        ${refundInfoHtml}
        <div class="flex justify-between items-center pt-1 gap-2 flex-wrap">
          <div class="min-w-0">
            <p class="text-sm font-bold text-slate-900">รวม ฿${Number(o.total || 0).toLocaleString()}</p>
            ${o.note ? `<p class="text-[11px] text-slate-500 truncate">📝 ${escapeHtml(o.note)}</p>` : ''}
          </div>
          <div class="flex gap-1.5 flex-wrap justify-end">
            ${o.needsReschedule && isActive ? `<button onclick="app.openRescheduleModal('${o.id}')" class="text-xs font-semibold px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white">📅 เลือกวันรับใหม่</button>` : ''}
            ${canCustomerCancel ? `<button onclick="app.openCustomerCancelModal('${o.id}', 'cancel')" class="text-xs font-semibold px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200">❌ ยกเลิก</button>` : ''}
            ${o.status === 'cancelled' && o.refundStatus === 'need_info' ? `<button onclick="app.openCustomerCancelModal('${o.id}', 'refund_info')" class="text-xs font-semibold px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white">🏦 ส่งเลขบัญชีรับเงินคืน</button>` : ''}
            ${o.status === 'cancelled' && o.refundStatus === 'completed' && o.refundSlipData ? `<button onclick="app.viewRefundSlip('${o.id}')" class="text-xs font-semibold px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white">🧾 ดูสลิปคืนเงิน</button>` : ''}
            <button onclick="app.reorder('${o.id}')" class="text-xs font-semibold px-3 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white">🔁 สั่งซ้ำ</button>
          </div>
        </div>
      </div>`;
  }).join('');
}

// ---------- คำสั่งที่ผูกกับปุ่มใน HTML (จะถูกรวมเข้า window.app ใน app.js) ----------
export const memberActions = {
  // ล็อกอิน / สมัครสมาชิก / ลืมรหัสผ่าน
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
    document.getElementById('member-forgot-pw-btn').classList.toggle('hidden', isReg);
    document.getElementById('member-auth-error').classList.add('hidden');
  },

  async forgotPassword() {
    const emailInput = document.getElementById('member-email').value.trim();
    const email = emailInput || prompt('กรอกอีเมลที่ใช้สมัครสมาชิก เพื่อรับลิงก์ตั้งรหัสผ่านใหม่:')?.trim();
    if (!email) return;
    try {
      await sendPasswordResetEmail(auth, email);
      alert(`ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่ ${email} แล้วครับ\n(หากไม่พบในกล่องขาเข้า ลองเช็กในโฟลเดอร์ Spam / จดหมายขยะ นะครับ)`);
    } catch (err) {
      alert('ส่งอีเมลไม่สำเร็จ: ' + err.message);
    }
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
      if (state.authMode === 'register') await createUserWithEmailAndPassword(auth, email, pass);
      else await signInWithEmailAndPassword(auth, email, pass);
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

  // โปรไฟล์สมาชิก & เปลี่ยนรหัสผ่านเอง
  openProfileModal(isFirstTime = false, startInEdit = false) {
    const hasProfile = !!state.userProfile;
    document.getElementById('profile-close-btn').classList.toggle('hidden', isFirstTime && !hasProfile);
    document.getElementById('profile-password-section').classList.add('hidden');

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

  openChangePasswordSection() {
    if (!state.user) return;
    document.getElementById('profile-modal-title').textContent = '🔐 เปลี่ยนรหัสผ่าน';
    document.getElementById('profile-modal-subtitle').textContent = `บัญชี: ${state.user.email || '-'}`;
    document.getElementById('profile-view-section').classList.add('hidden');
    document.getElementById('profile-edit-section').classList.add('hidden');
    document.getElementById('profile-password-section').classList.remove('hidden');

    const hasPasswordProvider = (state.user.providerData || []).some(p => p.providerId === 'password');
    document.getElementById('pw-google-notice').classList.toggle('hidden', hasPasswordProvider);
    document.getElementById('pw-change-form').classList.toggle('hidden', !hasPasswordProvider);
    document.getElementById('pw-change-form').reset();
    document.getElementById('pw-change-error').classList.add('hidden');
  },

  async changeOwnPassword(e) {
    e.preventDefault();
    if (!state.user) return;
    const errEl = document.getElementById('pw-change-error');
    const btn = document.getElementById('pw-change-submit');
    const currentPw = document.getElementById('pw-current').value;
    const newPw = document.getElementById('pw-new').value;
    const confirmPw = document.getElementById('pw-confirm').value;
    errEl.classList.add('hidden');

    if (newPw !== confirmPw) {
      errEl.textContent = 'รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกันครับ';
      errEl.classList.remove('hidden');
      return;
    }

    btn.disabled = true;
    btn.textContent = 'กำลังอัปเดตรหัสผ่าน...';
    try {
      const cred = EmailAuthProvider.credential(state.user.email, currentPw);
      await reauthenticateWithCredential(state.user, cred);
      await updatePassword(state.user, newPw);
      alert('เปลี่ยนรหัสผ่านเรียบร้อยแล้วครับ!');
      this.openProfileModal(false, false);
    } catch (err) {
      const msgMap = {
        'auth/wrong-password': 'รหัสผ่านปัจจุบันไม่ถูกต้องครับ',
        'auth/invalid-credential': 'รหัสผ่านปัจจุบันไม่ถูกต้องครับ',
        'auth/weak-password': 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษรครับ',
        'auth/too-many-requests': 'ลองผิดหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่ครับ'
      };
      errEl.textContent = msgMap[err.code] || ('เปลี่ยนรหัสผ่านไม่สำเร็จ: ' + err.message);
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'บันทึกรหัสผ่านใหม่';
    }
  },

  async sendOwnPasswordResetEmail() {
    if (!state.user?.email) return;
    try {
      await sendPasswordResetEmail(auth, state.user.email);
      alert(`ส่งลิงก์ตั้งรหัสผ่านไปที่ ${state.user.email} แล้วครับ (เช็กใน Inbox หรือ Spam ได้เลย)`);
    } catch (err) {
      alert('ส่งอีเมลไม่สำเร็จ: ' + err.message);
    }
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
    document.getElementById('profile-password-section').classList.add('hidden');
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
    const input = e.target;
    const file = input.files[0];
    if (!file) return;
    input.value = '';
    try {
      const cropped = await openImageCropper({
        file,
        shape: 'circle',
        outputSize: 320,
        quality: 0.84,
        title: '⭕ จัดกรอบรูปโปรไฟล์',
        subtitle: 'ลากรูปเพื่อจัดตำแหน่ง และซูมให้พอดีในกรอบวงกลม'
      });
      if (!cropped) return;
      state.avatarDraft = cropped;
      document.getElementById('prof-edit-avatar').innerHTML = renderAvatarContent(cropped, '👤');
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
      if (typed !== requiredCode) return alert('รหัสลับนักเรียนพิริยาลัยฯ ไม่ถูกต้องครับ กรุณาสอบถามรหัสจากเจ้าของร้าน');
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
    if (state.avatarDraft !== undefined) data.photoData = state.avatarDraft;
    if (wasNew) {
      data.stamps = 0;
      data.wishlist = Array.isArray(state.localWishlist) ? state.localWishlist : [];
      data.createdAt = serverTimestamp();
    }

    try {
      await setDoc(doc(db, 'users', state.user.uid), data, { merge: true });
      state.avatarDraft = undefined;
      if (wasNew || state.pendingCheckout) {
        document.getElementById('profile-modal').classList.add('hidden');
      } else {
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

  // ประวัติออเดอร์ & สั่งซ้ำบิลเดิม
  openMyOrders() {
    document.getElementById('my-orders-modal').classList.remove('hidden');
  },

  closeMyOrders() {
    document.getElementById('my-orders-modal').classList.add('hidden');
  },

  reorder(orderId) {
    const avail = getShopAvailability();
    if (!avail.canOrder) return alert(`ไม่สามารถสั่งซ้ำได้ตอนนี้ (${avail.badgeText})`);
    const order = state.myOrders.find(x => x.id === orderId);
    if (!order || !Array.isArray(order.items) || !order.items.length) return;

    let addedItems = 0;
    const unavailable = [];
    const adjusted = [];
    for (const it of order.items) {
      const p = state.products.find(x => x.id === it.productId) || state.products.find(x => x.name === it.name);
      if (!p || p.stock <= 0) {
        unavailable.push(it.name);
        continue;
      }
      const desired = (state.cart[p.id] || 0) + Number(it.qty || 1);
      if (desired > p.stock) {
        state.cart[p.id] = p.stock;
        adjusted.push(`${p.name} (ใส่ได้สูงสุด ${p.stock} ชิ้น)`);
      } else {
        state.cart[p.id] = desired;
      }
      addedItems++;
    }

    this.renderProducts();
    updateCartBar();
    if (addedItems === 0) return alert('ขออภัยครับ สินค้าในบิลนี้หมดสต็อกหรือเลิกขายทั้งหมดแล้ว');
    this.closeMyOrders();
    this.showStorefront();

    const notes = [];
    if (adjusted.length) notes.push('• ปรับจำนวนตามสต็อกจริง: ' + adjusted.join(', '));
    if (unavailable.length) notes.push('• สินค้าหมดแล้ว (ไม่ได้เพิ่ม): ' + unavailable.join(', '));
    alert(notes.length
      ? `เพิ่มสินค้าจากบิล ${order.orderCode || ''} ลงตะกร้าแล้วครับ\n\n${notes.join('\n')}`
      : `เพิ่มสินค้าครบทุกรายการจากบิล ${order.orderCode || ''} ลงตะกร้าแล้วครับ กดแถบตะกร้าด้านล่างเพื่อเลือกวันรับและชำระเงินได้เลย!`);
  },

  // เลือกวันจัดส่งใหม่ (กรณีวันเดิมงดส่ง)
  openRescheduleModal(orderId) {
    const o = state.myOrders.find(x => x.id === orderId);
    if (!o) return;
    state.rescheduleOrderId = orderId;
    state.calOffset.reschedule = 0;
    state.rescheduleDate = getFirstAvailableDeliveryDate(state.currentDateKey, state.settings.closedDeliveryDates);
    document.getElementById('reschedule-order-info').textContent =
      `บิล ${o.orderCode} (วันเดิม ${formatThaiDate(o.rescheduleFrom)} งดจัดส่ง)`;
    document.getElementById('reschedule-modal').classList.remove('hidden');
    renderAllCalendars();
  },

  closeRescheduleModal() {
    state.rescheduleOrderId = null;
    document.getElementById('reschedule-modal').classList.add('hidden');
  },

  selectRescheduleDate(dateKey) {
    state.rescheduleDate = dateKey;
    renderAllCalendars();
  },

  async confirmReschedule() {
    if (!state.rescheduleOrderId || !state.rescheduleDate) {
      return alert('กรุณาเลือกวันจัดส่งใหม่ก่อนครับ');
    }
    if (!isSelectableDeliveryDate(state.rescheduleDate, state.currentDateKey, state.settings.closedDeliveryDates)) {
      return alert('วันที่เลือกไม่เปิดให้บริการแล้ว กรุณาเลือกวันอื่นครับ');
    }
    try {
      await updateDoc(doc(db, 'orders', state.rescheduleOrderId), {
        deliveryDate: state.rescheduleDate,
        needsReschedule: false,
        rescheduledAt: serverTimestamp()
      });
      alert(`เปลี่ยนวันรับของเป็น ${formatThaiDate(state.rescheduleDate)} เรียบร้อยแล้วครับ!`);
      this.closeRescheduleModal();
    } catch (err) {
      alert('บันทึกวันใหม่ไม่สำเร็จ: ' + err.message);
    }
  }
};