/* =====================================================
   REVAN STORE – admin.js
   Panel admin: promo, paket & harga, pengumuman, pengaturan,
   backup/publish data, ganti kata sandi.
   Bergantung pada db.js (window.RevanDB).
   ===================================================== */
(() => {
  'use strict';

  const DB = window.RevanDB;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const rupiah = (n) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);

  /* ---------- Helper DOM (aman dari XSS: selalu textContent) ---------- */
  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    kids.flat().forEach((c) => { if (c != null) el.append(c); });
    return el;
  }

  /* ---------- Toast ---------- */
  const toastBox = $('#toast-container');
  function toast(msg, type = 'info', ms = 3500) {
    const el = h('div', { class: `toast toast--${type}`, role: type === 'error' ? 'alert' : 'status', text: msg });
    toastBox.append(el);
    const close = () => { el.classList.add('is-leaving'); el.addEventListener('animationend', () => el.remove(), { once: true }); };
    setTimeout(close, ms);
    el.addEventListener('click', close);
  }

  /* =====================================================
     1. AUTENTIKASI (PBKDF2 di browser)
     Catatan: ini perlindungan sisi-klien, bukan pengganti login server.
     ===================================================== */
  const AUTH_KEY = 'revan:admin:auth';
  const LOCK_KEY = 'revan:admin:lock';
  const SESSION_KEY = 'revan:admin:session';
  const IDLE_MS = 20 * 60 * 1000;
  const enc = new TextEncoder();
  const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const randomHex = (n) => toHex(crypto.getRandomValues(new Uint8Array(n)));

  async function hashPw(pw, saltHex) {
    const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
    const salt = Uint8Array.from(saltHex.match(/../g).map((x) => parseInt(x, 16)));
    return toHex(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, key, 256));
  }
  const getAuth = () => { try { return JSON.parse(localStorage.getItem(AUTH_KEY)); } catch { return null; } };
  const setAuth = (a) => localStorage.setItem(AUTH_KEY, JSON.stringify(a));
  const getLock = () => { try { return JSON.parse(localStorage.getItem(LOCK_KEY)) || { fails: 0, until: 0 }; } catch { return { fails: 0, until: 0 }; } };
  const setLock = (l) => localStorage.setItem(LOCK_KEY, JSON.stringify(l));

  const authView = $('#auth-view');
  const appView = $('#app-view');
  const authForm = $('#auth-form');
  let setupMode = false;

  function prepareAuthUI() {
    setupMode = !getAuth();
    $('#auth-title').textContent = setupMode ? 'Buat kata sandi admin' : 'Masuk Admin';
    $('#auth-desc').textContent = setupMode ? 'Pertama kali membuka panel. Buat kata sandi (minimal 8 karakter).' : 'Masukkan kata sandi admin.';
    $('#auth-submit').textContent = setupMode ? 'Buat & masuk' : 'Masuk';
    $('#auth-confirm-field').hidden = !setupMode;
    $('#auth-password').autocomplete = setupMode ? 'new-password' : 'current-password';
  }

  authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!window.crypto || !crypto.subtle) return toast('Browser ini tidak mendukung enkripsi. Buka lewat HTTPS atau localhost.', 'error', 6000);
    const pw = $('#auth-password').value;

    if (setupMode) {
      if (pw.length < 8) return toast('Kata sandi minimal 8 karakter.', 'error');
      if (pw !== $('#auth-confirm').value) return toast('Konfirmasi kata sandi tidak cocok.', 'error');
      const salt = randomHex(16);
      setAuth({ salt, hash: await hashPw(pw, salt) });
      toast('Kata sandi dibuat.', 'success');
      return enterApp();
    }

    const lock = getLock();
    if (Date.now() < lock.until) return toast(`Terlalu banyak percobaan. Coba lagi ${Math.ceil((lock.until - Date.now()) / 1000)} detik lagi.`, 'error');

    const auth = getAuth();
    if ((await hashPw(pw, auth.salt)) === auth.hash) { setLock({ fails: 0, until: 0 }); return enterApp(); }

    const fails = lock.fails + 1;
    setLock({ fails, until: fails >= 5 ? Date.now() + 60000 * (fails - 4) : 0 });
    toast('Kata sandi salah.', 'error');
  });

  /* Sesi & auto-logout saat tidak aktif */
  let idleTimer = null;
  function resetIdle() { clearTimeout(idleTimer); idleTimer = setTimeout(() => logout('Sesi berakhir karena tidak aktif.'), IDLE_MS); }
  function logout(msg) {
    sessionStorage.removeItem(SESSION_KEY);
    clearTimeout(idleTimer);
    appView.hidden = true; authView.hidden = false;
    authForm.reset(); prepareAuthUI();
    if (msg) toast(msg, 'warning');
  }
  $('#logout-btn').addEventListener('click', () => logout('Kamu sudah keluar.'));
  ['click', 'keydown', 'touchstart'].forEach((ev) => document.addEventListener(ev, () => { if (!appView.hidden) resetIdle(); }, { passive: true }));

  function enterApp() {
    sessionStorage.setItem(SESSION_KEY, '1');
    authView.hidden = true; appView.hidden = false;
    resetIdle();
    renderAll();
  }

  /* =====================================================
     2. TAB
     ===================================================== */
  const tabBtns = $$('.tabs__btn');
  function showTab(name) {
    tabBtns.forEach((b) => {
      const on = b.dataset.tab === name;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on);
      b.tabIndex = on ? 0 : -1;
    });
    $$('.panel').forEach((p) => { p.hidden = p.id !== `panel-${name}`; });
  }
  tabBtns.forEach((b, i) => {
    b.addEventListener('click', () => showTab(b.dataset.tab));
    b.addEventListener('keydown', (e) => { // navigasi panah kiri/kanan
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tabBtns[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabBtns.length) % tabBtns.length];
      next.focus(); showTab(next.dataset.tab);
    });
  });

  /* ---------- Simpan + umpan balik ---------- */
  function commit(msg) {
    if (!DB.save()) return toast('Gagal menyimpan (penyimpanan browser penuh/dinonaktifkan).', 'error');
    updateMeta();
    toast(msg, 'success');
  }
  function updateMeta() {
    const t = DB.get().updatedAt;
    $('#data-updated').textContent = t ? `Terakhir diubah: ${new Date(t).toLocaleString('id-ID')}` : 'Belum ada perubahan.';
  }

  /* =====================================================
     3. PROMO
     ===================================================== */
  const pf = {
    form: $('#promo-form'), code: $('#promo-code'), type: $('#promo-type'), value: $('#promo-value'),
    min: $('#promo-min'), max: $('#promo-max'), start: $('#promo-start'), end: $('#promo-end'),
    note: $('#promo-note'), once: $('#promo-once'), active: $('#promo-active'),
    games: $('#promo-games'), submit: $('#promo-submit'), cancel: $('#promo-cancel'), title: $('#promo-form-title')
  };
  let editingCode = null;

  function syncTypeUI() {
    const pct = pf.type.value === 'percent';
    $('#promo-value-label').textContent = pct ? 'Besar diskon (%)' : 'Besar potongan (Rp)';
    pf.value.max = pct ? 100 : '';
    $('#promo-max-field').hidden = !pct;
  }
  pf.type.addEventListener('change', syncTypeUI);
  pf.code.addEventListener('input', () => { pf.code.value = DB.normalizeCode(pf.code.value); });

  $('#promo-generate').addEventListener('click', () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // tanpa karakter membingungkan (O/0, I/1)
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    pf.code.value = [...bytes].map((b) => chars[b % chars.length]).join('');
  });

  function renderGameChips(selected = []) {
    pf.games.replaceChildren(...Object.keys(DB.get().packages).map((g, i) =>
      h('label', { class: 'chip' },
        h('input', { type: 'checkbox', value: g, id: `chip-${i}`, checked: selected.includes(g) }),
        h('span', { text: g }))));
  }

  function resetPromoForm() {
    editingCode = null;
    pf.form.reset();
    pf.active.checked = true;
    pf.code.disabled = false;
    pf.title.textContent = 'Buat kode promo';
    pf.submit.textContent = 'Simpan promo';
    pf.cancel.hidden = true;
    renderGameChips();
    syncTypeUI();
  }
  pf.cancel.addEventListener('click', resetPromoForm);

  function promoStatus(p) {
    const today = DB.todayStr();
    if (!p.active) return ['Nonaktif', 'off'];
    if (p.expiresAt && today > p.expiresAt) return ['Kedaluwarsa', 'bad'];
    if (p.startsAt && today < p.startsAt) return ['Belum mulai', 'warn'];
    return ['Aktif', 'ok'];
  }
  const dateID = (s) => new Date(`${s}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });

  function describePromo(p) {
    const parts = [p.type === 'percent' ? `${p.value}%${p.maxDiscount ? ` (maks ${rupiah(p.maxDiscount)})` : ''}` : `Potongan ${rupiah(p.value)}`];
    if (p.minPurchase) parts.push(`min ${rupiah(p.minPurchase)}`);
    if (p.startsAt || p.expiresAt) parts.push(`${p.startsAt ? dateID(p.startsAt) : 'sekarang'} – ${p.expiresAt ? dateID(p.expiresAt) : 'tanpa batas'}`);
    parts.push(p.games.length ? p.games.join(', ') : 'semua game');
    if (p.oncePerDevice) parts.push('1x per perangkat');
    return parts.join(' • ');
  }

  function renderPromos() {
    const list = DB.get().promos;
    $('#promo-count').textContent = list.length;
    if (!list.length) return $('#promo-list').replaceChildren(h('li', { class: 'empty', text: 'Belum ada promo. Buat promo pertamamu di atas.' }));

    $('#promo-list').replaceChildren(...list.map((p) => {
      const [label, tone] = promoStatus(p);
      return h('li', { class: 'item' },
        h('div', { class: 'item__main' },
          h('div', { class: 'item__head' },
            h('strong', { class: 'item__code', text: p.code }),
            h('span', { class: `status status--${tone}`, text: label })),
          h('p', { class: 'item__desc', text: describePromo(p) }),
          p.note ? h('p', { class: 'item__note', text: p.note }) : null),
        h('div', { class: 'item__actions' },
          h('button', { class: 'mini', type: 'button', text: 'Ubah', onclick: () => editPromo(p.code) }),
          h('button', { class: 'mini', type: 'button', text: p.active ? 'Nonaktifkan' : 'Aktifkan', onclick: () => { p.active = !p.active; commit(`${p.code} ${p.active ? 'diaktifkan' : 'dinonaktifkan'}.`); renderPromos(); } }),
          h('button', { class: 'mini', type: 'button', text: 'Salin', onclick: () => copyText(p.code) }),
          h('button', { class: 'mini mini--danger', type: 'button', text: 'Hapus', onclick: () => deletePromo(p.code) })));
    }));
  }

  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); toast(`Kode ${t} disalin.`, 'success', 2000); }
    catch { toast('Gagal menyalin. Salin manual.', 'warning'); }
  }

  function editPromo(code) {
    const p = DB.get().promos.find((x) => x.code === code);
    if (!p) return;
    editingCode = code;
    pf.code.value = p.code; pf.code.disabled = true;
    pf.type.value = p.type; syncTypeUI();
    pf.value.value = p.value; pf.min.value = p.minPurchase; pf.max.value = p.maxDiscount;
    pf.start.value = p.startsAt; pf.end.value = p.expiresAt; pf.note.value = p.note;
    pf.once.checked = p.oncePerDevice; pf.active.checked = p.active;
    renderGameChips(p.games);
    pf.title.textContent = `Ubah promo ${p.code}`;
    pf.submit.textContent = 'Perbarui promo';
    pf.cancel.hidden = false;
    pf.form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function deletePromo(code) {
    if (!confirm(`Hapus promo ${code}? Tindakan ini tidak bisa dibatalkan.`)) return;
    const db = DB.get();
    db.promos = db.promos.filter((p) => p.code !== code);
    if (editingCode === code) resetPromoForm();
    commit(`Promo ${code} dihapus.`);
    renderPromos();
  }

  pf.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const db = DB.get();
    const code = DB.normalizeCode(pf.code.value);
    const type = pf.type.value;
    const value = Number(pf.value.value);
    const promo = {
      code, type, value,
      minPurchase: Math.max(0, Number(pf.min.value) || 0),
      maxDiscount: type === 'percent' ? Math.max(0, Number(pf.max.value) || 0) : 0,
      startsAt: pf.start.value, expiresAt: pf.end.value,
      games: $$('input:checked', pf.games).map((i) => i.value),
      oncePerDevice: pf.once.checked, active: pf.active.checked,
      note: pf.note.value.trim().slice(0, 100)
    };

    const err =
      code.length < 3 ? 'Kode minimal 3 karakter (huruf/angka).' :
      !editingCode && db.promos.some((p) => p.code === code) ? 'Kode sudah ada. Pakai kode lain.' :
      !(value > 0) ? 'Besar diskon harus lebih dari 0.' :
      type === 'percent' && value > 100 ? 'Diskon persen maksimal 100.' :
      promo.startsAt && promo.expiresAt && promo.expiresAt < promo.startsAt ? 'Tanggal berakhir tidak boleh sebelum tanggal mulai.' : '';
    if (err) return toast(err, 'error');

    if (editingCode) db.promos = db.promos.map((p) => (p.code === editingCode ? promo : p));
    else db.promos.unshift(promo);
    commit(editingCode ? `Promo ${code} diperbarui.` : `Promo ${code} dibuat.`);
    resetPromoForm();
    renderPromos();
  });

  /* =====================================================
     4. PAKET & HARGA
     ===================================================== */
  const pkgSel = $('#pkg-game');
  const pkgRows = $('#pkg-rows');

  function renderPackageRows(game) {
    const items = DB.get().packages[game] || [];
    pkgRows.replaceChildren(...items.map(([label, price], i) => rowEl(label, price, i)));
  }
  function rowEl(label, price) {
    const li = h('li', { class: 'row' },
      h('input', { class: 'form__control', type: 'text', maxlength: '40', value: label, placeholder: 'Nama paket', 'aria-label': 'Nama paket' }),
      h('input', { class: 'form__control', type: 'number', inputmode: 'numeric', min: '1', step: '500', value: price, placeholder: 'Harga (Rp)', 'aria-label': 'Harga dalam rupiah' }),
      h('button', { class: 'mini mini--danger', type: 'button', text: 'Hapus', onclick: () => li.remove() }));
    return li;
  }
  pkgSel.addEventListener('change', () => renderPackageRows(pkgSel.value));
  $('#pkg-add').addEventListener('click', () => { const r = rowEl('', ''); pkgRows.append(r); $('input', r).focus(); });

  $('#pkg-save').addEventListener('click', () => {
    const items = $$('.row', pkgRows).map((r) => {
      const [l, p] = $$('input', r);
      return [l.value.trim(), Math.round(Number(p.value))];
    });
    if (!items.length) return toast('Minimal satu paket per game.', 'error');
    if (items.some(([l, p]) => !l || !(p > 0))) return toast('Nama paket dan harga wajib diisi (harga > 0).', 'error');
    DB.get().packages[pkgSel.value] = items;
    commit(`Harga ${pkgSel.value} disimpan.`);
  });

  $('#pkg-default').addEventListener('click', () => {
    if (!confirm(`Kembalikan paket ${pkgSel.value} ke bawaan?`)) return;
    DB.get().packages[pkgSel.value] = DB.defaults().packages[pkgSel.value];
    renderPackageRows(pkgSel.value);
    commit('Paket dikembalikan ke bawaan.');
  });

  function renderPackages() {
    const games = Object.keys(DB.get().packages);
    const keep = games.includes(pkgSel.value) ? pkgSel.value : games[0];
    pkgSel.replaceChildren(...games.map((g) => h('option', { value: g, text: g })));
    pkgSel.value = keep;
    renderPackageRows(keep);
  }

  /* =====================================================
     5. PENGUMUMAN
     ===================================================== */
  const ann = { enabled: $('#ann-enabled'), type: $('#ann-type'), text: $('#ann-text'), box: $('#ann-preview'), prev: $('#ann-preview-text') };
  function previewAnn() {
    ann.box.className = `announcement announcement--${ann.type.value}`;
    ann.prev.textContent = ann.text.value.trim() || 'Pratinjau banner';
  }
  [ann.type, ann.text].forEach((el) => el.addEventListener('input', previewAnn));

  $('#announce-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (ann.enabled.checked && !ann.text.value.trim()) return toast('Isi teks pengumuman dulu.', 'error');
    DB.get().announcement = { enabled: ann.enabled.checked, type: ann.type.value, text: ann.text.value.trim().slice(0, 200) };
    commit('Pengumuman disimpan.');
  });
  function loadAnnounce() {
    const a = DB.get().announcement;
    ann.enabled.checked = a.enabled; ann.type.value = a.type; ann.text.value = a.text;
    previewAnn();
  }

  /* =====================================================
     6. PENGATURAN TOKO
     ===================================================== */
  const st = {
    store: $('#set-store'), wa: $('#set-wa'), city: $('#set-city'), expiry: $('#set-expiry'),
    minTopup: $('#set-mintopup'), minQris: $('#set-minqris'), qris: $('#set-qris'),
    endpoint: $('#set-endpoint'), demo: $('#set-demo')
  };
  function loadSettings() {
    const s = DB.get().settings;
    st.store.value = s.storeName; st.wa.value = s.whatsapp; st.city.value = s.defaultCity;
    st.expiry.value = s.qrisExpiryMinutes; st.minTopup.value = s.minTopup; st.minQris.value = s.minQris;
    st.qris.value = s.staticQris; st.endpoint.value = s.statusEndpoint; st.demo.checked = s.demoMode;
  }

  // Cek struktur dasar QRIS: harus diawali 000201 dan CRC 4 digit di akhir
  const looksLikeQris = (s) => /^000201/.test(s) && /6304[0-9A-F]{4}$/i.test(s);

  $('#settings-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const wa = st.wa.value.replace(/\D/g, '');
    const qris = st.qris.value.replace(/\s+/g, '');
    const endpoint = st.endpoint.value.trim();

    const err =
      !st.store.value.trim() ? 'Nama toko wajib diisi.' :
      !/^62\d{8,13}$/.test(wa) ? 'Nomor WhatsApp harus berformat 62xxxxxxxxxx.' :
      qris && !looksLikeQris(qris) ? 'String QRIS tidak valid. Harus diawali 000201 dan berakhir 6304 + 4 karakter CRC.' :
      endpoint && !/^https:\/\//i.test(endpoint) ? 'URL status pembayaran harus diawali https://' : '';
    if (err) return toast(err, 'error', 5000);

    Object.assign(DB.get().settings, {
      storeName: st.store.value.trim(), whatsapp: wa, defaultCity: st.city.value.trim() || 'Jakarta',
      qrisExpiryMinutes: Math.min(120, Math.max(1, Number(st.expiry.value) || 15)),
      minTopup: Math.max(1000, Number(st.minTopup.value) || 10000),
      minQris: Math.max(1000, Number(st.minQris.value) || 1000),
      staticQris: qris, statusEndpoint: endpoint, demoMode: st.demo.checked
    });
    commit('Pengaturan disimpan.');
    if (st.demo.checked) toast('Mode demo masih aktif. Matikan sebelum dipakai pelanggan.', 'warning', 6000);
  });

  /* =====================================================
     7. DATA: EXPORT / IMPORT / RESET
     ===================================================== */
  $('#data-export').addEventListener('click', () => {
    const db = DB.get();
    if (!db.updatedAt) DB.save(); // pastikan ada cap waktu agar data.json menang dari data lama
    const blob = new Blob([JSON.stringify(DB.get(), null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: 'data.json' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    updateMeta();
    toast('data.json diunduh. Unggah ke hosting untuk mempublikasikan.', 'success', 5000);
  });

  $('#data-import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) return toast('File terlalu besar (maks 1 MB).', 'error');
    try {
      const json = JSON.parse(await file.text());
      if (!json || typeof json !== 'object' || !('promos' in json || 'packages' in json)) throw new Error();
      if (!confirm('Impor akan menimpa semua data saat ini. Lanjutkan?')) return;
      DB.replace(json);
      renderAll();
      toast('Data berhasil diimpor.', 'success');
    } catch { toast('File tidak valid. Pakai data.json hasil unduhan panel ini.', 'error'); }
  });

  $('#data-reset').addEventListener('click', () => {
    if (!confirm('Reset semua data (promo, harga, pengumuman, pengaturan) ke bawaan?')) return;
    DB.reset(); renderAll(); toast('Data dikembalikan ke bawaan.', 'success');
  });

  /* =====================================================
     8. GANTI KATA SANDI
     ===================================================== */
  $('#pw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const oldPw = $('#pw-old').value, n1 = $('#pw-new').value, n2 = $('#pw-new2').value;
    const auth = getAuth();
    if ((await hashPw(oldPw, auth.salt)) !== auth.hash) return toast('Kata sandi lama salah.', 'error');
    if (n1.length < 8) return toast('Kata sandi baru minimal 8 karakter.', 'error');
    if (n1 !== n2) return toast('Konfirmasi kata sandi baru tidak cocok.', 'error');
    const salt = randomHex(16);
    setAuth({ salt, hash: await hashPw(n1, salt) });
    e.target.reset();
    toast('Kata sandi diganti.', 'success');
  });

  /* =====================================================
     9. INISIALISASI
     ===================================================== */
  function renderAll() {
    renderGameChips(); syncTypeUI(); renderPromos();
    renderPackages(); loadAnnounce(); loadSettings(); updateMeta();
    showTab('promo');
  }

  DB.ready.then(() => {
    prepareAuthUI();
    if (sessionStorage.getItem(SESSION_KEY) === '1' && getAuth()) enterApp();
  });
})();
