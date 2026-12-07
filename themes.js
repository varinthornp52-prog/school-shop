// ระบบธีมร้าน (แก้สีปุ่มในเมนูตั้งค่าลูกค้าไม่ให้กลืนกับพื้นขาว + ปรับเอฟเฟกต์ 0-100%)
export const THEMES = {
  default: {
    id: 'default',
    name: '☀️ ธีมปกติ (มาตรฐาน)',
    shopIcon: '🏪',
    memberFallbackIcon: '👤',
    pickupIcon: '📍',
    garlandHtml: '',
    bannerHtml: '',
    particles: [],
    css: ''
  },
  christmas: {
    id: 'christmas',
    name: '🎄 คริสต์มาส (Christmas)',
    shopIcon: '🎄',
    memberFallbackIcon: '🎅',
    pickupIcon: '🎁',
    garlandHtml: `
      <div class="w-full py-1 text-center text-[11px] sm:text-xs tracking-widest bg-gradient-to-r from-emerald-900 via-red-800 to-emerald-900 text-amber-200 border-b border-amber-400/50 select-none overflow-hidden whitespace-nowrap">
        ✨ 🎄 🔴 🟡 🟢 ❄️ 🎁 🔔 ❄️ 🎄 🔴 🟡 🟢 ✨ 🎁 🔔 ❄️ 🎄 ✨
      </div>`,
    bannerHtml: `
      <div class="mb-3 p-4 rounded-3xl bg-gradient-to-r from-red-800 via-red-600 to-emerald-800 text-white shadow-lg shadow-red-900/15 border-2 border-amber-300/70 relative overflow-hidden">
        <div class="relative z-10 flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <span class="text-3xl sm:text-4xl shrink-0 drop-shadow">🎅</span>
            <div class="min-w-0">
              <p class="font-bold text-sm sm:text-base text-amber-200 tracking-wide">🎄 MERRY CHRISTMAS & HAPPY HOLIDAYS!</p>
              <p class="text-xs text-red-50 truncate">เทศกาลแห่งความสุขมาถึงแล้ว ช้อปขนมอร่อยๆ พร้อมโปรพิเศษได้เลยครับ ❄️</p>
            </div>
          </div>
          <span class="hidden sm:inline-block text-3xl shrink-0">🎁⛄</span>
        </div>
      </div>`,
    particles: ['❄️', '❅', '✨', '🎄', '❄️', '⭐'],
    css: `
      body[data-theme="christmas"] {
        background: radial-gradient(circle at top, #fee2e2 0%, #f0fdf4 45%, #f8fafc 100%);
      }
      body[data-theme="christmas"] header {
        background: linear-gradient(90deg, rgba(127,29,29,0.97) 0%, rgba(185,28,28,0.97) 50%, rgba(6,78,59,0.97) 100%) !important;
        border-bottom: 2px solid #fbbf24 !important;
        box-shadow: 0 4px 20px rgba(153, 27, 27, 0.2);
      }
      body[data-theme="christmas"] #header-shop-name { color: #fef3c7 !important; text-shadow: 0 1px 2px rgba(0,0,0,0.3); }
      body[data-theme="christmas"] #header-cutoff-note { color: #fde68a !important; }
      body[data-theme="christmas"] header button:not(#member-login-btn):not(#express-enter-btn):not(.dropdown-item-btn) {
        background: rgba(255,255,255,0.16) !important;
        border-color: rgba(253,230,138,0.45) !important;
        color: #ffffff !important;
      }
      body[data-theme="christmas"] #member-login-btn {
        background: linear-gradient(135deg, #f59e0b, #fbbf24) !important;
        color: #451a03 !important;
        font-weight: 700;
      }
      body[data-theme="christmas"] #cart-bar > div {
        background: linear-gradient(90deg, #b91c1c 0%, #047857 100%) !important;
        border: 2px solid #fde68a;
        box-shadow: 0 12px 28px -6px rgba(185, 28, 28, 0.45) !important;
      }
      body[data-theme="christmas"] .product-card {
        border-color: #fecaca !important;
        background: linear-gradient(180deg, #ffffff 0%, #fffbfb 100%);
        box-shadow: 0 3px 10px rgba(185, 28, 28, 0.06);
      }
      body[data-theme="christmas"] .product-card:hover {
        border-color: #10b981 !important;
        box-shadow: 0 6px 16px rgba(16, 185, 129, 0.14);
      }
      body[data-theme="christmas"] .shelf-box {
        background: linear-gradient(135deg, #fff1f2 0%, #ecfdf5 100%) !important;
        border: 2px solid #fca5a5 !important;
      }
      body[data-theme="christmas"] #storefront-sidebar > div {
        border-color: #fca5a5 !important;
        box-shadow: 0 4px 12px rgba(185, 28, 28, 0.06);
      }
    `
  },
  newyear: {
    id: 'newyear',
    name: '🎆 ปีใหม่ (New Year)',
    shopIcon: '🎆',
    memberFallbackIcon: '🥳',
    pickupIcon: '🎉',
    garlandHtml: `
      <div class="w-full py-1 text-center text-[11px] sm:text-xs tracking-widest bg-gradient-to-r from-slate-950 via-indigo-900 to-slate-950 text-amber-300 border-b border-amber-400/50 select-none overflow-hidden whitespace-nowrap">
        ✨ 🎆 🥂 🎉 ⭐ 🎊 🎆 ✨ 🥂 🎉 ⭐ 🎊 🎆 ✨
      </div>`,
    bannerHtml: `
      <div class="mb-3 p-4 rounded-3xl bg-gradient-to-r from-indigo-950 via-violet-800 to-amber-600 text-white shadow-lg border-2 border-amber-300/70">
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <span class="text-3xl sm:text-4xl shrink-0">🥳</span>
            <div class="min-w-0">
              <p class="font-bold text-sm sm:text-base text-amber-200">🎆 HAPPY NEW YEAR! ต้อนรับปีใหม่</p>
              <p class="text-xs text-indigo-100 truncate">เริ่มต้นปีใหม่ด้วยของอร่อยและโปรโมชันสุดคุ้มตลอดเดือนครับ ✨</p>
            </div>
          </div>
          <span class="hidden sm:inline-block text-3xl shrink-0">🎆🥂</span>
        </div>
      </div>`,
    particles: ['✨', '⭐', '🎊', '🎆', '✨'],
    css: `
      body[data-theme="newyear"] {
        background: radial-gradient(circle at top, #e0e7ff 0%, #fffbeb 50%, #f8fafc 100%);
      }
      body[data-theme="newyear"] header {
        background: linear-gradient(90deg, rgba(15,23,42,0.97) 0%, rgba(76,29,149,0.97) 100%) !important;
        border-bottom: 2px solid #fbbf24 !important;
      }
      body[data-theme="newyear"] #header-shop-name { color: #fef3c7 !important; }
      body[data-theme="newyear"] #header-cutoff-note { color: #c7d2fe !important; }
      body[data-theme="newyear"] header button:not(#member-login-btn):not(#express-enter-btn):not(.dropdown-item-btn) {
        background: rgba(255,255,255,0.14) !important;
        border-color: rgba(251,191,36,0.45) !important;
        color: #ffffff !important;
      }
      body[data-theme="newyear"] #cart-bar > div {
        background: linear-gradient(90deg, #4338ca, #d97706) !important;
        border: 2px solid #fde68a;
      }
      body[data-theme="newyear"] .shelf-box {
        background: linear-gradient(135deg, #eef2ff 0%, #fffbeb 100%) !important;
        border: 2px solid #a5b4fc !important;
      }
    `
  },
  valentine: {
    id: 'valentine',
    name: '💕 วาเลนไทน์ (Valentine)',
    shopIcon: '💝',
    memberFallbackIcon: '🥰',
    pickupIcon: '💌',
    garlandHtml: `
      <div class="w-full py-1 text-center text-[11px] sm:text-xs tracking-widest bg-gradient-to-r from-rose-600 via-pink-500 to-rose-600 text-pink-100 border-b border-pink-200 select-none overflow-hidden whitespace-nowrap">
        💕 🌹 💌 🍫 💖 🌸 💘 🌹 💌 🍫 💖 🌸 💕
      </div>`,
    bannerHtml: `
      <div class="mb-3 p-4 rounded-3xl bg-gradient-to-r from-rose-500 via-pink-500 to-fuchsia-500 text-white shadow-lg border-2 border-pink-200">
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <span class="text-3xl sm:text-4xl shrink-0">💘</span>
            <div class="min-w-0">
              <p class="font-bold text-sm sm:text-base text-white">💕 HAPPY VALENTINE'S DAY!</p>
              <p class="text-xs text-pink-50 truncate">เติมความหวานให้เพื่อนและคนพิเศษด้วยขนมอร่อยๆ กันครับ 🍫🌹</p>
            </div>
          </div>
          <span class="hidden sm:inline-block text-3xl shrink-0">🌹💝</span>
        </div>
      </div>`,
    particles: ['💕', '🌸', '💖', '🌹', '✨'],
    css: `
      body[data-theme="valentine"] {
        background: radial-gradient(circle at top, #ffe4e6 0%, #fdf2f8 50%, #f8fafc 100%);
      }
      body[data-theme="valentine"] header {
        background: linear-gradient(90deg, rgba(225,29,72,0.96) 0%, rgba(219,39,119,0.96) 100%) !important;
        border-bottom: 2px solid #fbcfe8 !important;
      }
      body[data-theme="valentine"] #header-shop-name { color: #ffffff !important; }
      body[data-theme="valentine"] #header-cutoff-note { color: #fce7f3 !important; }
      body[data-theme="valentine"] header button:not(#member-login-btn):not(#express-enter-btn):not(.dropdown-item-btn) {
        background: rgba(255,255,255,0.18) !important;
        border-color: rgba(255,255,255,0.4) !important;
        color: #ffffff !important;
      }
      body[data-theme="valentine"] #cart-bar > div {
        background: linear-gradient(90deg, #e11d48, #db2777) !important;
        border: 2px solid #fbcfe8;
      }
      body[data-theme="valentine"] .shelf-box {
        background: linear-gradient(135deg, #fff1f2 0%, #fdf2f8 100%) !important;
        border: 2px solid #f9a8d4 !important;
      }
    `
  }
};

