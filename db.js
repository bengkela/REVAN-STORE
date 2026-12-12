/* =====================================================
   REVAN STORE – db.js
   Lapisan data bersama untuk toko (index.html) dan panel admin.

   Cara kerja (tanpa backend):
   1. Admin mengedit data di admin.html → tersimpan di localStorage browser admin.
   2. Admin menekan "Unduh data.json" lalu mengunggahnya ke hosting
      (folder yang sama dengan index.html).
   3. Pelanggan otomatis membaca data.json → promo & harga baru aktif.

   Data terbaru (updatedAt terbesar) antara localStorage dan data.json dipakai.
   JANGAN simpan rahasia (API key, password) di data ini: file bersifat publik.
   ===================================================== */
(() => {
  'use strict';

  const LS_KEY = 'revan:db:v1';
  const USED_KEY = 'revan:used';   // kode promo yang sudah dipakai di perangkat ini
  const DATA_URL = 'data.json';

  /* ---------- Data bawaan ---------- */
  const DEFAULT_PACKAGES = {
    'Bloodstrike':    [['100 Gold', 15000], ['310 Gold', 45000], ['520 Gold', 75000], ['1060 Gold', 150000]],
    'Magic Chess':    [['86 Diamond', 24000], ['172 Diamond', 47500], ['344 Diamond', 93000], ['706 Diamond', 190000]],
    'Mobile Legends': [['86 Diamond', 24000], ['172 Diamond', 47500], ['257 Diamond', 70000], ['514 Diamond', 138000], ['1002 Diamond', 265000]],
    'Free Fire':      [['70 Diamond', 10000], ['140 Diamond', 20000], ['355 Diamond', 50000], ['720 Diamond', 100000]],
    'PUBG Mobile':    [['60 UC', 15000], ['325 UC', 75000], ['660 UC', 150000], ['1800 UC', 400000]],
    'FC Mobile':      [['100 FC Points', 15000], ['520 FC Points', 75000], ['1070 FC Points', 150000], ['2200 FC Points', 300000]],
    'PES':            [['130 Coin', 15000], ['300 Coin', 35000], ['550 Coin', 65000], ['1200 Coin', 140000]],
    'HOK':            [['16 Token', 5000], ['80 Token', 25000], ['240 Token', 75000], ['400 Token', 125000]]
  };

  const defaults = () => ({
    version: 1,
    updatedAt: 0,
    settings: {
      storeName: 'REVAN STORE',
      whatsapp: '6280000000000',
      staticQris: '',
      statusEndpoint: '',
      demoMode: true,
      qrisExpiryMinutes: 15,
      defaultCity: 'Jakarta',
      minTopup: 10000,
      minQris: 1000
    },
    announcement: { enabled: false, type: 'info', text: '' },
    packages: JSON.parse(JSON.stringify(DEFAULT_PACKAGES)),
    promos: [{
      code: 'BARU10', type: 'percent', value: 10, minPurchase: 20000, maxDiscount: 15000,
      startsAt: '', expiresAt: '', games: [], oncePerDevice: true, active: true,
      note: 'Diskon pengguna baru'
    }]
  });

  /* ---------- Sanitasi: semua data masuk (data.json / impor) dibersihkan ---------- */
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const num = (v, min, max, fb) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb; };
  const dateStr = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
  const normalizeCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);

  function sanitize(raw) {
    const out = defaults();
    if (!raw || typeof raw !== 'object') return out;
    out.updatedAt = num(raw.updatedAt, 0, 9e15, 0);

    // Pengaturan toko
    const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    Object.keys(out.settings).forEach((k) => {
      const d = out.settings[k];
      if (typeof d === 'string' && typeof s[k] === 'string') out.settings[k] = s[k].trim().slice(0, 2000);
      else if (typeof d === 'number' && s[k] !== undefined) out.settings[k] = num(s[k], 0, 1e9, d);
      else if (typeof d === 'boolean' && typeof s[k] === 'boolean') out.settings[k] = s[k];
    });
    out.settings.whatsapp = out.settings.whatsapp.replace(/\D/g, '') || defaults().settings.whatsapp;

    // Pengumuman
    const a = raw.announcement && typeof raw.announcement === 'object' ? raw.announcement : {};
    out.announcement = {
      enabled: a.enabled === true,
      type: ['info', 'success', 'warning'].includes(a.type) ? a.type : 'info',
      text: str(a.text, 200)
    };

    // Paket & harga (hanya game yang dikenal)
    const p = raw.packages && typeof raw.packages === 'object' ? raw.packages : {};
    Object.keys(out.packages).forEach((game) => {
      if (!Array.isArray(p[game])) return;
      const items = p[game].filter(Array.isArray).slice(0, 40)
        .map(([l, pr]) => [str(l, 40), Math.round(num(pr, 0, 1e8, -1))])
        .filter(([l, pr]) => l && pr > 0);
      if (items.length) out.packages[game] = items;
    });

    // Promo
    if (Array.isArray(raw.promos)) {
      const seen = new Set();
      out.promos = [];
      raw.promos.slice(0, 200).forEach((x) => {
        if (!x || typeof x !== 'object') return;
        const code = normalizeCode(x.code);
        const type = x.type === 'fixed' ? 'fixed' : 'percent';
        const value = num(x.value, 0, type === 'percent' ? 100 : 1e8, 0);
        if (code.length < 3 || value <= 0 || seen.has(code)) return;
        seen.add(code);
        out.promos.push({
          code, type, value,
          minPurchase: num(x.minPurchase, 0, 1e9, 0),
          maxDiscount: num(x.maxDiscount, 0, 1e9, 0),
          startsAt: dateStr(x.startsAt),
          expiresAt: dateStr(x.expiresAt),
          games: Array.isArray(x.games) ? x.games.filter((g) => g in out.packages) : [],
          oncePerDevice: x.oncePerDevice === true,
          active: x.active !== false,
          note: str(x.note, 100)
        });
      });
    }
    return out;
  }

  /* ---------- Penyimpanan & pemuatan ---------- */
  let state = defaults();

  function readLocal() {
    try { const r = localStorage.getItem(LS_KEY); return r ? JSON.parse(r) : null; } catch { return null; }
  }
  function writeLocal() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); return true; } catch { return false; }
  }

  // Muat data.json (jika ada) lalu pilih yang paling baru
  const ready = (async () => {
    let remote = null;
    try {
      const res = await fetch(`${DATA_URL}?_=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) remote = sanitize(await res.json());
    } catch { /* belum ada data.json / dibuka dari file:// */ }
    const rawLocal = readLocal();
    const local = rawLocal ? sanitize(rawLocal) : null;
    if (local && (!remote || local.updatedAt >= remote.updatedAt)) state = local;
    else state = remote || defaults();
  })();

  /* ---------- Promo ---------- */
  const fmt = (n) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  function usedSet() {
    try { return new Set(JSON.parse(localStorage.getItem(USED_KEY) || '[]')); } catch { return new Set(); }
  }
  function markPromoUsed(code) {
    const set = usedSet(); set.add(normalizeCode(code));
    try { localStorage.setItem(USED_KEY, JSON.stringify([...set])); } catch { /* abaikan */ }
  }

  // Memeriksa kode promo. Mengembalikan { ok, discount, message, promo }
  function validatePromo(codeRaw, subtotal, game) {
    const fail = (message) => ({ ok: false, discount: 0, message, promo: null });
    const code = normalizeCode(codeRaw);
    if (!code) return fail('Masukkan kode promo.');
    const p = state.promos.find((x) => x.code === code);
    if (!p || !p.active) return fail('Kode promo tidak ditemukan atau tidak aktif.');

    const today = todayStr();
    if (p.startsAt && today < p.startsAt) return fail('Promo belum dimulai.');
    if (p.expiresAt && today > p.expiresAt) return fail('Promo sudah berakhir.');
    if (p.games.length && !p.games.includes(game)) return fail(`Promo hanya berlaku untuk: ${p.games.join(', ')}.`);
    if (subtotal < p.minPurchase) return fail(`Minimal pembelian ${fmt(p.minPurchase)}.`);
    if (p.oncePerDevice && usedSet().has(code)) return fail('Kode ini sudah kamu pakai di perangkat ini.');

    let discount = p.type === 'percent' ? Math.floor((subtotal * p.value) / 100) : Math.floor(p.value);
    if (p.type === 'percent' && p.maxDiscount > 0) discount = Math.min(discount, p.maxDiscount);
    discount = Math.min(discount, Math.max(0, subtotal - 1000)); // total tidak boleh di bawah Rp1.000
    return { ok: true, discount, promo: p, message: `Hemat ${fmt(discount)} dengan kode ${code}.` };
  }

  /* ---------- API publik ---------- */
  window.RevanDB = {
    ready,
    get: () => state,
    defaults,
    sanitize,
    normalizeCode,
    todayStr,
    validatePromo,
    markPromoUsed,
    save() { state.updatedAt = Date.now(); return writeLocal(); },
    replace(raw) { state = sanitize(raw); return this.save(); },
    reset() { state = defaults(); return this.save(); }
  };
})();
