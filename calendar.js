const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const THAI_DAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

export function addDaysToKey(dateKey, days) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function isWeekendKey(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 0 || dow === 6;
}

export function isDeliveryClosed(dateKey, closedDates = []) {
  return isWeekendKey(dateKey) || (closedDates || []).includes(dateKey);
}

export function isSelectableDeliveryDate(dateKey, todayKey, closedDates = []) {
  const minKey = addDaysToKey(todayKey, 1);
  const maxKey = addDaysToKey(todayKey, 7);
  return dateKey >= minKey && dateKey <= maxKey && !isDeliveryClosed(dateKey, closedDates);
}

export function getFirstAvailableDeliveryDate(todayKey, closedDates = []) {
  for (let i = 1; i <= 7; i++) {
    const k = addDaysToKey(todayKey, i);
    if (!isDeliveryClosed(k, closedDates)) return k;
  }
  return '';
}

export function formatThaiDate(dateKey) {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return 'ไม่ระบุวัน';
  const [y, m, d] = dateKey.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${THAI_DAYS[dow]} ${d} ${THAI_MONTHS[m - 1]}`;
}

export function getOffsetYearMonth(todayKey, monthOffset = 0) {
  const [y, m] = todayKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + monthOffset, 1));
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1 };
}

// สร้าง HTML ปฏิทิน (ใช้ร่วมกันทั้งหน้าร้าน, หลังบ้าน, หน้าชำระเงิน และหน้าเลือกวันใหม่)
export function buildCalendarHTML({
  calKey,
  mode, // 'customer' | 'admin' | 'picker'
  todayKey,
  monthOffset = 0,
  closedDates = [],
  selectedDate = '',
  orderCountMap = {},
  clickAction = ''
}) {
  const { year, month } = getOffsetYearMonth(todayKey, monthOffset);
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const minPick = addDaysToKey(todayKey, 1);
  const maxPick = addDaysToKey(todayKey, 7);

  let cells = '';
  for (let i = 0; i < firstDow; i++) cells += '<div></div>';

  for (let day = 1; day <= daysInMonth; day++) {
    const dk = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const weekend = isWeekendKey(dk);
    const adminClosed = (closedDates || []).includes(dk);
    const isPast = dk < todayKey;
    const isToday = dk === todayKey;
    const count = Number(orderCountMap[dk] || 0);

    let cls = 'relative h-9 rounded-xl text-xs font-medium flex flex-col items-center justify-center transition ';
    let disabled = true;
    let extra = '';

    if (mode === 'admin') {
      if (weekend) {
        cls += 'bg-slate-100 text-slate-400 cursor-not-allowed';
      } else if (adminClosed) {
        cls += 'bg-rose-100 hover:bg-rose-200 text-rose-700 line-through cursor-pointer';
        disabled = false;
      } else {
        cls += isPast
          ? 'bg-slate-50 text-slate-400 hover:bg-slate-100 cursor-pointer'
          : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/70 cursor-pointer';
        disabled = false;
      }
      if (count > 0) {
        extra = `<span class="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-orange-500 text-white text-[9px] font-bold flex items-center justify-center">${count}</span>`;
      }
    } else if (mode === 'customer') {
      if (weekend) cls += 'bg-slate-100 text-slate-400';
      else if (adminClosed) cls += 'bg-rose-100 text-rose-600 line-through';
      else if (isPast) cls += 'text-slate-300';
      else cls += 'bg-emerald-50 text-emerald-800 border border-emerald-200/70';
    } else if (mode === 'picker') {
      const inRange = dk >= minPick && dk <= maxPick;
      const canPick = inRange && !weekend && !adminClosed;
      if (selectedDate === dk) {
        cls += 'bg-orange-500 text-white font-bold shadow-sm cursor-pointer';
        disabled = false;
      } else if (canPick) {
        cls += 'bg-emerald-50 hover:bg-orange-100 text-emerald-800 border border-emerald-300 cursor-pointer';
        disabled = false;
      } else if (inRange && adminClosed) {
        cls += 'bg-rose-50 text-rose-400 line-through cursor-not-allowed';
      } else {
        cls += 'text-slate-300 cursor-not-allowed';
      }
    }

    if (isToday && selectedDate !== dk) cls += ' ring-2 ring-blue-500';

    cells += disabled
      ? `<div class="${cls}"><span>${day}</span>${extra}</div>`
      : `<button type="button" onclick="${clickAction}('${dk}')" class="${cls}"><span>${day}</span>${extra}</button>`;
  }

  return `
    <div class="space-y-2.5">
      <div class="flex items-center justify-between">
        <button type="button" onclick="app.shiftCalMonth('${calKey}', -1)" class="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">◀</button>
        <span class="font-bold text-sm text-slate-900">${THAI_MONTHS[month - 1]} ${year + 543}</span>
        <button type="button" onclick="app.shiftCalMonth('${calKey}', 1)" class="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">▶</button>
      </div>
      <div class="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-slate-400">
        ${THAI_DAYS.map((d, i) => `<div class="${i === 0 || i === 6 ? 'text-rose-400' : ''}">${d}</div>`).join('')}
      </div>
      <div class="grid grid-cols-7 gap-1">${cells}</div>
      <div class="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-[10px] text-slate-500 border-t border-slate-100">
        <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded bg-emerald-200 inline-block"></span>เปิดส่ง</span>
        <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded bg-rose-200 inline-block"></span>งดส่ง</span>
        <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded bg-slate-200 inline-block"></span>เสาร์-อาทิตย์</span>
      </div>
    </div>`;
}