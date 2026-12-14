// ==UserScript==
// @name         JEKETI RHYTHM — ALL IN ONE (autoplay + panel tools, PC & HP)
// @namespace    https://jeketi-rhythm.web.id/
// @version      4.2.0
// @updateURL    https://raw.githubusercontent.com/RennZSync/jeketi-rhythm-tools/main/scripts/jeketi-autoplay.user.js
// @downloadURL  https://raw.githubusercontent.com/RennZSync/jeketi-rhythm-tools/main/scripts/jeketi-autoplay.user.js
// @description  Satu file untuk PC & HP: autoplay (keyboard di PC, sentuhan di HP) + panel tombol (point, kartu, SS semua lagu, treasure, dll). F8 = on/off.
// @author       RennZSync
// @match        https://jeketi-rhythm.web.id/*
// @match        http://jeketi-rhythm.web.id/*
// @match        https://*.jeketi-rhythm.web.id/*
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

/*
  ═══════════════════════════════════════════════════════════════════════════
  JEKETI RHYTHM AUTOPLAY
  ═══════════════════════════════════════════════════════════════════════════
  Game menyimpan not lagu dalam array berisi objek:
      { time: <ms>, lane: 0..3, dur: <ms, 0 = tap>, ... }
  Bot ini membaca daftar not itu, lalu mem-press key lane (default D F J K)
  tepat sebelum note.time dan melepasnya saat not selesai (hold).

  Sumber chart (otomatis, berurutan):
    1. array not internal game                -> paling presisi
    2. window.CHART_DATA                      -> chart yang di-load <script>
    3. charts/<id>.js hasil turunan dari URL audio lagu (music/<id>.ogg)
                                              -> cadangan paling tahan versi

  Bot TIDAK menyentuh score/life/statistik secara langsung: semua lewat event
  keyboard asli, jadi game menilai sendiri dengan hit-window-nya
  (PERFECT ≤ 40 ms, GREAT ≤ 80, GOOD ≤ 130, BAD ≤ 200).

  KONTROL
    F8      : ON / OFF bot
    `       : pause bot (lagu tetap jalan)
    HUD     : bisa di-drag; slider untuk geser offset (±80 ms)
    Console : __JK_AUTO.diag()

  FAIR PLAY
    Game ini punya leaderboard online + mode multiplayer. Pakai bot ini untuk
    belajar chart, uji timing, atau debug — bukan untuk menembak skor tinggi di
    leaderboard publik, karena itu merugikan pemain lain.
  ═══════════════════════════════════════════════════════════════════════════
*/

