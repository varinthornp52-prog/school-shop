import {
  doc, updateDoc, runTransaction, increment, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./config.js";
import { escapeHtml, generatePromptPayPayload, compressImage } from "./utils.js";
import { formatThaiDate } from "./calendar.js";
import { state } from "./state.js";
import { syncMonthlyLeaderboard } from "./engagement.js";

// ---------- แจ้งเตือน Discord เมื่อมีการยกเลิก / ส่งข้อมูลขอคืนเงิน ----------
export async function sendDiscordRefundNotification(webhookUrl, info) {
  if (!webhookUrl) return false;
  const methodText = info.total <= 0
    ? '• ยอดสุทธิ ฿0 (ไม่ต้องโอนคืน — รอแอดมินกดคืนสต็อก)'
    : info.refundMethod === 'promptpay'
      ? `• ช่องทาง: **PromptPay**\n• เลขพร้อมเพย์: \`${info.refundPromptPay}\`\n• ชื่อบัญชี: **${info.refundAccountName}**`
      : `• ช่องทาง: **โอนบัญชีธนาคาร (${info.refundBank})**\n• เลขบัญชี: \`${info.refundAccount}\`\n• ชื่อบัญชี: **${info.refundAccountName}**`;

  const fields = [
    { name: '👤 ลูกค้า', value: `${info.customerName} (${info.room || '-'})\nติดต่อ: ${info.contact || '-'}`, inline: true },
    { name: '💸 ยอดที่ต้องคืน', value: `**฿${Number(info.total || 0).toLocaleString()}**`, inline: true },
    { name: '🏦 ข้อมูลรับเงินคืน', value: methodText, inline: false }
  ];
  if (info.cancelReason) {
    fields.push({ name: '📝 เหตุผลการยกเลิก', value: info.cancelReason, inline: false });
  }

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content: `🚨 แจ้งเตือนยกเลิก/คืนเงิน ออเดอร์ **${info.orderCode}** (ยอด **฿${Number(info.total || 0).toLocaleString()}**)`,
      embeds: [{
        title: `💸 คำขอคืนเงิน: ${info.orderCode}`,
        color: 0xe11d48,
        fields,
        footer: { text: info.shopName || 'School Shop' },
        timestamp: new Date().toISOString()
      }]
    })
  });
  return res.ok;
}

// ---------- ฟังก์ชันกลางฝั่งแอดมิน: คืนสต็อก, โควตารายวัน, โค้ดส่วนลด และแต้มสะสม ----------
export async function restoreOrderResources(order) {
  if (!order || order.stockRestored) return;

  for (const it of (order.items || [])) {
    if (!it.productId) continue;
    try { await updateDoc(doc(db, 'products', it.productId), { stock: increment(Number(it.qty || 0)) }); } catch {}
  }

  const usedStamps = Number(order.stampsUsed || 0);
  const awardedStamps = Number(order.stampsAwarded || 0);
  if (order.userId && (usedStamps > 0 || awardedStamps > 0)) {
    const userRef = doc(db, 'users', order.userId);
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

  if (order.dateKey) {
    const totalQty = (order.items || []).reduce((sum, it) => sum + Number(it.qty || 0), 0);
    const statRef = doc(db, 'dailyStats', order.dateKey);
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

  if (order.couponCode) {
    const cpRef = doc(db, 'coupons', order.couponCode);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(cpRef);
        if (!snap.exists()) return;
        tx.update(cpRef, { usedCount: Math.max(0, Number(snap.data().usedCount || 0) - 1) });
      });
    } catch {}
  }
}

