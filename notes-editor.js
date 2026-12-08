/*
 * notes-editor.js — рэдактар нот у адмінцы (admin.html).
 *
 * Ноты адной выявы (напрыклад m_473_1.png) паказваюцца кропкамі на скане. Адмін выбірае ноту і мяняе
 * вышыню, даўжыню, робіць паўзу ці ферматы, выдаляе або дадае ноты, слухае праз folk-player.js.
 * Захаванне аддае новыя ноты ў фармаце melodies.js: ev = [[midi, даўжыня ў чвэртках, x, y, радок, сцягі]],
 * сцягі: 2 — фермата, 4 — сумнеўны такт; seq — парадак паўтораў (індэксы ev), калі ёсць.
 *
 * NotesEditor.open({ img, song_id, section, title, from_id, pin: {x, y}, start: {ev, seq}, save: fn(payload) → Promise })
 */
(function (global) {
  'use strict';
  var NAMES = ['до', 'до♯', 'рэ', 'мі♭', 'мі', 'фа', 'фа♯', 'соль', 'соль♯', 'ля', 'сі♭', 'сі'];
  var DURS = [[.25, '1/16'], [.5, '1/8'], [1, '1/4'], [2, '1/2'], [4, '1']];
  var LETTER = [0, 2, 4, 5, 7, 9, 11];   // натуральныя ступені ад «до»
  var MEL = null, ED = null;

  // ---------- даныя ----------
  function text(f) { return fetch(f, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(f + ': ' + r.status); return r.text(); }); }
  function loadMel() {
    if (MEL) return MEL;
    return (MEL = Promise.all(['melodies.js', 'melodies-all.js'].map(text)).then(function (tx) {
      var o = {};
      tx.forEach(function (t) { var m = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); for (var k in m) if (!o[k]) o[k] = m[k]; });
      return o;
    }));
  }
  function loadPlayer() {
    if (global.FolkPlayer) return Promise.resolve();
    return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = 'folk-player.js'; s.onload = ok; s.onerror = function () { no(new Error('folk-player.js')); }; document.head.appendChild(s); });
  }
  // адбітак нот — той жа, што ў scripts/apply-corrections.mjs (melHash)
  function hash(ev) {
    var s = JSON.stringify(ev), h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(16) + '.' + s.length;
  }
  function r4(x) { return Math.round(x * 10000) / 10000; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function noteName(m) { return m < 0 ? 'паўза' : NAMES[m % 12] + (Math.floor(m / 12) - 1); }
  function durName(d) {
    for (var i = 0; i < DURS.length; i++) {
      var b = DURS[i][0];
      if (Math.abs(d - b) < 1e-3) return DURS[i][1];
      if (Math.abs(d - b * 1.5) < 1e-3) return DURS[i][1] + ' з кропкай';
      if (Math.abs(d - b * 2 / 3) < 2e-3) return DURS[i][1] + ' трыоль';
    }
    return d + ' чвэрткі';
  }
  function baseOf(d) {
    for (var i = 0; i < DURS.length; i++) { var b = DURS[i][0]; if (Math.abs(d - b) < 1e-3) return [b, '']; if (Math.abs(d - b * 1.5) < 1e-3) return [b, 'dot']; if (Math.abs(d - b * 2 / 3) < 2e-3) return [b, 'tri']; }
    return [d, ''];
  }

  // ---------- стан: элементы з паметкай, адкуль яны ----------
  // it: { o: індэкс у зыходных ev або null для новай, a: якор (зыходны індэкс, пасля якога яна стаіць) для новай,
  //       midi, d, x, y, s (радок), f (сцягі), prev (вышыня да паўзы) }
  function itemsOf(ev, orig) {
    // калі пачынаем з захаванай, але яшчэ не ўнесенай праўкі, супастаўляем па месцы на скане
    var used = {};
    var find = function (e) {
      for (var i = 0; i < orig.length; i++) if (!used[i] && Math.abs(orig[i][2] - e[2]) < 1e-4 && Math.abs(orig[i][3] - e[3]) < 2e-2 && orig[i][4] === e[4]) { used[i] = true; return i; }
      return null;
    };
    var last = -1;
    return ev.map(function (e) {
      var o = ev === orig ? null : find(e);
      if (ev === orig) o = last + 1;
      var it = { o: o, a: o == null ? last : null, midi: e[0], d: e[1], x: e[2], y: e[3], s: e[4], f: e[5] || 0 };
      if (o != null) last = o;
      return it;
    });
  }
  function toEv(items) { return items.map(function (it) { return [it.midi, r4(it.d), r4(it.x), r4(it.y), it.s, it.f]; }); }
  // новы парадак паўтораў: кожны зыходны індэкс замяняецца новым, новыя ноты ідуць пасля свайго якара
  function toSeq(items, seq) {
    if (!seq) return null;
    var byO = {}, after = {};
    items.forEach(function (it, i) { if (it.o != null) byO[it.o] = i; else (after[it.a] = after[it.a] || []).push(i); });
    var out = (after[-1] || []).slice();
    seq.forEach(function (s) { if (byO[s] != null) out.push(byO[s]); (after[s] || []).forEach(function (i) { out.push(i); }); });
    return out;
  }
  function changes() {
    var c = { pitch: 0, dur: 0, other: 0, del: 0, add: 0 }, seen = {};
    ED.items.forEach(function (it) {
      if (it.o == null) { c.add++; return; }
      seen[it.o] = true;
      var e = ED.orig[it.o];
      if (e[0] !== it.midi) c.pitch++;
      if (Math.abs(e[1] - it.d) > 1e-4) c.dur++;
      if ((e[5] || 0) !== it.f && e[0] === it.midi) c.other++;
    });
    c.del = ED.orig.length - Object.keys(seen).length;
    c.n = c.pitch + c.dur + c.other + c.del + c.add;
    return c;
  }
  function summary(c) {
    var p = [];
    if (c.pitch) p.push('вышыня: ' + c.pitch);
    if (c.dur) p.push('даўжыня: ' + c.dur);
    if (c.other) p.push('паўза/фермата/сцяг: ' + c.other);
    if (c.del) p.push('выдалена: ' + c.del);
    if (c.add) p.push('дададзена: ' + c.add);
    return p.join(', ');
  }

  // ---------- новая нота: радок і вышыня з месца на скане ----------
  function staffAt(y) {
    var st = ED.st || [], best = -1, bd = 1e9;
    st.forEach(function (s, i) { var d = y < s[2] ? s[2] - y : y > s[3] ? y - s[3] : 0; if (d < bd) { bd = d; best = i; } });
    return best;
  }
  function diatonic(ref, steps) {
    // бліжэйшая натуральная ступень да ref, зрух на steps ступеняў, потым той знак, які гэтая ступень мае ў мелодыі
    var oct = Math.floor(ref / 12), pc = ref % 12, li = 0, bd = 99;
    LETTER.forEach(function (v, i) { var d = Math.abs(v - pc); if (d < bd) { bd = d; li = i; } });
    var L = li + steps, o2 = oct + Math.floor(L / 7); L = ((L % 7) + 7) % 7;
    var nat = o2 * 12 + LETTER[L], votes = {};
    ED.items.forEach(function (it) { if (it.midi < 0) return; var d = ((it.midi - LETTER[L]) % 12 + 12) % 12; if (d === 1 || d === 11 || d === 0) votes[d] = (votes[d] || 0) + 1; });
    var acc = 0, m = votes[0] || 0;
    if ((votes[1] || 0) > m) { acc = 1; m = votes[1]; }
    if ((votes[11] || 0) > m) acc = -1;
    return nat + acc;
  }
  function addAt(x, y) {
    var s = staffAt(y), st = ED.st && ED.st[s], at = 0, ref = null, rd = 1e9;
    ED.items.forEach(function (it, i) {
      if (it.s < s || (it.s === s && it.x < x)) at = i + 1;
      if (it.s === s && it.midi >= 0 && Math.abs(it.x - x) < rd) { rd = Math.abs(it.x - x); ref = it; }
    });
    if (!ref) ref = ED.items.filter(function (it) { return it.midi >= 0; })[0] || { midi: 67, y: y, d: 1 };
    var midi = ref.midi;
    if (st) { var step = (st[3] - st[2]) / 8; midi = diatonic(ref.midi, Math.round((ref.y - y) / step)); }
    var prev = ED.items[at - 1], anchor = prev ? (prev.o != null ? prev.o : prev.a) : -1;
    ED.items.splice(at, 0, { o: null, a: anchor, midi: midi, d: ref.d || 1, x: x, y: y, s: Math.max(0, s), f: 0 });
    ED.sel = at; ED.adding = false;
    draw(); sound(at);
  }

  // ---------- гук ----------
  var FP = null, raf = 0, stopT = 0;
  function playList() {
    var order = toSeq(ED.items, ED.seq) || ED.items.map(function (_, i) { return i; }), ev = [], b = 0, at = [];
    order.forEach(function (i) {
      var it = ED.items[i], d = it.d * ((it.f & 2) ? 1.6 : 1);
      ev.push({ midi: it.midi, b: b, d: d, f: !!(it.f & 2), staff: it.s, img: 0 }); at.push(i); b += d;
    });
    var last = null; for (var j = ev.length - 1; j >= 0; j--) if (ev[j].midi >= 0) { last = ev[j]; break; }
    return { mel: { ev: ev, beats: b, bpm: ED.bpm || 84, tonic: last ? last.midi : 60, lyrics: [] }, at: at };
  }
  function play(from, ms) {
    if (!FP) return;
    var L = playList(); if (!L.mel.ev.length) return;
    FP.load(L.mel); ED.at = L.at;
    var k = Math.max(0, L.at.indexOf(from == null ? 0 : from));
    clearTimeout(stopT);
    if (!FP.play('listen', k, { tone: false })) return;
    if (ms) stopT = setTimeout(stop, ms);
    cancelAnimationFrame(raf); follow(); btns();
  }
  function stop() { clearTimeout(stopT); if (FP) FP.stop(); cancelAnimationFrame(raf); ED && (ED.cur = -1); if (ED) { mark(); btns(); } }
  function follow() {
    if (!FP.isPlaying()) { ED.cur = -1; mark(); btns(); return; }
    var b = FP.position(), ev = playList().mel.ev, k = 0;
    for (var i = ev.length - 1; i >= 0; i--) if (ev[i].b <= b + 1e-6) { k = i; break; }
    ED.cur = ED.at[k]; mark();
    raf = requestAnimationFrame(follow);
  }
  function sound(i) {
    var it = ED.items[i]; if (!it || it.midi < 0 || !FP) return;
    play(i, Math.max(350, Math.min(1500, it.d * 60000 / (ED.bpm || 84))));
  }

  // ---------- выгляд ----------
  var dlg = null;
  function css() {
    if (document.getElementById('neCss')) return;
    var s = document.createElement('style'); s.id = 'neCss';
    s.textContent =
      'dialog.ne { width: min(1100px, calc(100vw - 16px)); max-height: calc(100dvh - 16px); padding: 0; border: 0; border-radius: 12px; background: var(--page); color: var(--ink); }' +
      'dialog.ne::backdrop { background: rgba(18, 12, 12, .55); }' +
      '.ne-h { position: sticky; top: 0; z-index: 3; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px; background: var(--page); border-bottom: 1px solid var(--rule); }' +
      '.ne-h h2 { margin: 0; font: 700 18px/1.3 var(--serif); flex: 1; min-width: 200px; }' +
      '.ne-b { padding: 12px 14px; }' +
      '.ne-sheet { position: relative; border: 1px solid var(--rule-2); border-radius: 8px; overflow: hidden; background: #fff; cursor: pointer; user-select: none; }' +
      '.ne-sheet.adding { cursor: crosshair; outline: 3px dashed var(--thread); outline-offset: 2px; }' +
      '.ne-sheet img { display: block; width: 100%; height: auto; pointer-events: none; }' +
      '.ne-m { position: absolute; width: 14px; height: 14px; transform: translate(-50%, -50%); border-radius: 50%; border: 2px solid #1565c0; background: rgba(21, 101, 192, .18); padding: 0; cursor: pointer; }' +
      '.ne-m.rest { border-radius: 3px; border-color: #777; background: rgba(0, 0, 0, .12); }' +
      '.ne-m.doubt { border-color: #e65100; }' +
      '.ne-m.chg { border-color: #2e7d32; background: rgba(46, 125, 50, .3); }' +
      '.ne-m.cur { box-shadow: 0 0 0 5px rgba(200, 16, 46, .35); }' +
      '.ne-m.sel { width: 20px; height: 20px; border: 3px solid #c8102e; background: rgba(200, 16, 46, .2); z-index: 2; }' +
      '.ne-pin { position: absolute; width: 28px; height: 28px; transform: translate(-50%, -50%); border-radius: 50%; border: 3px dashed #d0021b; pointer-events: none; }' +
      '.ne-p { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; margin: 12px 0 0; padding: 10px 12px; border-radius: 10px; background: var(--linen); }' +
      '.ne-p b { font-size: 17px; min-width: 150px; }' +
      '.ne-p .grp { display: inline-flex; flex-wrap: wrap; gap: 4px; align-items: center; }' +
      '.ne-p .grp > span { font-size: 13px; color: var(--ink-3); margin-right: 2px; }' +
      '.ne-p .btn { min-height: 32px; padding: 0 10px; }' +
      '.ne-p .btn[aria-pressed=true] { background: var(--thread-soft); color: var(--on-soft); border-color: transparent; }' +
      '.ne-f { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 14px 14px; border-top: 1px solid var(--rule); position: sticky; bottom: 0; background: var(--page); }' +
      '.ne-f .grow { flex: 1; } .ne-f .hint { margin: 0; }' +
      '.ne-legend { display: flex; flex-wrap: wrap; gap: 12px; margin: 8px 0 0; font-size: 14px; color: var(--ink-3); }' +
      '.ne-legend i { display: inline-block; width: 11px; height: 11px; border-radius: 50%; border: 2px solid; vertical-align: -1px; margin-right: 4px; }' +
      '.ne-keys { font-size: 13.5px; color: var(--ink-3); margin: 8px 0 0; }' +
      '@media (max-width: 700px) { .ne-m { width: 9px; height: 9px; border-width: 1.5px; } .ne-m.sel { width: 14px; height: 14px; border-width: 2px; } .ne-h h2 { font-size: 16px; } }' +
      '@media (pointer: coarse) { .ne-keys { display: none; } }';
    document.head.appendChild(s);
  }
  function open(o) {
    css();
    return Promise.all([loadMel(), loadPlayer().catch(function () {})]).then(function (r) {
      var mel = r[0][o.img];
      if (!mel) throw new Error('Нот ' + o.img + ' у melodies*.js няма.');
      FP = global.FolkPlayer || null;
      var orig = mel.ev, start = o.start && o.start.ev ? o.start.ev : orig;
      ED = { o: o, orig: orig, hash: hash(orig), st: mel.st, seq: mel.seq || null, bpm: o.bpm, sel: -1, cur: -1, adding: false, undo: [] };
      ED.items = itemsOf(start, orig);
      if (o.pin) {   // бліжэйшая нота да пазнакі наведвальніка
        var bd = 1e9; ED.items.forEach(function (it, i) { var d = Math.abs(it.x - o.pin.x) + Math.abs(it.y - o.pin.y) * .5; if (d < bd) { bd = d; ED.sel = i; } });
      }
      if (!dlg) {
        dlg = document.createElement('dialog'); dlg.className = 'ne'; document.body.appendChild(dlg);
        dlg.addEventListener('click', onClick);
        dlg.addEventListener('keydown', onKey);
        dlg.addEventListener('close', function () { stop(); });
        dlg.addEventListener('cancel', function (e) { if (ED && ED.adding) { e.preventDefault(); ED.adding = false; draw(); } else if (ED && changes().n && !confirm('Закрыць без захавання?')) e.preventDefault(); });
      }
      dlg.innerHTML = '<div class="ne-h"><h2>Ноты ' + esc(o.img) + (o.title ? ' · ' + esc(o.title) : '') + '</h2>' +
        '<button class="btn" data-n="play">▶ Праслухаць</button><button class="btn" data-n="playsel">▶ З выбранай</button><button class="btn" data-n="close" aria-label="Закрыць">✕</button></div>' +
        '<div class="ne-b"><div class="ne-sheet" id="neSheet"><img src="notes/' + esc(o.img) + '" alt=""><div id="neMarks"></div>' +
        (o.pin ? '<span class="ne-pin" style="left:' + o.pin.x * 100 + '%;top:' + o.pin.y * 100 + '%"></span>' : '') + '</div>' +
        '<div class="ne-legend"><span><i style="border-color:#1565c0"></i>нота</span><span><i style="border-color:#777;border-radius:2px"></i>паўза</span><span><i style="border-color:#e65100"></i>сумнеўны такт</span><span><i style="border-color:#2e7d32;background:rgba(46,125,50,.3)"></i>зменена</span>' + (o.pin ? '<span><i style="border-color:#d0021b;border-style:dashed"></i>месца з праўкі</span>' : '') + '</div>' +
        '<div class="ne-p" id="nePanel"></div>' +
        '<p class="ne-keys">Клавішы: ← → суседняя нота, ↑ ↓ на паўтон, Shift+↑ ↓ на актаву, 1–5 даўжыня (1/16 … цэлая), . кропка, T трыоль, P паўза, F фермата, Delete выдаліць, Прабел слухаць, Ctrl+Z адмяніць.</p></div>' +
        '<div class="ne-f"><span class="hint" id="neSum"></span><span class="grow"></span><button class="btn" data-n="undo">Адмяніць</button><button class="btn" data-n="reset">Скінуць усе змены</button><button class="btn primary" data-n="save">Захаваць</button></div>';
      draw();
      dlg.showModal();
      var s = ED.items[ED.sel]; if (s) setTimeout(function () { var m = dlg.querySelector('.ne-m.sel'); if (m) m.scrollIntoView({ block: 'center' }); }, 50);
    });
  }
  function draw() { mark(); panel(); btns(); }
  function mark() {
    var box = document.getElementById('neMarks'); if (!box) return;
    box.innerHTML = ED.items.map(function (it, i) {
      var e = it.o != null ? ED.orig[it.o] : null, chg = !e || e[0] !== it.midi || Math.abs(e[1] - it.d) > 1e-4 || (e[5] || 0) !== it.f;
      var c = 'ne-m' + (it.midi < 0 ? ' rest' : '') + ((it.f & 4) ? ' doubt' : '') + (chg ? ' chg' : '') + (i === ED.sel ? ' sel' : '') + (i === ED.cur ? ' cur' : '');
      return '<button type="button" class="' + c + '" data-i="' + i + '" style="left:' + it.x * 100 + '%;top:' + it.y * 100 + '%" title="' + esc(noteName(it.midi) + ', ' + durName(it.d)) + '"></button>';
    }).join('');
    document.getElementById('neSheet').classList.toggle('adding', ED.adding);
  }
  function panel() {
    var p = document.getElementById('nePanel'), it = ED.items[ED.sel];
    var add = '<button class="btn" data-n="add" aria-pressed="' + ED.adding + '">＋ Дадаць ноту</button>';
    if (ED.adding) { p.innerHTML = '<b>Націсніце на скане, дзе стаіць новая нота</b>' + add; return; }
    if (!it) { p.innerHTML = '<b>Выберыце ноту на скане</b>' + add; return; }
    var bo = baseOf(it.d), e = it.o != null ? ED.orig[it.o] : null;
    p.innerHTML = '<b>' + (ED.sel + 1) + '. ' + esc(noteName(it.midi)) + ' · ' + esc(durName(it.d)) + '</b>' +
      (e && (e[0] !== it.midi || Math.abs(e[1] - it.d) > 1e-4) ? '<span class="hint" style="margin:0">было: ' + esc(noteName(e[0]) + ', ' + durName(e[1])) + '</span>' : it.o == null ? '<span class="hint" style="margin:0">новая</span>' : '') +
      '<span class="grp"><span>вышыня</span><button class="btn" data-n="up">▲</button><button class="btn" data-n="down">▼</button><button class="btn" data-n="oup">акт. ▲</button><button class="btn" data-n="odown">акт. ▼</button></span>' +
      '<span class="grp"><span>даўжыня</span>' + DURS.map(function (d, k) { return '<button class="btn" data-n="dur" data-v="' + d[0] + '" aria-pressed="' + (Math.abs(bo[0] - d[0]) < 1e-3) + '" title="клавіша ' + (k + 1) + '">' + d[1] + '</button>'; }).join('') +
      '<button class="btn" data-n="dot" aria-pressed="' + (bo[1] === 'dot') + '">кропка</button><button class="btn" data-n="tri" aria-pressed="' + (bo[1] === 'tri') + '">трыоль</button></span>' +
      '<span class="grp"><button class="btn" data-n="rest" aria-pressed="' + (it.midi < 0) + '">паўза</button><button class="btn" data-n="ferm" aria-pressed="' + !!(it.f & 2) + '">фермата</button>' +
      ((it.f & 4) ? '<button class="btn" data-n="okbar" title="зняць пазнаку «сумнеўны такт» з нот гэтага такта">такт правераны</button>' : '') +
      '<button class="btn" data-n="del">Выдаліць</button>' + add + '</span>';
  }
  function btns() {
    if (!ED) return;
    var c = changes(), s = document.getElementById('neSum'); if (!s) return;
    s.textContent = c.n ? 'Змены: ' + summary(c) : 'Змен няма';
    dlg.querySelector('[data-n=save]').disabled = !c.n && !(ED.o.start && ED.o.start.ev);
    dlg.querySelector('[data-n=undo]').disabled = !ED.undo.length;
    var pl = dlg.querySelector('[data-n=play]'); if (pl) pl.textContent = FP && FP.isPlaying() ? '■ Спыніць' : '▶ Праслухаць';
  }
  function snap() { ED.undo.push(JSON.stringify(ED.items)); if (ED.undo.length > 200) ED.undo.shift(); }
  function edit(fn, listen) {
    var it = ED.items[ED.sel]; if (!it) return;
    snap(); fn(it); draw(); if (listen) sound(ED.sel);
  }
  function setDur(base, kind) {
    edit(function (it) { var b = baseOf(it.d); base = base || b[0]; kind = kind == null ? b[1] : (b[1] === kind ? '' : kind); it.d = base * (kind === 'dot' ? 1.5 : kind === 'tri' ? 2 / 3 : 1); }, true);
  }
  function act(n, el) {
    var it = ED.items[ED.sel];
    if (n === 'close') { if (changes().n && !confirm('Закрыць без захавання?')) return; dlg.close(); return; }
    if (n === 'play') { if (FP && FP.isPlaying()) stop(); else play(0); return; }
    if (n === 'playsel') { play(ED.sel >= 0 ? ED.sel : 0); return; }
    if (n === 'add') { ED.adding = !ED.adding; draw(); return; }
    if (n === 'undo') { if (ED.undo.length) { ED.items = JSON.parse(ED.undo.pop()); ED.sel = Math.min(ED.sel, ED.items.length - 1); draw(); } return; }
    if (n === 'reset') { if (!confirm('Вярнуць ноты, як яны ёсць на сайце?')) return; snap(); ED.items = itemsOf(ED.orig, ED.orig); draw(); return; }
    if (n === 'save') return save(el);
    if (!it) return;
    if (n === 'up' || n === 'down' || n === 'oup' || n === 'odown') edit(function (x) { if (x.midi < 0) return; x.midi += { up: 1, down: -1, oup: 12, odown: -12 }[n]; }, true);
    else if (n === 'dur') setDur(+el.getAttribute('data-v'), null);
    else if (n === 'dot') setDur(0, 'dot');
    else if (n === 'tri') setDur(0, 'tri');
    else if (n === 'rest') edit(function (x) { if (x.midi < 0) x.midi = x.prev || (x.o != null && ED.orig[x.o][0] >= 0 ? ED.orig[x.o][0] : 67); else { x.prev = x.midi; x.midi = -1; } }, true);
    else if (n === 'ferm') edit(function (x) { x.f ^= 2; });
    else if (n === 'okbar') {
      snap();
      for (var i = ED.sel; i >= 0 && (ED.items[i].f & 4) && ED.items[i].s === it.s; i--) ED.items[i].f &= ~4;
      for (i = ED.sel + 1; i < ED.items.length && (ED.items[i].f & 4) && ED.items[i].s === it.s; i++) ED.items[i].f &= ~4;
      draw();
    }
    else if (n === 'del') { snap(); ED.items.splice(ED.sel, 1); ED.sel = Math.min(ED.sel, ED.items.length - 1); draw(); }
  }
  function onClick(e) {
    if (e.target === dlg) return;
    var m = e.target.closest('.ne-m');
    if (m && !ED.adding) { ED.sel = +m.getAttribute('data-i'); draw(); sound(ED.sel); return; }
    var sh = e.target.closest('#neSheet');
    if (sh) {
      var r = sh.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      if (ED.adding) { snap(); addAt(x, y); return; }
      var best = -1, bd = 1e9;
      ED.items.forEach(function (it, i) { var d = Math.abs(it.x - x) + Math.abs(it.y - y) * .5; if (d < bd) { bd = d; best = i; } });
      if (best >= 0) { ED.sel = best; draw(); sound(best); }
      return;
    }
    var b = e.target.closest('[data-n]'); if (b) act(b.getAttribute('data-n'), b);
  }
  function onKey(e) {
    if (e.target.matches('input, textarea')) return;
    var k = e.key, n = null;
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') n = 'undo';
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { ED.sel = Math.max(0, Math.min(ED.items.length - 1, ED.sel + (k === 'ArrowLeft' ? -1 : 1))); draw(); sound(ED.sel); e.preventDefault(); return; }
    else if (k === 'ArrowUp') n = e.shiftKey ? 'oup' : 'up';
    else if (k === 'ArrowDown') n = e.shiftKey ? 'odown' : 'down';
    else if (k === 'Delete' || k === 'Backspace') n = 'del';
    else if (k === ' ') n = FP && FP.isPlaying() ? 'play' : 'playsel';
    else if (k === '.') n = 'dot';
    else if (/^[1-5]$/.test(k)) { setDur(DURS[+k - 1][0], null); e.preventDefault(); return; }
    else if (k === 't' || k === 'T') n = 'tri';
    else if (k === 'p' || k === 'P' || k === 'з' || k === 'З') n = 'rest';
    else if (k === 'f' || k === 'F' || k === 'а' || k === 'А') n = 'ferm';
    if (!n) return;
    e.preventDefault(); act(n);
  }
  function save(btn) {
    var c = changes(), ev = toEv(ED.items), seq = toSeq(ED.items, ED.seq);
    var payload = { img: ED.o.img, song_id: ED.o.song_id, section: ED.o.section, hash: ED.hash, ev: ev, seq: seq, from_id: ED.o.from_id || null, summary: c.n ? summary(c) : 'без змен' };
    btn.disabled = true; stop();
    return Promise.resolve(ED.o.save(payload)).then(function (id) {
      ED.undo = []; ED.o.start = null; dlg.close();
      if (ED.o.onSaved) ED.o.onSaved(id);
    }).catch(function (err) { btn.disabled = false; alert(err.message); });
  }

  global.NotesEditor = { open: open, hash: hash, _toSeq: toSeq };
})(window);