(function () {
  'use strict';
  if (window.__JEKETI_ALLINONE__) return;
  window.__JEKETI_ALLINONE__ = true;

  // ═══════════════════════════════════════════════════════════════════════
  // CONFIG
  // ═══════════════════════════════════════════════════════════════════════
  const DEFAULTS = {
    enabled: true,
    leadNoteMs: 9,       // press X ms sebelum note.time (kompensasi latensi event)
    tapHoldMs: 16,       // durasi tombol ditekan untuk tap
    holdTailMs: 25,      // release X ms setelah hold selesai
    humanizeMs: 2.5,     // jitter acak ±ms (0 = paling akurat)
    lateLimitMs: 185,    // kalau lebih telat dari ini, not dilewati (game: BAD ≤ 200 ms)
    keys: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'],
    useGameKeys: true,   // ikut keybind asli game (localStorage 'jeketi.options')
    respectGameOffset: true, // ikut setting OFFSET di menu Options game
    clickFallback: false, // kirim sentuhan juga (opt-in)
    inputMode: 'auto',   // 'auto' | 'kbd' | 'touch'  — auto: HP pakai sentuhan, PC pakai keyboard
    leadTouchMs: 14,     // kompensasi latensi untuk mode sentuhan (ms)
    showHud: true,
    debug: false,
  };
  const LS_KEY = 'jeketi.autoplay.cfg.v3';
  const CFG = Object.assign({}, DEFAULTS);
  try {
    const s = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    for (const k in s) if (k in DEFAULTS) CFG[k] = s[k];
  } catch (e) {}
  const saveCfg = () => { try { localStorage.setItem(LS_KEY, JSON.stringify(CFG)); } catch (e) {} };

  let calOffset = 0;             // koreksi manual dari HUD (ms)
  let enabled = !!CFG.enabled;
  let botPaused = false;

  const stats = { presses: 0, taps: 0, holds: 0, skipped: 0, mode: 'idle', src: '-' };

  // ═══════════════════════════════════════════════════════════════════════
  // KEY HELPERS
  // ═══════════════════════════════════════════════════════════════════════
  const KEY_NAMES = {
    Space: ' ', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
    Backslash: '\\', BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=',
    Backquote: '`', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Control',
    ControlRight: 'Control', AltLeft: 'Alt', AltRight: 'Alt',
    ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight',
  };
  const KEY_CODES = {
    Space: 32, Semicolon: 186, Quote: 222, Comma: 188, Period: 190, Slash: 191,
    Backquote: 192, BracketLeft: 219, BracketRight: 221, Minus: 189, Equal: 187,
    ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Escape: 27,
  };
  const keyNameOf = (code) => /^Key[A-Z]$/.test(code) ? code.slice(3).toLowerCase()
    : /^Digit\d$/.test(code) ? code.slice(5)
    : /^Numpad\d$/.test(code) ? 'numpad' + code.slice(6)
    : (KEY_NAMES[code] || code);
  const keyCodeOf = (code) => /^Key[A-Z]$/.test(code) ? code.charCodeAt(3)
    : /^Digit\d$/.test(code) ? 48 + Number(code.slice(5))
    : /^Numpad\d$/.test(code) ? 96 + Number(code.slice(6))
    : (KEY_CODES[code] || 0);

  function makeKeyEvent(type, code) {
    const ev = new KeyboardEvent(type, {
      code, key: keyNameOf(code), bubbles: true, cancelable: true, composed: true, view: window,
    });
    try { Object.defineProperty(ev, 'keyCode', { get: () => keyCodeOf(code) }); } catch (e) {}
    try { Object.defineProperty(ev, 'which', { get: () => keyCodeOf(code) }); } catch (e) {}
    try { Object.defineProperty(ev, '__jk', { get: () => true }); } catch (e) {}
    return ev;
  }

  /** Keybind yang dipakai game (bisa di-rebind dari menu Options). */
  function gameKeys() {
    if (CFG.useGameKeys) {
      try {
        const o = JSON.parse(localStorage.getItem('jeketi.options') || '{}');
        if (Array.isArray(o.keys) && o.keys.length === 4 &&
            o.keys.every((k) => typeof k === 'string' && k) && new Set(o.keys).size === 4) {
          return o.keys.slice();
        }
      } catch (e) {}
    }
    return CFG.keys.slice();
  }

  /** OFFSET dari menu Options game (ms). Game menggeser jam lagunya sebesar ini. */
  function gameOffset() {
    if (!CFG.respectGameOffset) return 0;
    try {
      const o = JSON.parse(localStorage.getItem('jeketi.options') || '{}');
      const v = Number(o.offset);
      return Number.isFinite(v) ? v : 0;
    } catch (e) { return 0; }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // INPUT EMITTER
  // ═══════════════════════════════════════════════════════════════════════
  const held = [false, false, false, false];
  const ptrHeld = [false, false, false, false];
  const upAt = [0, 0, 0, 0];        // clock lagu saat tombol harus dilepas
  const holdEnd = [-1, -1, -1, -1];

  function emitKey(code, down) {
    const type = down ? 'keydown' : 'keyup';
    const active = document.activeElement;
    const target = active && active !== document.body && active !== document.documentElement ? active : document;
    const ev = makeKeyEvent(type, code);
    target.dispatchEvent(ev);            // bubbles -> sampai window juga
    if (!ev.defaultPrevented && target !== document) document.dispatchEvent(makeKeyEvent(type, code));
  }

  // ── Geometri lane ala game (dipakai mode sentuhan) ──────────────────
  // Game: laneX = cx + (lane-1.5)*lw, lw = min(W*0.58, H*1.15, 820)/4, hitY = 0.78*H
  const GEO = { lw: 0, cx: 0, hitY: 0, left: 0, top: 0 };
  function playfieldEl() {
    return document.getElementById('playfield') || document.querySelector('canvas');
  }
  function measureField() {
    const pf = playfieldEl();
    if (!pf) return false;
    const r = pf.getBoundingClientRect();
    const W = pf.clientWidth || Math.round(r.width);      // clientWidth bisa 0
    const H = pf.clientHeight || Math.round(r.height);
    if (!W || !H) return false;
    GEO.lw = Math.min(W * 0.58, H * 1.15, 820) / 4;
    GEO.cx = W / 2;
    GEO.hitY = Math.round(H * 0.78);
    GEO.left = r.left;
    GEO.top = r.top;
    return GEO.lw > 0;
  }

  function lanePoint(lane) {
    const pf = playfieldEl();
    if (!pf) return null;
    if (isTouchMode()) {
      if (!measureField()) return null;
      return { x: GEO.left + GEO.cx + (lane - 1.5) * GEO.lw, y: GEO.top + GEO.hitY, el: pf };
    }
    const r = pf.getBoundingClientRect ? pf.getBoundingClientRect() : null;
    if (!r || !r.width || !r.height) return null;
    return { x: r.left + r.width * (0.5 + (lane - 1.5) * 0.2), y: r.top + r.height * 0.8, el: pf };
  }

  /** Mode sentuhan? (HP / layar sentuh) — bisa dipaksa lewat CFG.inputMode */
  function isTouchMode() {
    if (CFG.inputMode === 'touch') return true;
    if (CFG.inputMode === 'kbd') return false;
    // auto: utamakan sentuhan kalau perangkatnya memang sentuh
    const coarse = window.matchMedia && matchMedia('(pointer: coarse)').matches;
    return !!(coarse || (navigator.maxTouchPoints || 0) > 0) && typeof window.TouchEvent === 'function';
  }
  function usingTouch() { return isTouchMode(); }

  // ── Multi-touch: tiap lane punya identifier tetap (9001..9004) ──────
  const touchIds = [9001, 9002, 9003, 9004];
  const touchPos = [{}, {}, {}, {}];
  let touchSupported = true;

  function makeTouch(el, id, x, y) {
    return new Touch({
      identifier: id, target: el,
      clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y,
      radiusX: 6, radiusY: 6, force: 1,
    });
  }

  function emitTouch(lane, isDown) {
    if (!touchSupported) return false;
    const p = lanePoint(lane);
    if (!p) return false;
    const el = p.el, id = touchIds[lane];
    touchPos[lane] = { x: p.x, y: p.y };
    if (isDown) touchPos[lane] = { x: p.x, y: p.y };

    // semua jari yang sedang menekan
    const all = [];
    for (let l = 0; l < 4; l++) {
      if (held[l] || (l === lane && isDown)) {
        const q = (l === lane && isDown) ? { x: p.x, y: p.y } : touchPos[l];
        if (q && q.x !== undefined) all.push(makeTouch(el, touchIds[l], q.x, q.y));
      }
    }
    const changed = [makeTouch(el, id, p.x, p.y)];

    let ev;
    try {
      ev = new TouchEvent(isDown ? 'touchstart' : 'touchend', {
        bubbles: true, cancelable: true, composed: true,
        touches: all,
        targetTouches: isDown ? all : [],
        changedTouches: changed,
      });
    } catch (e) {
      touchSupported = false;
      return false;
    }
    el.dispatchEvent(ev);
    return true;
  }

  function emitPointer(lane, down) {
    if (!CFG.clickFallback || ptrHeld[lane] === down) return;
    const p = lanePoint(lane);
    if (!p) return;
    ptrHeld[lane] = down;
    if (emitTouch(lane, down)) return;
    // fallback kalau TouchEvent tidak tersedia
    const id = 500 + lane;
    const PE = window.PointerEvent;
    if (PE) {
      p.el.dispatchEvent(new PE(down ? 'pointerdown' : 'pointerup', {
        bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y,
        pointerId: id, pointerType: 'touch', isPrimary: true,
      }));
    }
    p.el.dispatchEvent(new MouseEvent(down ? 'mousedown' : 'mouseup', {
      bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y,
    }));
  }

  function press(lane) {
    if (held[lane]) return false;
    held[lane] = true;
    if (usingTouch()) {
      emitTouch(lane, true);
      emitTouchRecheck(lane);
    } else {
      emitKey(gameKeys()[lane] || CFG.keys[lane], true);
    }
    emitPointer(lane, true);      // opt-in (CFG.clickFallback)
    stats.presses++;
    return true;
  }
  // kalau TouchEvent gagal total di perangkat ini, jatuh ke keyboard
  function emitTouchRecheck(lane) {
    if (!touchSupported) {
      release(lane);
      held[lane] = true;
      emitKey(gameKeys()[lane] || CFG.keys[lane], true);
    }
  }
  function release(lane) {
    if (usingTouch() && touchSupported) emitTouch(lane, false);
    else if (held[lane]) emitKey(gameKeys()[lane] || CFG.keys[lane], false);
    held[lane] = false;
    emitPointer(lane, false);
  }
  function releaseAll() {
    for (let l = 0; l < 4; l++) { release(l); upAt[l] = 0; holdEnd[l] = -1; }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // JAM LAGU (smooth, meniru getSongTime milik game)
  //   music.currentTime hanya update tiap blok audio (~10-20 ms), jadi kita
  //   anchor ke performance.now() supaya presisi sub-frame.
  // ═══════════════════════════════════════════════════════════════════════
  function audioEl() { return document.getElementById('music') || document.querySelector('audio'); }

  const clockState = { raw: -1, anchorAudio: 0, anchorPerf: 0, out: null };

  function songClock() {
    const a = audioEl();
    if (!a || a.paused || !isFinite(a.currentTime) || !a.currentTime) {
      if (a && !a.paused && isFinite(a.currentTime) && a.currentTime > 0) { /* jatuh ke bawah */ }
      else { clockState.out = null; clockState.raw = -1; return null; }
    }
    const raw = a.currentTime * 1000;
    const p = performance.now();
    if (raw !== clockState.raw) {
      clockState.raw = raw;
      clockState.anchorAudio = raw;
      clockState.anchorPerf = p;
    }
    const val = clockState.anchorAudio + (p - clockState.anchorPerf);
    clockState.out = val;
    return val;
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SUMBER CHART
  //   Catatan penting: game mendeklarasikan daftar not dengan `let`, jadi
  //   variabel itu TIDAK bisa dibaca dari luar (bukan properti window).
  //   Yang bisa dipakai:
  //     1. window.SONGS  -> daftar lagu + path chart-nya (songs.js pakai
  //        `window.SONGS = [...]`, jadi terbaca)
  //     2. file chart    -> charts/<id>.js, id diambil dari nama file audio
  //     3. window.CHART_DATA -> global yang di-set game saat memuat chart
  //   Ketiganya berisi data not yang sama persis dengan yang dipakai game.
  // ═══════════════════════════════════════════════════════════════════════
  function looksLikeNotes(arr) {
    if (!Array.isArray(arr) || arr.length < 3) return false;
    let ok = 0, n = 0;
    const lim = Math.min(arr.length, 60);
    for (let i = 0; i < lim; i++) {
      const o = arr[i];
      if (!o || typeof o !== 'object') continue;
      n++;
      if (typeof o.time === 'number' && Number.isInteger(o.lane) && o.lane >= 0 && o.lane <= 3) ok++;
    }
    return n >= 3 && ok / n >= 0.75;
  }

  function parseNotesText(txt) {
    const m = /\[\s*\{[\s\S]*\}\s*\]/.exec(txt || '');
    if (!m) return null;
    try {
      const data = JSON.parse(m[0]);
      return looksLikeNotes(data) ? data : null;
    } catch (e) { return null; }
  }

  const noQuery = (u) => String(u || '').split(/[?#]/)[0];
  function audioIdOf(url) {
    const m = /([^/]+)\.(?:ogg|m4a|mp3|wav)$/i.exec(noQuery(url));
    return m ? m[1] : '';
  }
  const absUrl = (u) => { try { return new URL(String(u), location.href).href; } catch (e) { return String(u || ''); } };

  // ── Deteksi lagu yang sedang dimainkan ─────────────────────────────────
  // Catatan: game memberi <audio> sebuah BLOB url (music/<id>.ogg di-fetch lalu
  // dijadikan blob), jadi currentSrc tidak memuat id lagu. Karena itu kita
  // mengumpulkan URL audio dari: fetch/XHR game, lalu resource timing.
  const net = { audio: [], blobToId: new Map() };
  function noteAudioRequest(rawUrl) {
    const u = absUrl(rawUrl);
    if (!/\/music\/[^/]+\.(ogg|m4a|mp3|wav)(?:[?#]|$)/i.test(u)) return;
    if (net.audio[net.audio.length - 1] === u) return;
    net.audio.push(u);
    if (net.audio.length > 12) net.audio.shift();
  }
  // Simpan hubungan blobUrl -> id lagu, supaya kalau bot dipasang setelah lagu
  // dimuat, kita masih tahu blob mana milik lagu mana.
  function noteBlob(url) {
    try { if (url && /^blob:/i.test(String(url))) net.lastBlob = String(url); } catch (e) {}
  }

  (function hookNetwork() {
    try {
      const of = window.fetch;
      if (typeof of === 'function') {
        window.fetch = function (input) {
          const u = typeof input === 'string' ? input : (input && input.url) || '';
          noteAudioRequest(u);
          const p = of.apply(this, arguments);
          // chart yang di-fetch langsung oleh game
          if (/chart/i.test(u)) {
            p.then((r) => r.clone().text()).then((txt) => {
              const data = parseNotesText(txt);
              if (data && !Array.isArray(src.chartData)) src.chartData = data;
            }).catch(() => {});
          }
          return p;
        };
      }
      const oo = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (m, url) {
        noteAudioRequest(url);
        return oo.apply(this, arguments);
      };
      // catat blob URL yang dibuat game dari file audio
      if (window.URL && URL.createObjectURL) {
        const oc = URL.createObjectURL;
        URL.createObjectURL = function (obj) {
          const out = oc.apply(this, arguments);
          try {
            const t = (obj && obj.type) || '';
            if (/^(audio|video)\//i.test(t) || (obj && obj.size > 200000)) noteBlob(out);
          } catch (e) {}
          return out;
        };
      }
    } catch (e) {}
  })();

  function resourceAudioUrls() {
    try {
      const list = performance.getEntriesByType ? performance.getEntriesByType('resource') : [];
      return list
        .filter((e) => /\/music\/[^/]+\.(ogg|m4a|mp3|wav)(?:[?#]|$)/i.test(e.name || ''))
        .sort((a, b) => (a.startTime || 0) - (b.startTime || 0))
        .map((e) => e.name);
    } catch (e) { return []; }
  }

  /** Cari entry lagu di window.SONGS yang cocok dengan sebuah URL audio. */
  function songEntryFor(audioUrl) {
    const id = audioIdOf(audioUrl);
    const list = Array.isArray(window.SONGS) ? window.SONGS : null;
    if (!id) return null;
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!s) continue;
        if (s.id === id || audioIdOf(s.audio) === id || (s.previewAudio && audioIdOf(s.previewAudio) === id)) return s;
      }
    }
    return { id: id, audio: 'music/' + id + '.ogg', chart: 'charts/' + id + '.js' };
  }

  /** Lagu yang sedang diputar -> { id, entry, url } atau null. */
  function detectSong() {
    const cands = [];
    const a = audioEl();
    if (a) {
      const cs = a.currentSrc || a.src || a.getAttribute('src') || '';
      if (cs && !/^blob:/i.test(cs)) cands.push(cs);   // audio fallback langsung ke file
    }
    // fetch game (paling baru dulu)
    for (let i = net.audio.length - 1; i >= 0; i--) cands.push(net.audio[i]);
    // resource timing (paling baru dulu)
    const res = resourceAudioUrls();
    for (let i = res.length - 1; i >= 0; i--) cands.push(res[i]);

    for (const url of cands) {
      const entry = songEntryFor(url);
      if (entry && entry.id) return { id: entry.id, entry: entry, url: absUrl(url) };
    }

    // Fallback terakhir: baca judul lagu dari layar (status bar / layar hasil /
    // tombol pause). Berguna kalau bot dipasang setelah lagu dimuat, mis. dari
    // service worker atau paste ke console setelah lagu jalan.
    const byTitle = detectSongByTitle();
    if (byTitle) return byTitle;
    return null;
  }

  function visibleText(el) {
    if (!el) return '';
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || !el.getBoundingClientRect().width) return '';
    return (el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  /**
   * Fallback terakhir: baca judul lagu dari teks di layar.
   * Game menulis status "▶ <judul> | <n> notes | miss limit <n>" saat lagu mulai,
   * dan judul juga muncul di layar pause / hasil. Dipakai kalau bot dipasang
   * setelah lagu dimuat (mis. paste ke console, atau audio dari service worker).
   */
  function detectSongByTitle() {
    const list = Array.isArray(window.SONGS) ? window.SONGS : null;
    if (!list || !list.length) return null;

    const marks = [];   // teks yang mungkin memuat judul lagu
    const push = (t) => { if (t) marks.push(t); };

    document.querySelectorAll('#pause-overlay, #results, #game-over, .pause-title, .res-song').forEach((el) => push(visibleText(el)));

    // status bar game: elemen tanpa id, teksnya "▶ Judul | 724 notes | miss limit 20"
    const walker = document.querySelectorAll('div, span, p');
    for (let i = 0; i < walker.length && i < 1500; i++) {
      const el = walker[i];
      if (el.children.length) continue;
      const t = el.textContent || '';
      if (t.indexOf('\u25b6') < 0 && t.indexOf(' notes ') < 0) continue;
      push(t.replace(/\s+/g, ' ').trim());
    }
    if (!marks.length) return null;

    // 1) cocokkan judul tepat setelah tanda ▶
    for (const m of marks) {
      const hit = /\u25b6\s*(.+?)\s*\|/.exec(m);
      if (!hit) continue;
      const want = hit[1].trim();
      const exact = list.find((s) => s && s.title === want);
      if (exact) return { id: exact.id, entry: exact, url: '', how: 'title' };
    }
    // 2) cocokkan judul terpanjang yang muncul di teks
    const blob = marks.join(' | ');
    let best = null, bestLen = 0;
    for (const s of list) {
      if (!s || typeof s.title !== 'string' || s.title.length < 3) continue;
      if (blob.indexOf(s.title) >= 0 && s.title.length > bestLen) { best = s; bestLen = s.title.length; }
    }
    return best ? { id: best.id, entry: best, url: '', how: 'title' } : null;
  }

  const src = {
    chartData: null,       // snapshot window.CHART_DATA terakhir
    kind: '-',
    cache: new Map(),      // id lagu -> notes
    inflight: new Map(),
  };

  // tangkap window.CHART_DATA (game set global ini setiap load file chart)
  (function hookChartData() {
    let val;
    try {
      Object.defineProperty(window, 'CHART_DATA', {
        configurable: true,
        get() { return val; },
        set(v) {
          val = v;
          if (looksLikeNotes(v)) src.chartData = v;
        },
      });
    } catch (e) {}
  })();

  /** Semua URL kandidat chart untuk satu lagu, dari yang paling mungkin. */
  function chartUrls(entry, id) {
    const out = [];
    if (entry && Array.isArray(entry.chart)) return out;      // chart inline (sudah array)
    if (entry && typeof entry.chart === 'string') {
      // game memuat chart relatif ke halaman (document.baseURI), bukan ke audio
      try { out.push(new URL(entry.chart, document.baseURI).href); } catch (e) {}
    }
    if (id) {
      try { out.push(new URL('charts/' + id + '.js', document.baseURI).href); } catch (e) {}
      out.push(location.origin + '/charts/' + id + '.js');
    }
    return [...new Set(out)];
  }

  /** Chart dianggap cocok kalau not terakhirnya masuk akal untuk durasi audio ini. */
  function chartFitsAudio(notes) {
    const a = audioEl();
    const d = a && isFinite(a.duration) && a.duration > 0 ? a.duration * 1000 : 0;
    if (!d || !notes || !notes.length) return true;          // tidak bisa diverifikasi
    let last = 0;
    for (let i = 0; i < notes.length; i++) {
      const t = notes[i] && notes[i].time;
      if (typeof t === 'number' && t > last) last = t;
    }
    return last <= d + 3000 && last >= d * 0.4;
  }

  async function resolveChart(song) {
    const id = song && song.id;
    const entry = song && song.entry;
    if (entry && Array.isArray(entry.chart) && looksLikeNotes(entry.chart)) return entry.chart;
    if (id && src.cache.has(id)) return src.cache.get(id);
    if (id && src.inflight.has(id)) return src.inflight.get(id);

    const job = (async () => {
      for (const url of chartUrls(entry, id)) {
        try {
          const r = await fetch(url, { cache: 'force-cache', credentials: 'same-origin' });
          if (!r || !r.ok) continue;
          const notes = parseNotesText(await r.text());
          if (notes) {
            if (id) src.cache.set(id, notes);
            src.kind = noQuery(new URL(url, location.href).pathname).replace(/^\//, '');
            if (CFG.debug) console.log('[autoplay] chart loaded:', url, notes.length, 'notes');
            return notes;
          }
        } catch (e) { /* coba kandidat berikutnya */ }
      }
      // Cadangan terakhir: chart yang dimuat game sendiri. Hanya dipakai kalau
      // cocok dengan durasi lagu, supaya chart lagu sebelumnya tidak terpakai.
      if (Array.isArray(src.chartData) && src.chartData.length && chartFitsAudio(src.chartData)) {
        src.kind = 'window.CHART_DATA';
        return src.chartData;
      }
      return null;
    })();

    if (id) src.inflight.set(id, job);
    const res = await job;
    if (id) src.inflight.delete(id);
    return res;
  }

  /**
   * Prefetch: begitu pemain memilih lagu (klik kartu / tombol play di kartu),
   * chart-nya langsung diambil. Jadi saat lagu benar-benar mulai, data not sudah
   * siap dan not-not pertama tidak terlewat.
   */
  function prefetchFromTarget(target) {
    if (!target || !target.closest) return;
    const card = target.closest('.song-card, [data-song-id], .card-play-btn, .song-tile');
    if (!card) return;
    let id = card.dataset && card.dataset.songId;
    if (!id) {
      const wrap = card.closest('[data-song-id]');
      id = wrap && wrap.dataset ? wrap.dataset.songId : '';
    }
    if (!id) return;
    const list = Array.isArray(window.SONGS) ? window.SONGS : null;
    const entry = (list && list.find((s) => s && s.id === id)) || null;
    if (src.cache.has(id) || src.inflight.has(id)) return;
    resolveChart({ id: id, entry: entry }).catch(() => {});
  }
  ['pointerdown', 'click', 'keydown'].forEach((t) => {
    window.addEventListener(t, (e) => {
      if (!e || e.__jk) return;
      prefetchFromTarget(e.target);
      // navigasi keyboard di carousel: prefetch kartu yang sedang dipilih
      if (t === 'keydown' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        setTimeout(() => {
          const sel = document.querySelector('#song-grid .song-card.sel, #song-grid .selected');
          if (sel) prefetchFromTarget(sel);
        }, 60);
      }
    }, true);
  });

  // Pemindaian global dipertahankan hanya sebagai bonus untuk build/fork lain
  // yang menaruh daftar not-nya di window. Di versi resmi, hasilnya kosong.
  function scanGlobals() {
    let keys = [];
    try { keys = Object.getOwnPropertyNames(window); } catch (e) { return null; }
    for (let i = 0; i < keys.length && i < 9000; i++) {
      const k = keys[i];
      if (k === 'queue' || k === 'SONGS' || k === 'CHART_DATA' || k === 'src' || k === 'stats') continue;
      let v;
      try { v = window[k]; } catch (e) { continue; }
      if (!v || typeof v !== 'object' || v === window || v === document) continue;
      if (looksLikeNotes(v)) { src.kind = 'window.' + k; return v; }
      if (!Array.isArray(v)) {
        let sub = [];
        try { sub = Object.keys(v); } catch (e) { continue; }
        for (let j = 0; j < sub.length && j < 120; j++) {
          let w;
          try { w = v[sub[j]]; } catch (e) { continue; }
          if (looksLikeNotes(w)) { src.kind = 'window.' + k + '.' + sub[j]; return w; }
        }
      }
    }
    return null;
  }

  // ═══════════════════════════════════════════════════════════════════════
  // RUN STATE
  // ═══════════════════════════════════════════════════════════════════════
  /** Panjang hold sebuah note (ms). 0 = tap. `dur` = queue game, `duration` = file chart. */
  function noteLength(n) {
    const a = Number(n.dur), b = Number(n.duration);
    let d = 0;
    if (Number.isFinite(a) && a > 0) d = a;
    if (Number.isFinite(b) && b > d) d = b;
    return d > 0 ? d : 0;
  }

  const run = {
    pressed: new WeakSet(),
    lastClock: -1,
    startCount: 0,
    lastSongId: '',
    cursor: 0,
  };

  function newRun() {
    run.pressed = new WeakSet();
    run.cursor = 0;
    run.startCount++;
    releaseAll();
    stats.presses = 0; stats.taps = 0; stats.holds = 0; stats.skipped = 0;
    if (CFG.debug) console.log('[autoplay] run baru #' + run.startCount);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // LOGIKA UTAMA
  // ═══════════════════════════════════════════════════════════════════════
  function handleNotes(notes, clock, songId) {
    stats.mode = 'auto-play';
    stats.src = src.kind;
    const off = gameOffset();
    const now = clock;

    // Deteksi lagu baru / restart / seek mundur -> mulai run baru
    if (run.lastClock >= 0 && now + 400 < run.lastClock) newRun();
    if (run.lastClock >= 0 && now < run.lastClock - 50) run.cursor = 0;
    run.lastClock = now;

    if (songId && songId !== run.lastSongId) {
      if (run.lastSongId) newRun();
      run.lastSongId = songId;
    }

    const horizon = now + 320;

    // mulai dari posisi terakhir (not yang sudah lewat tidak perlu dipindai lagi)
    if (run.cursor < 0 || run.cursor > notes.length) run.cursor = 0;
    while (run.cursor < notes.length) {
      const c = notes[run.cursor];
      if (!c || typeof c.time !== 'number') { run.cursor++; continue; }
      if (run.pressed.has(c) || c.time + off + 300 < now) { run.cursor++; continue; }
      break;
    }

    for (let i = run.cursor; i < notes.length; i++) {
      const n = notes[i];
      if (!n || typeof n.time !== 'number') continue;

      // press time (dalam clock audio) = note.time + game offset - koreksi - lead
      const pressAt = n.time + off - calOffset - CFG.leadNoteMs;
      if (pressAt > horizon) break;                  // daftar terurut waktu
      if (run.pressed.has(n)) continue;
      // Batas "sudah telat": pakai BAD window game (200 ms). Lebih baik kena BAD
      // (combo tetap jalan) daripada dilewati (MISS, combo putus).
      if (now - pressAt > CFG.lateLimitMs) {
        if (!n.holding) {
          run.pressed.add(n);
          stats.skipped++;
          if (CFG.debug) console.log('[autoplay] skip note t=' + Math.round(n.time) + ' lane=' + n.lane +
            ' telat ' + Math.round(now - pressAt) + 'ms');
        }
        continue;
      }

      const l = n.lane | 0;
      if (l < 0 || l > 3) continue;

      // Queue internal game memakai `dur`, file chart memakai `duration`.
      const dur = noteLength(n);
      const jit = CFG.humanizeMs ? (Math.random() * 2 - 1) * CFG.humanizeMs : 0;
      if (now < pressAt + jit) continue;             // belum waktunya

      if (held[l]) {
        // lane masih dipakai not sebelumnya? tunggu sebentar kalau masih dalam masa hold
        const busyUntil = holdEnd[l] > 0 ? holdEnd[l] : upAt[l];
        if (busyUntil && now < busyUntil - 10) continue;
        release(l);
      }
      if (press(l)) {
        run.pressed.add(n);
        if (dur > 0) {
          stats.holds++;
          holdEnd[l] = n.time + off + dur + CFG.holdTailMs;
          upAt[l] = 0;
        } else {
          stats.taps++;
          upAt[l] = n.time + off + CFG.tapHoldMs;
          holdEnd[l] = -1;
        }
      }
    }

    // release
    for (let l = 0; l < 4; l++) {
      if (!held[l]) continue;
      const end = holdEnd[l] > 0 ? holdEnd[l] : upAt[l];
      if (!end) { release(l); continue; }
      if (now >= end) {
        release(l);
        holdEnd[l] = -1;
        upAt[l] = 0;
      }
    }
  }

  // Chart untuk lagu yang sedang diputar (di-resolve sekali per lagu)
  const active = { id: null, notes: null, loading: false, scanned: false };

  function refreshActiveChart(song) {
    const id = song.id;
    if (active.id !== id) {
      active.id = id;
      active.notes = null;
      active.loading = false;
      active.scanned = false;
    }
    if (active.notes && active.notes.length) return active.notes;

    // bonus: build/fork yang menaruh daftar not di window
    if (!active.scanned) {
      active.scanned = true;
      const hit = scanGlobals();
      if (hit) { active.notes = hit; return hit; }
    }
    // ambil file chart lagu ini (deterministik per id lagu, jadi tidak mungkin
    // ketuker dengan chart lagu sebelumnya)
    if (!active.loading) {
      active.loading = true;
      resolveChart(song).then((notes) => {
        active.notes = notes;
        active.loading = false;
        if (!notes && CFG.debug) console.warn('[autoplay] chart tidak ketemu untuk', song.id);
      });
    }
    return active.notes;
  }

  function tick() {
    requestAnimationFrame(tick);

    if (!enabled || botPaused) {
      if (held.some(Boolean)) releaseAll();
      stats.mode = enabled ? 'paused' : 'off';
      updateHud();
      return;
    }

    const clock = songClock();
    if (clock == null) {
      if (held.some(Boolean)) releaseAll();
      run.lastClock = -1;
      stats.mode = 'nunggu lagu';
      updateHud();
      return;
    }

    const song = detectSong();
    if (!song) {
      stats.mode = 'deteksi lagu…';
      updateHud();
      return;
    }

    const notes = refreshActiveChart(song);
    if (notes && notes.length) {
      handleNotes(notes, clock, song.id);
    } else {
      stats.mode = active.loading ? 'memuat chart…' : 'chart tidak ketemu';
      stats.src = src.kind;
    }
    updateHud();
  }

  // ═══════════════════════════════════════════════════════════════════════
  // INTI TOOLS (dipakai tombol-tombol di MENU)
  // ═══════════════════════════════════════════════════════════════════════
  /** Cari window yang benar-benar punya objek game (bisa di dalam iframe). */
  function gameWin() {
    if (window.Cards && window.Points) return window;
    try {
      const f = document.getElementById('g');
      if (f && f.contentWindow && f.contentWindow.Cards) return f.contentWindow;
    } catch (e) {}
    try {
      for (let i = 0; i < window.frames.length; i++) {
        try { const w = window.frames[i]; if (w && w.Cards && w.Points) return w; } catch (e) {}
      }
    } catch (e) {}
    return window;
  }

  function fmt(n) {
    try { return Number(n).toLocaleString('id-ID'); } catch (e) { return String(n); }
  }

  const T = {
    addPoint(n) {
      const G = gameWin();
      if (!G.Points) return '✗ Points tidak ada';
      const before = G.Points.get();
      G.Points.add(Number(n) || 0);
      return '✔ point ' + fmt(before) + ' → ' + fmt(G.Points.get());
    },
    setPoint(n) {
      const G = gameWin();
      // batas aman < 1e21 supaya tidak jadi notasi ilmiah (bug parseInt -> 1)
      const v = Math.max(0, Math.min(999999999999999999999, Math.floor(Number(n) || 0)));
      if (G.Points) {
        const cur = G.Points.get(), d = v - cur;
        if (d > 0) G.Points.add(d);
        else if (d < 0) G.Points.spend(-d);
      }
      try { G.localStorage.setItem('jeketi.points', String(v)); } catch (e) {}
      return '✔ point diset ' + fmt(G.Points ? G.Points.get() : v);
    },
    resetPoint() {
      const G = gameWin();
      if (G.Points) G.Points.reset();
      else G.localStorage.setItem('jeketi.points', '0');
      return '✔ point → 0';
    },
    allCards(tier) {
      const G = gameWin();
      if (!G.Cards) return '✗ Cards tidak ada';
      let n = 0;
      G.Cards.MEMBERS.forEach(function (m) {
        if (tier) { G.Cards.give(m.id, tier); n++; }
        else G.Cards.TIERS.forEach(function (t) { G.Cards.give(m.id, t.id); n++; });
      });
      return '✔ ' + n + ' kartu (' + (tier || 'C–SS') + ')';
    },
    ssX5() {
      const G = gameWin();
      if (!G.Cards) return '✗ Cards tidak ada';
      G.Cards.MEMBERS.forEach(function (m) { for (let i = 0; i < 5; i++) G.Cards.give(m.id, 'SS'); });
      return '✔ 200 kartu SS (5 per member)';
    },
    markSeen() {
      const G = gameWin();
      if (!G.Cards) return '✗ Cards tidak ada';
      const o = {};
      G.Cards.MEMBERS.forEach(function (m) { G.Cards.TIERS.forEach(function (t) { o[m.id + ':' + t.id] = 1; }); });
      G.localStorage.setItem('jeketi.cardsSeen', JSON.stringify(o));
      return '✔ ' + Object.keys(o).length + ' kartu ditandai dilihat';
    },
    allSS(score) {
      const G = gameWin();
      if (!G.SONGS) return '✗ SONGS tidak ada';
      const sc = Number(score) || 1400000;
      const r = {
        score: sc, combo: 9999, acc: 1, grade: 'SS', fc: true, ap: true,
        run: { score: sc, combo: 9999, acc: 1, grade: 'SS', fc: true, ap: true,
          stats: { PERFECT: 9999, GREAT: 0, GOOD: 0, BAD: 0, MISS: 0 }, bonus: 0, cards: [] }
      };
      let n = 0;
      G.SONGS.forEach(function (s2) { try { G.localStorage.setItem('jeketi.best.' + s2.id, JSON.stringify(r)); n++; } catch (e) {} });
      return '✔ ' + n + ' lagu → SS';
    },
    clearBest() {
      const G = gameWin();
      let n = 0;
      Object.keys(G.localStorage).forEach(function (k) {
        if (k.indexOf('jeketi.best.') === 0) { G.localStorage.removeItem(k); n++; }
      });
      return '✔ ' + n + ' rekor dihapus';
    },
    allTreasure() {
      const G = gameWin();
      if (!G.Treasure) return '✗ Treasure tidak ada';
      let n = 0;
      G.SONGS.forEach(function (s2) { try { const d = G.Treasure.collect(s2); if (d && d.length) n++; } catch (e) {} });
      return '✔ treasure ' + n + '/' + G.SONGS.length + ' lagu';
    },
    clearCooldown() {
      const G = gameWin();
      let o = {};
      try { o = JSON.parse(G.localStorage.getItem('jeketi.shop') || '{}'); } catch (e) {}
      o.cd = {}; o.firstDone = {};
      G.localStorage.setItem('jeketi.shop', JSON.stringify(o));
      return '✔ cooldown daily dihapus';
    },
    setPity(n) {
      const G = gameWin();
      let o = {};
      try { o = JSON.parse(G.localStorage.getItem('jeketi.shop') || '{}'); } catch (e) {}
      o.pity = Math.max(0, Math.floor(Number(n) || 0));
      G.localStorage.setItem('jeketi.shop', JSON.stringify(o));
      return '✔ pity = ' + o.pity;
    },
    setOshi(id) {
      const G = gameWin();
      if (!G.Shop || !G.Shop.setOshi) return '✗ Shop tidak ada';
      G.Shop.setOshi(String(id || '').trim().toLowerCase());
      return '✔ oshi = ' + (id || '-');
    },
    summary() {
      const G = gameWin();
      let kartu = 0, ss = 0, rekor = 0, tz = 0, point = 0;
      try { kartu = Object.keys(JSON.parse(G.localStorage.getItem('jeketi.cards') || '{}')).length; } catch (e) {}
      try {
        if (G.Cards) G.Cards.MEMBERS.forEach(function (m) {
          if (G.Cards.count(m.id, G.Cards.tierIndex('SS')) > 0) ss++;
        });
      } catch (e) {}
      Object.keys(G.localStorage).forEach(function (k) { if (k.indexOf('jeketi.best.') === 0) rekor++; });
      try { tz = Object.keys(JSON.parse(G.localStorage.getItem('jeketi.treasure') || '{}')).length; } catch (e) {}
      try { point = G.Points ? G.Points.get() : Number(G.localStorage.getItem('jeketi.points') || 0); } catch (e) {}
      return 'point ' + fmt(point) + ' · kartu ' + kartu + ' · SS ' + ss + '/40 · rekor ' + rekor + ' · treasure ' + tz;
    },
  };

  // ═══════════════════════════════════════════════════════════════════════
  // UI — HUD + MENU panel (gaya navy/biru ala RennZSync)
  // ═══════════════════════════════════════════════════════════════════════
  const UI_BASE  = 'border:0;border-radius:8px;font:inherit;font-weight:800;cursor:pointer;';
  const UI_BLUE  = UI_BASE + 'background:#3b82f6;color:#04122b;';
  const UI_DBLUE = UI_BASE + 'background:#1d4ed8;color:#e3efff;';
  const UI_DARK  = UI_BASE + 'background:#22324d;color:#e3efff;';
  const UI_RED   = UI_BASE + 'background:#a04a4a;color:#2a0b0b;';
  const UI_FULL  = 'width:100%;min-height:42px;margin-top:8px;';
  const UI_FONT  = '700 13px/1.35 system-ui,Segoe UI,Roboto,sans-serif';
  const CREDIT   = 'by RennZSync';
  const LOGO     = 'https://raw.githubusercontent.com/RennZSync/uploaders/main/anu/1797200183648-14e80c88.jpg';
  const uibtn = (act, label, css) => '<button data-a="' + act + '" style="' + css + '">' + label + '</button>';

  let hud = null, menu = null, mini = null, hudOn = null, hudInfo = null, hudAt = 0;
  let menuOpen = false, page = 'home', toolsMsg = '', toolsInfoTxt = '';
  let pointVal = '100000000';

  // ── HUD kecil (selalu tampil) ────────────────────────────────────────
  function buildHud() {
    if (hud || !CFG.showHud || !document.body) return;
    hud = document.createElement('div');
    hud.id = '__jk_auto_hud';
    hud.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:2147483647;display:none;' +
      'width:min(94vw,430px);box-sizing:border-box;padding:8px 9px;border-radius:12px;' +
      'background:rgba(8,16,34,.93);color:#d6e8ff;border:1px solid rgba(70,150,255,.55);' +
      'box-shadow:0 8px 24px rgba(0,0,0,.45);font:' + UI_FONT + ';user-select:none;' +
      'cursor:grab;white-space:pre-line;touch-action:manipulation';
    hud.innerHTML =
      '<div style="display:flex;gap:6px;align-items:center;margin-bottom:5px">' +
        '<b style="flex:1;font-size:11px;letter-spacing:.05em;min-width:0;overflow:hidden;' +
          'text-overflow:ellipsis;white-space:nowrap">AUTOPLAY By RennZSync</b>' +
        uibtn('tools', 'TOOLS', UI_DBLUE + 'width:56px;min-height:30px') +
        uibtn('menu', 'MENU', UI_DARK + 'width:56px;min-height:30px') +
        uibtn('on', 'ON', UI_BLUE + 'width:52px;min-height:30px') +
      '</div>' +
      '<div data-info style="font-size:11px;white-space:pre-line;column-count:2;column-gap:10px;margin-bottom:6px"></div>' +
      '<div style="display:flex;gap:5px">' +
        uibtn('m50', '&minus;50', UI_DARK + 'flex:1;min-height:32px') +
        uibtn('m10', '&minus;10', UI_DARK + 'flex:1;min-height:32px') +
        uibtn('p10', '+10', UI_DBLUE + 'flex:1;min-height:32px') +
        uibtn('p50', '+50', UI_DBLUE + 'flex:1;min-height:32px') +
      '</div>';
    document.body.appendChild(hud);
    hudOn = hud.querySelector('[data-a="on"]');
    hudInfo = hud.querySelector('[data-info]');

    hud.addEventListener('click', (e) => {
      e.stopPropagation();
      const el = e.target.closest('[data-a]');
      if (!el) return;
      el.blur();
      const a = el.getAttribute('data-a');
      if (a === 'menu') { page = 'home'; return setMenu(true); }
      if (a === 'tools') { page = 'tools'; return setMenu(true); }
      if (a === 'on') return setEnabled(!enabled);
      bumpOffset({ m50: -50, m10: -10, p10: 10, p50: 50 }[a] || 0);
    });
    ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart'].forEach((t) =>
      hud.addEventListener(t, (e) => e.stopPropagation(), { passive: true }));

    let drag = null;
    hud.addEventListener('pointerdown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      drag = { dx: e.clientX - hud.offsetLeft, dy: e.clientY - hud.offsetTop };
      try { hud.setPointerCapture(e.pointerId); } catch (err) {}
    });
    hud.addEventListener('pointermove', (e) => {
      if (!drag) return;
      hud.style.left = Math.max(0, Math.min(innerWidth - hud.offsetWidth, e.clientX - drag.dx)) + 'px';
      hud.style.top = Math.max(0, Math.min(innerHeight - hud.offsetHeight, e.clientY - drag.dy)) + 'px';
      hud.style.bottom = 'auto';
    });
    hud.addEventListener('pointerup', () => { drag = null; });
  }

  // −  = lebih cepat, + = lebih telat (sama seperti versi RennZSync)
  function bumpOffset(d) {
    if (!d) return;
    calOffset = Math.max(-400, Math.min(400, calOffset + d));
    updateHud(true);
  }

  // ── Tombol mini (logo RZ) — muncul saat panel dikecilkan ────────────
  function buildMini() {
    if (mini || !document.body) return;
    mini = document.createElement('button');
    mini.id = '__jk_mini';
    mini.type = 'button';
    mini.title = 'Buka panel';
    mini.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:2147483647;display:none;' +
      'width:56px;height:56px;padding:0;border:2px solid rgba(70,150,255,.7);border-radius:16px;' +
      'background:#081022;cursor:pointer;overflow:hidden;box-shadow:0 8px 24px rgba(0,0,0,.5)';
    const img = document.createElement('img');
    img.src = LOGO;
    img.alt = 'RZ';
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;border-radius:13px';
    mini.appendChild(img);
    mini.addEventListener('click', (e) => {
      e.stopPropagation();
      page = 'home';
      setMenu(true);
    });
    ['pointerdown', 'pointerup', 'touchstart'].forEach((t) =>
      mini.addEventListener(t, (e) => e.stopPropagation(), { passive: true }));
    document.body.appendChild(mini);
  }

  /** Kecilkan panel jadi tombol logo. */
  function minimize() {
    buildMini();
    menuOpen = false;
    if (menu) menu.style.display = 'none';
    if (hud) hud.style.display = 'none';
    if (mini) mini.style.display = 'block';
    setBotPaused(false);
  }

  // ── MENU overlay penuh (halaman) ─────────────────────────────────────
  function buildMenu() {
    if (menu || !document.body) return;
    menu = document.createElement('div');
    menu.id = '__jk_menu';
    menu.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:none;padding:12px;' +
      'overflow:auto;background:rgba(2,6,16,.78);color:#d6e8ff;font:' + UI_FONT;
    document.body.appendChild(menu);
    menu.addEventListener('click', (e) => {
      e.stopPropagation();
      const el = e.target.closest('[data-a]');
      if (!el) return;
      el.blur();
      onMenuAction(el.getAttribute('data-a'));
    });
    ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart'].forEach((t) =>
      menu.addEventListener(t, (e) => e.stopPropagation(), { passive: true }));
  }

  const TOOL_ACTIONS = {
    point_add:  () => T.addPoint(pointVal),
    point_set:  () => T.setPoint(pointVal),
    point_zero: () => T.resetPoint(),
    cards_ss:   () => T.allCards('SS'),
    cards_all:  () => T.allCards(null),
    cards_ss5:  () => T.ssX5(),
    cards_seen: () => T.markSeen(),
    songs_ss:   () => T.allSS(),
    songs_clear:() => T.clearBest(),
    tz:         () => T.allTreasure(),
    cd:         () => T.clearCooldown(),
    pity:       () => T.setPity(14),
  };

  function onMenuAction(a) {
    if (a === 'close') return setMenu(false);
    if (a === 'minimize') return minimize();
    if (a === 'tools' || a === 'set' || a === 'help' || a === 'home') { page = a; return renderMenu(); }
    if (a === 'on') { setEnabled(!enabled); return renderMenu(); }
    if (a === 'imode') {
      CFG.inputMode = CFG.inputMode === 'auto' ? 'kbd' : CFG.inputMode === 'kbd' ? 'touch' : 'auto';
      saveCfg(); return renderMenu();
    }
    if (a === 'off_reset') { calOffset = 0; updateHud(true); return renderMenu(); }
    if (a === 'off_m10') { bumpOffset(-10); return renderMenu(); }
    if (a === 'off_p10') { bumpOffset(10); return renderMenu(); }
    if (TOOL_ACTIONS[a]) {
      let out;
      try { out = TOOL_ACTIONS[a](); } catch (err) { out = '✗ ' + (err && err.message ? err.message : err); }
      toolsMsg = out;
      try { toolsInfoTxt = T.summary(); } catch (e) {}
      return renderMenu();
    }
  }

  function row(buttons) {
    return '<div style="display:flex;gap:6px;flex-wrap:wrap">' + buttons + '</div>';
  }
  function sec(title, inner) {
    return '<div style="margin-top:12px">' +
      '<div style="font-size:10px;letter-spacing:.14em;opacity:.6;margin-bottom:5px">' + title + '</div>' +
      inner + '</div>';
  }

  function renderMenu() {
    buildMenu();
    if (!menu) return;
    let body = '';
    if (page === 'home') {
      body = uibtn('close', '&#9654; MASUK', UI_BLUE + UI_FULL) +
             uibtn('tools', 'TOOLS (point, kartu, lagu)', UI_DARK + UI_FULL) +
             uibtn('set', 'PENGATURAN', UI_DARK + UI_FULL) +
             uibtn('help', 'BANTUAN', UI_DARK + UI_FULL);
    } else if (page === 'tools') {
      body =
        '<div style="margin-top:6px;padding:7px 8px;border-radius:9px;background:rgba(59,130,246,.12);' +
          'border:1px solid rgba(70,150,255,.35);font-size:11px;line-height:1.5">' + (toolsInfoTxt || 'memuat…') + '</div>' +
        sec('POINT',
          '<input id="__jk_pt" type="number" value="' + pointVal + '" style="width:100%;box-sizing:border-box;' +
            'min-height:40px;border-radius:8px;border:1px solid rgba(70,150,255,.4);background:#0b1730;' +
            'color:#d6e8ff;font:800 13px system-ui,sans-serif;padding:0 10px;text-align:right;margin-bottom:6px">' +
          row(uibtn('point_add', '＋ Tambah', UI_BLUE + 'flex:1;min-height:40px') +
              uibtn('point_set', 'SET', UI_DBLUE + 'flex:1;min-height:40px') +
              uibtn('point_zero', '0', UI_RED + 'min-width:56px;min-height:40px'))) +
        sec('KARTU',
          row(uibtn('cards_ss', 'SS semua', UI_BLUE + 'flex:1;min-height:38px') +
              uibtn('cards_all', '200 kartu', UI_DARK + 'flex:1;min-height:38px') +
              uibtn('cards_seen', 'Tandai dilihat', UI_DARK + 'flex:1;min-height:38px')) +
          row('<span style="flex:1"></span>' + uibtn('cards_ss5', 'SS &times;5 (combine)', UI_DARK + 'flex:1;min-height:38px'))) +
        sec('LAGU',
          row(uibtn('songs_ss', 'SS semua lagu', UI_BLUE + 'flex:1;min-height:38px') +
              uibtn('songs_clear', 'Hapus rekor', UI_RED + 'flex:1;min-height:38px'))) +
        sec('HADIAH & SHOP',
          row(uibtn('tz', 'Ambil treasure', UI_BLUE + 'flex:1;min-height:38px') +
              uibtn('cd', 'Hapus cooldown', UI_DARK + 'flex:1;min-height:38px') +
              uibtn('pity', 'Pity 14', UI_DARK + 'flex:1;min-height:38px'))) +
        '<div style="margin-top:10px;font-size:11px;min-height:16px;color:#8ec5ff;word-break:break-word">' +
          (toolsMsg || 'pilih tombol di atas.') + '</div>' +
        uibtn('home', 'KEMBALI', UI_DBLUE + UI_FULL);
    } else if (page === 'set') {
      body =
        uibtn('on', 'Autoplay : ' + (enabled ? 'ON' : 'OFF'), (enabled ? UI_BLUE : UI_RED) + UI_FULL) +
        uibtn('imode', 'Input : ' + (CFG.inputMode === 'auto' ? 'OTOMATIS' : CFG.inputMode === 'kbd' ? 'KEYBOARD' : 'SENTUHAN') + '  (ubah)', UI_DARK + UI_FULL) +
        '<div style="text-align:center;margin-top:10px">Offset : ' + Math.round(calOffset) + ' ms</div>' +
        row(uibtn('off_m10', '&minus;10', UI_DARK + 'flex:1;min-height:42px;margin-top:8px') +
            uibtn('off_p10', '+10', UI_BLUE + 'flex:1;min-height:42px;margin-top:8px')) +
        uibtn('off_reset', 'RESET OFFSET', UI_DARK + UI_FULL) +
        uibtn('home', 'KEMBALI', UI_DBLUE + UI_FULL);
    } else {
      body =
        '<div style="margin-top:10px;line-height:1.6;font-size:12px">' +
          '1. Tekan <b>MASUK</b> lalu pilih lagu.<br>' +
          '2. <b>F8</b> = autoplay ON/OFF.<br>' +
          '3. <b>`</b> = pause bot. <b>F9</b> = buka menu.<br>' +
          '4. Offset: <b>&minus;</b> kalau bot terasa lambat, <b>+</b> kalau terasa cepat.<br>' +
          '5. PC otomatis pakai keyboard, HP otomatis pakai sentuhan.' +
        '</div>' +
        '<div style="margin-top:10px;font-size:11px;opacity:.7;line-height:1.6">' +
          'Semua isi TOOLS cuma mengubah data di browser ini (localStorage). ' +
          'Leaderboard sudah ditutup, jadi tidak ada skor yang dikirim ke mana pun.' +
        '</div>' +
        uibtn('home', 'KEMBALI', UI_DBLUE + UI_FULL);
    }

    menu.innerHTML =
      '<div style="margin:auto;width:min(100%,430px);box-sizing:border-box;padding:12px;' +
        'border-radius:16px;background:#081022;border:1px solid rgba(70,150,255,.55);' +
        'box-shadow:0 12px 40px rgba(0,0,0,.6)">' +
        '<div style="display:flex;align-items:center;gap:8px;margin-bottom:2px">' +
          '<b style="font-size:12px;letter-spacing:.06em;flex:1;min-width:0;overflow:hidden;' +
            'text-overflow:ellipsis;white-space:nowrap">AUTOPLAY By RennZSync</b>' +
          '<button data-a="minimize" title="Kecilkan" style="width:34px;height:34px;padding:0;border:1px solid ' +
            'rgba(70,150,255,.5);border-radius:9px;background:#0b1730;cursor:pointer;overflow:hidden">' +
            '<img src="' + LOGO + '" alt="RZ" style="width:100%;height:100%;object-fit:cover;display:block">' +
          '</button>' +
          uibtn('minimize', '&minus;', UI_DARK + 'width:34px;min-height:34px') +
          uibtn('close', '✕', UI_DARK + 'width:34px;min-height:34px') +
        '</div>' +
        '<div style="text-align:center;font-size:11px;opacity:.75;margin-bottom:4px">' + CREDIT +
          ' &middot; t.me/RennZSync</div>' +
        body +
      '</div>';

    // simpan isi kotak point
    const inp = menu.querySelector('#__jk_pt');
    if (inp) inp.addEventListener('input', () => { pointVal = inp.value; });
  }

  function setMenu(v) {
    buildMenu();
    menuOpen = !!v;
    if (!menu) return;
    buildMini();
    menu.style.display = menuOpen ? 'flex' : 'none';
    if (hud) hud.style.display = menuOpen ? 'none' : 'block';
    if (mini) mini.style.display = 'none';
    if (menuOpen) {
      setBotPaused(true);
      try { toolsInfoTxt = T.summary(); } catch (e) {}
      renderMenu();
    } else {
      setBotPaused(false);
      updateHud(true);
    }
  }

  // ── state ────────────────────────────────────────────────────────────
  function setEnabled(v) {
    enabled = !!v; CFG.enabled = enabled;
    if (!enabled) { releaseAll(); }
    else { run.pressed = new WeakSet(); }
    saveCfg(); updateHud(true);
  }
  function setBotPaused(v) {
    botPaused = !!v;
    if (botPaused) releaseAll();
    updateHud(true);
  }

  function updateHud(force) {
    if (!CFG.showHud) return;
    buildHud();
    if (!hud) return;
    const now = performance.now();
    if (!force && now - hudAt < 250) return;
    hudAt = now;
    if (hudOn) {
      hudOn.textContent = enabled ? 'ON' : 'OFF';
      hudOn.style.cssText = (enabled ? UI_BLUE : UI_RED) + 'width:64px;min-height:30px';
    }
    if (hudInfo) {
      hudInfo.textContent =
        'status : ' + (botPaused ? 'paused' : stats.mode) + '\n' +
        'chart  : ' + String(stats.src).slice(0, 22) + '\n' +
        'tekan  : ' + stats.presses + ' (tap ' + stats.taps + ' · hold ' + stats.holds + ')\n' +
        'offset : ' + Math.round(calOffset) + ' ms\n' +
        'input  : ' + (usingTouch() ? 'sentuhan (HP)' : 'keyboard (PC)');
    }
  }

  /** F9 / tombol: buka menu (langsung ke halaman tools kalau diminta) */
  function toggleTools(force) {
    if (typeof force === 'boolean') { setMenu(force); return; }
    if (!menuOpen) { page = 'tools'; setMenu(true); }
    else setMenu(false);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // HOTKEY + CLEANUP
  // ═══════════════════════════════════════════════════════════════════════
  window.addEventListener('keydown', (e) => {
    if (!e || e.__jk) return;
    if (e.code === 'F8') {
      e.preventDefault(); e.stopImmediatePropagation();
      setEnabled(!enabled);
    } else if (e.code === 'Backquote') {
      e.preventDefault(); e.stopImmediatePropagation();
      setBotPaused(!botPaused);
    } else if (e.code === 'F9') {
      e.preventDefault(); e.stopImmediatePropagation();
      toggleTools();
    }
  }, true);

  window.addEventListener('blur', () => { if (held.some(Boolean)) releaseAll(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && held.some(Boolean)) releaseAll();
  });


  // ═══════════════════════════════════════════════════════════════════════
  // API PUBLIK + BOOT
  // ═══════════════════════════════════════════════════════════════════════
  window.__JK_TOOLS = { T, toggle: toggleTools, gameWin, summary: () => T.summary(), fmt,
    get menuOpen() { return menuOpen; }, set menuOpen(v) { setMenu(v); },
    minimize, restore: () => setMenu(true) };

  window.__JK_AUTO = {
    cfg: CFG, stats,
    get enabled() { return enabled; }, set enabled(v) { setEnabled(v); },
    get paused() { return botPaused; }, set paused(v) { setBotPaused(v); },
    get offset() { return calOffset; }, set offset(v) { calOffset = Number(v) || 0; updateHud(true); },
    setKeys(keys) { CFG.keys = keys.slice(0, 4); CFG.useGameKeys = false; saveCfg(); return gameKeys(); },
    diag() {
      const song = detectSong();
      const notes = active.notes;
      return {
        enabled, paused: botPaused,
        mode: stats.mode,
        chartSource: stats.src,
        notesFound: notes ? notes.length : 0,
        chartKind: src.kind,
        audioId: song ? song.id : null,
        audioUrl: song ? song.url : null,
        audioSeen: net.audio.slice(-3),
        songList: Array.isArray(window.SONGS) ? window.SONGS.length : 0,
        songClockMs: songClock(),
        keys: gameKeys(),
        inputMode: usingTouch() ? 'touch' : 'kbd',
        touchSupported,
        geometry: { lw: Math.round(GEO.lw), cx: Math.round(GEO.cx), hitY: GEO.hitY },
        gameOffset: gameOffset(),
        offset: calOffset,
        runs: run.startCount,
        stats: Object.assign({}, stats, { presses: stats.presses }),
        verdict: notes
          ? 'OK — chart ketemu (' + src.kind + ', ' + notes.length + ' not), bot auto-play.'
          : 'Chart belum ketemu. Bot mencari chart saat lagu mulai dimainkan; kalau tetap kosong, cek console (__JK_AUTO.cfg.debug = true lalu lihat log).',
      };
    },
    help() {
      console.log([
        '__JK_AUTO.cfg                      // lihat/ubah semua setting',
        '__JK_AUTO.enabled = false          // matikan bot',
        '__JK_AUTO.offset = 15              // geser timing (ms), + = lebih telat',
        '__JK_AUTO.setKeys(["KeyA","KeyS","KeyK","KeyL"])',
        '__JK_AUTO.diag()                   // cek chart ketemu / tidak',
        '',
        'Hotkey: F8 = on/off,  ` = pause bot',
      ].join('\n'));
    },
  };

  const bootTimer = setInterval(() => {
    if (document.body) {
      buildHud(); buildMenu(); buildMini(); updateHud(true);
      setMenu(true);                 // panel langsung terbuka di awal
      clearInterval(bootTimer);
    }
  }, 60);
  requestAnimationFrame(tick);

  console.log('%c[JK autoplay 3.0] siap — F8 on/off · ` pause · __JK_AUTO.diag()',
    'color:#2f9e6a;font-weight:700');
})();