const BASE_ANIMATION_CSS = `
  #customer-settings-dropdown button {
    background: transparent !important;
    border-color: transparent !important;
    color: #334155 !important;
  }
  #customer-settings-dropdown button:hover {
    background: #f8fafc !important;
  }
  @keyframes themeParticleFall {
    0% { transform: translateY(-10vh) translateX(0) rotate(0deg); opacity: 0; }
    12% { opacity: 0.9; }
    88% { opacity: 0.9; }
    100% { transform: translateY(105vh) translateX(28px) rotate(360deg); opacity: 0; }
  }
  .theme-particle {
    position: fixed;
    top: -30px;
    pointer-events: none;
    z-index: 25;
    user-select: none;
    animation-name: themeParticleFall;
    animation-timing-function: linear;
    animation-iteration-count: infinite;
  }
`;

export function getThemeEffectLevel() {
  const saved = localStorage.getItem('shop_theme_effect_pct');
  if (saved === null) return 100;
  const n = Number(saved);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 100;
}

export function setThemeEffectLevel(pct, currentThemeId) {
  const val = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  localStorage.setItem('shop_theme_effect_pct', String(val));
  applyShopTheme(currentThemeId);
  return val;
}

export function getThemeConfig(themeId) {
  return THEMES[themeId] || THEMES.default;
}