// ---------- คำสั่งยกเลิก & คืนเงิน (ฝั่งลูกค้าและฝั่งแอดมิน) ----------
export const refundActions = {
  // ===== ฝั่งลูกค้า: ยกเลิกเอง / ส่งเลขบัญชีรับเงินคืน =====
  openCustomerCancelModal(orderId, mode = 'cancel') {
    const o = state.myOrders.find(x => x.id === orderId);
    if (!o) return;

    if (mode === 'cancel') {
      if (o.packed) return alert('ออเดอร์นี้แอดมินจัดใส่ถุงเรียบร้อยแล้ว จึงไม่สามารถยกเลิกได้ครับ');
      if (o.status !== 'pending' && o.status !== 'confirmed') return;
    }

    state.cancelModalOrderId = orderId;
    state.cancelModalMode = mode;
    state.refundMethodDraft = 'promptpay';

    const total = Number(o.total || 0);
    const needAccount = total > 0;

    document.getElementById('cust-cancel-title').textContent =
      mode === 'refund_info' ? '💸 ส่งข้อมูลรับเงินคืน' : '❌ ยกเลิกออเดอร์ & ขอคืนเงิน';
    document.getElementById('cust-cancel-order-info').textContent =
      `บิล ${o.orderCode} · นัดรับ ${o.deliveryDate ? formatThaiDate(o.deliveryDate) : '-'} · ยอดสุทธิ ฿${total.toLocaleString()}`;

    document.getElementById('cust-cancel-reason-wrap').classList.toggle('hidden', mode === 'refund_info');
    document.getElementById('cust-cancel-reason').value = '';

    document.getElementById('cust-refund-fields-wrap').classList.toggle('hidden', !needAccount);
    document.getElementById('cust-refund-zero-note').classList.toggle('hidden', needAccount);

    document.getElementById('cust-refund-pp-id').value = '';
    document.getElementById('cust-refund-bank').value = 'กสิกรไทย (KBANK)';
    document.getElementById('cust-refund-acc-no').value = '';
    document.getElementById('cust-refund-acc-name').value = '';
    document.getElementById('cust-cancel-submit-btn').textContent =
      mode === 'refund_info'
        ? `ส่งข้อมูลรับเงินคืน (฿${total.toLocaleString()})`
        : (needAccount ? `ยืนยันยกเลิก & ขอคืนเงิน ฿${total.toLocaleString()}` : 'ยืนยันยกเลิกออเดอร์');

    this.switchRefundMethod('promptpay');
    document.getElementById('customer-cancel-modal').classList.remove('hidden');
  },

  closeCustomerCancelModal() {
    state.cancelModalOrderId = null;
    document.getElementById('customer-cancel-modal').classList.add('hidden');
  },

  switchRefundMethod(method) {
    state.refundMethodDraft = method;
    const isPP = method === 'promptpay';
    document.getElementById('refund-tab-pp').className = isPP
      ? 'py-2 rounded-lg bg-white text-slate-900 shadow-sm font-semibold'
      : 'py-2 rounded-lg text-slate-500';
    document.getElementById('refund-tab-bank').className = !isPP
      ? 'py-2 rounded-lg bg-white text-slate-900 shadow-sm font-semibold'
      : 'py-2 rounded-lg text-slate-500';

    document.getElementById('refund-pp-wrap').classList.toggle('hidden', !isPP);
    document.getElementById('refund-bank-wrap').classList.toggle('hidden', isPP);
  },

  async submitCustomerCancelOrRefund(e) {
    e.preventDefault();
    if (!state.user || !state.cancelModalOrderId) return;
    const o = state.myOrders.find(x => x.id === state.cancelModalOrderId);
    if (!o) return;

    const total = Number(o.total || 0);
    const mode = state.cancelModalMode;
    const reason = (document.getElementById('cust-cancel-reason').value || '').trim();

    let refundMethod = '';
    let refundPromptPay = '';
    let refundBank = '';
    let refundAccount = '';
    let refundAccountName = '';

    if (total > 0) {
      refundMethod = state.refundMethodDraft;
      refundAccountName = (document.getElementById('cust-refund-acc-name').value || '').trim();
      if (!refundAccountName) return alert('กรุณากรอกชื่อบัญชีผู้รับเงินคืนครับ');

      if (refundMethod === 'promptpay') {
        const digits = (document.getElementById('cust-refund-pp-id').value || '').replace(/\D/g, '');
        if (digits.length !== 10 && digits.length !== 13) {
          return alert('กรุณากรอกเบอร์พร้อมเพย์ 10 หลัก หรือเลขบัตรประชาชน 13 หลักให้ถูกต้องครับ');
        }
        refundPromptPay = digits;
      } else {
        refundBank = document.getElementById('cust-refund-bank').value;
        refundAccount = (document.getElementById('cust-refund-acc-no').value || '').trim();
        if (refundAccount.replace(/\D/g, '').length < 8) {
          return alert('กรุณากรอกเลขบัญชีธนาคารให้ถูกต้องครับ');
        }
      }
    }

    const btn = document.getElementById('cust-cancel-submit-btn');
    btn.disabled = true;

    try {
      if (mode === 'refund_info') {
        await updateDoc(doc(db, 'orders', o.id), {
          refundStatus: 'requested',
          refundMethod,
          refundPromptPay,
          refundBank,
          refundAccount,
          refundAccountName,
          refundRequestedAt: serverTimestamp()
        });
      } else {
        await updateDoc(doc(db, 'orders', o.id), {
          status: 'cancelled',
          needsReschedule: false,
          cancelledBy: 'customer',
          cancelReason: reason,
          cancelledAt: serverTimestamp(),
          stockRestored: false,
          refundStatus: total > 0 ? 'requested' : 'none',
          refundMethod,
          refundPromptPay,
          refundBank,
          refundAccount,
          refundAccountName
        });
      }

      if (state.discordWebhookUrl) {
        sendDiscordRefundNotification(state.discordWebhookUrl, {
          shopName: state.settings.shopName,
          orderCode: o.orderCode,
          customerName: o.customerName,
          room: o.room,
          contact: o.contact,
          total,
          cancelReason: mode === 'refund_info' ? 'ลูกค้าส่งข้อมูลรับเงินคืน (หลังแอดมินยกเลิก)' : reason,
          refundMethod,
          refundPromptPay,
          refundBank,
          refundAccount,
          refundAccountName
        }).catch(() => {});
      }

      this.closeCustomerCancelModal();
      alert(total > 0
        ? `ส่งคำขอคืนเงินบิล ${o.orderCode} เรียบร้อยครับ! แอดมินได้รับแจ้งเตือนแล้ว เมื่อโอนคืนเสร็จจะมีสลิปแนบให้ดูในหน้า "🧾 ออเดอร์"`
        : `ยกเลิกออเดอร์ ${o.orderCode} เรียบร้อยแล้วครับ`);
    } catch (err) {
      alert('ทำรายการไม่สำเร็จ: ' + err.message);
    } finally {
      btn.disabled = false;
    }
  },

  viewRefundSlip(orderId) {
    const o = state.orders.find(x => x.id === orderId) || state.myOrders.find(x => x.id === orderId);
    if (!o?.refundSlipData) return;
    document.getElementById('slip-modal-img').src = o.refundSlipData;
    document.getElementById('slip-modal').classList.remove('hidden');
  },

  // ===== ฝั่งแอดมิน: ยกเลิกออเดอร์แบบเลือกได้ + จัดการโอนคืน & แนบสลิป =====
  openAdminCancelChoiceModal(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o || o.status === 'cancelled') return;
    state.adminCancelOrderId = orderId;

    const total = Number(o.total || 0);
    const canAskCustomer = total > 0 && !o.isExpress && !!o.userId;

    document.getElementById('adm-cancel-order-info').textContent =
      `บิล ${o.orderCode} · ${o.customerName} (${o.room || 'สั่งด่วน'}) · ยอด ฿${total.toLocaleString()}`;
    document.getElementById('adm-cancel-reason').value = '';
    document.getElementById('adm-cancel-ask-refund-btn').classList.toggle('hidden', !canAskCustomer);
    document.getElementById('adm-cancel-express-note').classList.toggle('hidden', !(total > 0 && o.isExpress));

    document.getElementById('admin-cancel-choice-modal').classList.remove('hidden');
  },

  closeAdminCancelChoiceModal() {
    state.adminCancelOrderId = null;
    document.getElementById('admin-cancel-choice-modal').classList.add('hidden');
  },

  async executeAdminCancel(needRefundInfo) {
    const orderId = state.adminCancelOrderId;
    const o = state.orders.find(x => x.id === orderId);
    if (!o || o.status === 'cancelled') return;

    const reason = (document.getElementById('adm-cancel-reason').value || '').trim();
    try {
      await restoreOrderResources(o);
      await updateDoc(doc(db, 'orders', o.id), {
        status: 'cancelled',
        needsReschedule: false,
        cancelledBy: 'admin',
        cancelReason: reason,
        cancelledAt: serverTimestamp(),
        stampsAwarded: 0,
        stockRestored: true,
        refundStatus: needRefundInfo ? 'need_info' : 'none'
      });
      syncMonthlyLeaderboard();
      this.closeAdminCancelChoiceModal();
      alert(needRefundInfo
        ? `ยกเลิกบิล ${o.orderCode} และส่งแจ้งเตือนขอเลขบัญชีคืนเงินไปที่หน้าเว็บของลูกค้าแล้วครับ`
        : `ยกเลิกบิล ${o.orderCode} พร้อมคืนสต็อกและโควตาเรียบร้อยครับ`);
    } catch (err) {
      alert('ยกเลิกไม่สำเร็จ: ' + err.message);
    }
  },

  openAdminRefundModal(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    state.adminRefundOrderId = orderId;
    state.adminRefundSlipBase64 = '';

    const total = Number(o.total || 0);
    document.getElementById('adm-refund-order-info').textContent =
      `บิล ${o.orderCode} · ${o.customerName} (${o.room || '-'}) · ยอดคืน ฿${total.toLocaleString()}`;
    document.getElementById('adm-refund-reason').textContent = o.cancelReason ? `📝 เหตุผล: ${o.cancelReason}` : '';
    document.getElementById('adm-refund-reason').classList.toggle('hidden', !o.cancelReason);

    const qrWrap = document.getElementById('adm-refund-qr-wrap');
    const qrBox = document.getElementById('adm-refund-qr');
    const bankBox = document.getElementById('adm-refund-bank-box');

    if (o.refundMethod === 'promptpay' && o.refundPromptPay) {
      qrWrap.classList.remove('hidden');
      bankBox.classList.add('hidden');
      qrBox.innerHTML = '';
      const payload = generatePromptPayPayload(o.refundPromptPay, total);
      if (payload) {
        new QRCode(qrBox, { text: payload, width: 190, height: 190, correctLevel: QRCode.CorrectLevel.M });
      }
      document.getElementById('adm-refund-pp-info').innerHTML =
        `<strong>${escapeHtml(o.refundAccountName || '-')}</strong><br>พร้อมเพย์: <span class="font-mono font-bold">${escapeHtml(o.refundPromptPay)}</span> · ยอดคืน ฿${total.toLocaleString()}`;
    } else {
      qrWrap.classList.add('hidden');
      bankBox.classList.remove('hidden');
      bankBox.innerHTML = `
        <p class="text-xs text-slate-500">โอนคืนบัญชีธนาคาร</p>
        <p class="font-bold text-sm text-slate-900 mt-0.5">${escapeHtml(o.refundBank || '-')}</p>
        <div class="flex items-center justify-between gap-2 bg-white border rounded-xl px-3 py-2 mt-1.5">
          <span class="font-mono font-bold text-base text-orange-600">${escapeHtml(o.refundAccount || '-')}</span>
          <button type="button" onclick="app.copyRefundAccount('${escapeHtml(o.refundAccount || '')}')" class="text-xs px-2.5 py-1 rounded-lg bg-slate-900 text-white font-medium">คัดลอก</button>
        </div>
        <p class="text-xs text-slate-700 mt-1.5">ชื่อบัญชี: <strong>${escapeHtml(o.refundAccountName || '-')}</strong></p>
        <p class="text-xs font-bold text-rose-600 mt-1">ยอดที่ต้องโอนคืน: ฿${total.toLocaleString()}</p>`;
    }

    document.getElementById('adm-refund-slip-input').value = '';
    document.getElementById('adm-refund-slip-preview').classList.add('hidden');
    document.getElementById('admin-refund-modal').classList.remove('hidden');
  },

  closeAdminRefundModal() {
    state.adminRefundOrderId = null;
    state.adminRefundSlipBase64 = '';
    document.getElementById('admin-refund-modal').classList.add('hidden');
  },

  async copyRefundAccount(accNo) {
    try {
      await navigator.clipboard.writeText(accNo);
      alert(`คัดลอกเลขบัญชี ${accNo} แล้วครับ`);
    } catch {
      alert(`เลขบัญชี: ${accNo}`);
    }
  },

  async handleRefundSlipSelect(e) {
    const file = e.target.files[0];
    if (!file) return;
    try {
      state.adminRefundSlipBase64 = await compressImage(file);
      const preview = document.getElementById('adm-refund-slip-preview');
      preview.src = state.adminRefundSlipBase64;
      preview.classList.remove('hidden');
    } catch {
      alert('อ่านไฟล์รูปสลิปไม่สำเร็จ กรุณาลองใหม่ครับ');
    }
  },

  async confirmAdminRefund(e) {
    e.preventDefault();
    const o = state.orders.find(x => x.id === state.adminRefundOrderId);
    if (!o) return;
    if (!state.adminRefundSlipBase64) return alert('กรุณาแนบรูปสลิปโอนเงินคืนให้ลูกค้าตรวจสอบก่อนครับ');

    const btn = document.getElementById('adm-refund-confirm-btn');
    btn.disabled = true;
    btn.textContent = 'กำลังบันทึกการคืนเงิน...';
    try {
      if (!o.stockRestored) {
        await restoreOrderResources(o);
      }
      await updateDoc(doc(db, 'orders', o.id), {
        refundStatus: 'completed',
        refundSlipData: state.adminRefundSlipBase64,
        refundedAt: serverTimestamp(),
        stampsAwarded: 0,
        stockRestored: true
      });
      syncMonthlyLeaderboard();
      this.closeAdminRefundModal();
      alert(`บันทึกการโอนเงินคืนบิล ${o.orderCode} พร้อมแนบสลิปเรียบร้อยแล้วครับ!`);
    } catch (err) {
      alert('บันทึกไม่สำเร็จ: ' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '✅ ยืนยันโอนคืน & แนบสลิปให้ลูกค้า';
    }
  },

  async adminRestoreCancelledStock(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o || o.stockRestored) return;
    if (!confirm(`คืนสต็อกและปรับแต้ม/โควตาของบิล ${o.orderCode} กลับเข้าระบบ?`)) return;
    try {
      await restoreOrderResources(o);
      await updateDoc(doc(db, 'orders', o.id), { stockRestored: true, stampsAwarded: 0 });
      syncMonthlyLeaderboard();
      alert('คืนสต็อกและปรับโควตาเรียบร้อยครับ!');
    } catch (err) {
      alert('คืนสต็อกไม่สำเร็จ: ' + err.message);
    }
  }
};