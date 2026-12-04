export const escapeHtml = (str = '') => String(str)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

// สร้างรหัสตรวจสอบ CRC16 สำหรับ PromptPay (EMVCo)
function crc16(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? (((crc << 1) ^ 0x1021) & 0xFFFF) : ((crc << 1) & 0xFFFF);
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

// สร้างข้อความสำหรับแปลงเป็น QR Code พร้อมเพย์แบบล็อกยอด
export function generatePromptPayPayload(id, amount) {
  const clean = String(id || '').replace(/[^0-9]/g, '');
  let target = '';
  if (clean.length === 10 && clean.startsWith('0')) {
    target = '01130066' + clean.slice(1);
  } else if (clean.length === 13) {
    target = '0213' + clean;
  } else if (clean.length === 15) {
    target = '0315' + clean;
  } else {
    return null;
  }
  const merchantInfo = '0016A000000677010111' + target;
  const tag29 = '29' + String(merchantInfo.length).padStart(2, '0') + merchantInfo;
  const amtStr = Number(amount).toFixed(2);
  const tag54 = amount > 0 ? ('54' + String(amtStr.length).padStart(2, '0') + amtStr) : '';
  const raw = '000201' + (amount > 0 ? '010212' : '010211') + tag29 + '5303764' + tag54 + '5802TH' + '6304';
  return raw + crc16(raw);
}

// ย่อขนาดรูปสลิปโอนเงินก่อนบันทึกลงฐานข้อมูล
export function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 720;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.6));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ตัดรูปเป็นสี่เหลี่ยมจัตุรัสตรงกลางและย่อขนาดสำหรับรูปโปรไฟล์ (256x256)
export function compressAvatar(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        canvas.getContext('2d').drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.75));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ย่อขนาดรูปสินค้าก่อนบันทึก (คงสัดส่วนภาพไว้ สูงสุด 500px)
export function compressProductImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 500;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ดึงวันที่และเวลาปัจจุบันตามเขตเวลาประเทศไทย (Asia/Bangkok)
export function getBangkokNow() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const hour = map.hour === '24' ? 0 : Number(map.hour);
  const minute = Number(map.minute);
  const second = Number(map.second);
  return {
    dateKey: `${map.year}-${map.month}-${map.day}`,
    hour,
    minute,
    second,
    totalSeconds: hour * 3600 + minute * 60 + second
  };
}

// แปลงวินาทีเป็นรูปแบบ HH:MM:SS
export function formatCountdown(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = String(Math.floor(s / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const r = String(s % 60).padStart(2, '0');
  return `${h}:${m}:${r}`;
}

// ส่งแจ้งเตือนออเดอร์ใหม่เข้า Discord Webhook
export async function sendDiscordNotification(webhookUrl, order) {
  const url = String(webhookUrl || '').trim();
  if (!url || !/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//i.test(url)) {
    return false;
  }

  const itemsText = (order.items || [])
    .map(it => `• ${it.name} x ${it.qty} (฿${(it.price * it.qty).toLocaleString()})`)
    .join('\n');

  const payload = {
    username: order.shopName || 'School Shop Bot',
    embeds: [{
      title: `🛒 ออเดอร์ใหม่! ${order.orderCode}`,
      color: 16351232,
      fields: [
        {
          name: '👤 ผู้สั่ง',
          value: `${order.customerName} (${order.firstName || '-'}) · ${order.room}\nรหัส ${order.studentId || '-'} · ${order.contact}`,
          inline: false
        },
        {
          name: '📦 รายการสินค้า',
          value: itemsText || '-',
          inline: false
        },
        {
          name: '💰 ยอดโอน',
          value: `**฿${Number(order.total || 0).toLocaleString()}**`,
          inline: true
        },
        {
          name: '📍 จุดรับของ',
          value: order.pickup || 'ห้อง ม.5/1',
          inline: true
        }
      ],
      footer: {
        text: order.note ? `หมายเหตุ: ${order.note}` : 'เข้าหลังบ้านเพื่อตรวจสลิปและจัดใส่ถุง'
      },
      timestamp: new Date().toISOString()
    }]
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return res.ok;
}