export function applyShopTheme(themeId) {
  const cfg = getThemeConfig(themeId);
  const effectPct = getThemeEffectLevel();
  const isMuted = effectPct === 0;

  const activeId = isMuted ? 'default' : cfg.id;
  document.body.setAttribute('data-theme', activeId);

  let styleEl = document.getElementById('dynamic-theme-style');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'dynamic-theme-style';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = BASE_ANIMATION_CSS + (isMuted ? '' : (cfg.css || ''));

  const shopIconEl = document.getElementById('header-shop-icon');
  if (shopIconEl) shopIconEl.textContent = isMuted ? '🏪' : cfg.shopIcon;
  const pickupIconEl = document.getElementById('storefront-pickup-icon');
  if (pickupIconEl) pickupIconEl.textContent = isMuted ? '📍' : cfg.pickupIcon;

  const garlandEl = document.getElementById('theme-garland-slot');
  if (garlandEl) {
    garlandEl.innerHTML = isMuted ? '' : (cfg.garlandHtml || '');
    garlandEl.classList.toggle('hidden', isMuted || !cfg.garlandHtml);
  }

  const bannerEl = document.getElementById('theme-banner-slot');
  if (bannerEl) {
    bannerEl.innerHTML = isMuted ? '' : (cfg.bannerHtml || '');
    bannerEl.classList.toggle('hidden', isMuted || !cfg.bannerHtml);
  }

  let layer = document.getElementById('theme-particles-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'theme-particles-layer';
    layer.className = 'pointer-events-none fixed inset-0 overflow-hidden z-20';
    document.body.appendChild(layer);
  }

  if (isMuted || !cfg.particles || !cfg.particles.length) {
    layer.innerHTML = '';
    return;
  }

  const maxCount = window.innerWidth < 640 ? 18 : 30;
  const count = Math.max(0, Math.round((maxCount * effectPct) / 100));
  let html = '';
  for (let i = 0; i < count; i++) {
    const icon = cfg.particles[i % cfg.particles.length];
    const left = ((i * 37 + 11) % 96) + 2;
    const dur = 6.5 + (i % 7) * 1.3;
    const delay = -((i * 1.1) % dur);
    const size = 12 + (i % 4) * 4;
    html += `<span class="theme-particle" style="left:${left}%;font-size:${size}px;animation-duration:${dur}s;animation-delay:${delay}s;">${icon}</span>`;
  }
  layer.innerHTML = html;
}