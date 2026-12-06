/* =========================================================
   98-shuffle-wall.js ― 「shuffle」画面（スマホ版 v8.25.11。PC 版 v8.7.102 の 95-shuffle-wall.js をスマホ向けにしたもの）
   ・アルバムのジャケットのタイルを画面いっぱいに並べ、少しずつ入れ替えていく（ジャケットの壁）
       入れ替わり方：① くるっと裏返って別のアルバムになる ② 2枚のタイルが場所を入れ替わる
       並ぶアルバムは毎回ばらばら（非表示のアルバムは出さない。ジャケットの有るアルバムを先に使う）
   ・タイルを押す：そのアルバムを再生。右クリック：アルバムの右クリックメニュー。マウスを乗せたタイルは入れ替えない
     スマホ（指で操作する画面）：1回タップで選ぶ（名前と再生ボタンが出て、そのタイルは入れ替えない）→ もう1回タップで再生。長押しでアルバムのメニュー
   ・高さは、再生バー・下部メニューバーの上までぴったりに並べる
   ・見出し：全曲シャッフル再生・並べ直す・止める／動かす・速さ・タイルの大きさ（速さ・大きさは musicManager_ui に保存）
   ・この画面を開いている間だけ動く（ほかの画面・ブラウザのタブが隠れているときは止める）
   ========================================================= */

PAGES.shuffle = 'shuffle';
PAGE_RENDERERS.shuffle = renderShuffleWall;

var SHW_SPEEDS = [['slow', 'ゆっくり', 2600], ['normal', 'ふつう', 1400], ['fast', 'はやい', 650]];
var SHW_SIZES = [['s', '小', 104], ['m', '中', 148], ['l', '大', 210]];
var SHW_SIZES_PHONE = { s: 72, m: 98, l: 136 };   // スマホ幅（760px 以下）のタイルの大きさ
function _shwTouch() { return !!(window.matchMedia && matchMedia('(hover: none)').matches); }
var SHW_GAP = 8;
var shw = { timer: 0, pool: [], pi: 0, tiles: [], shown: new Set(), paused: false, gen: 0, tick: 0, layoutKey: '' };

function _shwShuffle(arr) {
  for (var i = arr.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var x = arr[i]; arr[i] = arr[j]; arr[j] = x; }
  return arr;
}
function _shwOpt(list, key, def) { var v = ui[key] || def; for (var i = 0; i < list.length; i++) if (list[i][0] === v) return list[i]; return list[1] || list[0]; }
function _shwHue(s) { var h = 0; s = String(s || ''); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }

/* ---------- アルバムの順番待ち ---------- */
function _shwAlbums() {
  var hs = typeof hiddenAlbumKeys === 'function' ? hiddenAlbumKeys() : null;
  return buildAlbums().filter(function (a) { return a.tracks.length && !(hs && hs.has(a.key)); });
}
// 次に出すアルバム（今出ていないもの）とジャケット。ジャケットの無いアルバムは、ほかが足りないときだけ使う
async function _shwNext(gen, allowNoArt) {
  var tries = 0, fallback = null;
  while (tries++ < 40) {
    if (gen !== shw.gen) return null;
    if (shw.pi >= shw.pool.length) { shw.pool = _shwShuffle(shw.pool.slice()); shw.pi = 0; }
    var a = shw.pool[shw.pi++];
    if (!a || shw.shown.has(a.key)) { if (shw.pool.length <= shw.shown.size) return null; continue; }
    var m = null;
    try { m = await artLoadForTrack(a.cover); } catch (e) { m = null; }
    if (gen !== shw.gen) return null;
    if (shw.shown.has(a.key)) continue;
    if (m && m.url) return { a: a, url: m.url };
    if (!fallback) fallback = { a: a, url: null };
    if (allowNoArt) return fallback;
  }
  return fallback;
}
function _shwFaceHtml(x) {
  if (!x) return '';
  if (x.url) return '<img src="' + x.url + '" alt="" decoding="async" draggable="false">';
  return '<span class="shw-noart" style="--h:' + _shwHue(x.a.name) + '">' + ICONS.album + '<span>' + escapeHtml(x.a.name) + '</span></span>';
}
function _shwInfoHtml(a) {
  return '<span class="shw-info"><span class="shw-name">' + escapeHtml(a.name) + '</span><span class="shw-artist">' + escapeHtml(a.artist || '') + '</span></span>' +
    '<span class="shw-play" aria-hidden="true">' + ICONS.play + '</span>';
}

/* ---------- 描画 ---------- */
function renderShuffleWall(force) {
  var body = document.getElementById('shw-body'), countEl = document.getElementById('shw-count');
  _shwRenderTools();
  if (!shw.audioBound && player && player.audio) {   // 再生が始まったら、再生中のアルバムの印を付け直す
    shw.audioBound = true;
    player.audio.addEventListener('play', function () { if (currentPage === 'shuffle') _shwMarkPlaying(); });
  }
  // 同じライブラリのまま描き直しを頼まれたとき（ほかの画面から戻った・曲の再生など）は、並びを保って動かし直すだけ
  var rev = library.tracks.length + ':' + (library.metaRev || 0) + ':' + (isConnected() ? 1 : 0) + ':' + (library.scanned ? 1 : 0);
  if (force !== true && shw.rev === rev && document.getElementById('shw-wall') && shw.tiles.length) {
    _shwMarkPlaying();
    _shwLayout(false);
    if (!shw.timer) _shwStart();
    return;
  }
  shw.rev = rev;
  shw.gen++;
  _shwStop();
  if (!isConnected()) { body.innerHTML = welcomeCardHtml(); countEl.textContent = ''; return; }
  if (!library.scanned) { body.innerHTML = '<div class="empty-msg">音楽フォルダを読み込んでいます…</div>'; return; }
  var albums = _shwAlbums();
  countEl.textContent = albums.length + '枚';
  if (!albums.length) { body.innerHTML = '<div class="empty-msg">アルバムがありません。</div>'; return; }
  body.innerHTML = '<div class="shw-wall" id="shw-wall"></div>';
  shw.pool = _shwShuffle(albums.slice()); shw.pi = 0; shw.shown = new Set(); shw.tiles = []; shw.tick = 0;
  _shwLayout(true);
}
// 画面の大きさから、並べる数を決めてタイルを作る
function _shwLayout(force) {
  var wall = document.getElementById('shw-wall');
  if (!wall || currentPage !== 'shuffle') return;
  // 下に固定されている物（再生バー・下部メニューバー）のいちばん上まで
  var bottom = window.innerHeight;
  ['player-bar', 'bottom-nav'].forEach(function (id) {
    var el = document.getElementById(id);
    if (!el || !el.offsetHeight || getComputedStyle(el).display === 'none') return;
    var r = el.getBoundingClientRect();
    if (r.top > window.innerHeight * 0.4 && r.top < bottom) bottom = r.top;
  });
  var top = wall.getBoundingClientRect().top + window.scrollY;
  var H = Math.max(200, bottom - top - 10);
  var W = wall.clientWidth;
  var so = _shwOpt(SHW_SIZES, 'shwSize', 'm');
  var size = window.innerWidth <= 760 ? SHW_SIZES_PHONE[so[0]] : so[2];
  var gap = window.innerWidth <= 760 ? 5 : SHW_GAP;
  var cols = Math.max(2, Math.round((W + gap) / (size + gap)));
  var cell = (W - gap * (cols - 1)) / cols;
  var rows = Math.max(1, Math.round((H + gap) / (cell + gap)));
  var rowH = (H - gap * (rows - 1)) / rows;   // 画面の高さぴったりに並べる（正方形から少しずれるときは、ジャケットの端を少し切る）
  var key = cols + 'x' + rows + 'x' + Math.round(rowH);
  if (!force && key === shw.layoutKey) return;
  shw.layoutKey = key;
  shw.gen++;
  _shwStop();
  wall.style.gridTemplateColumns = 'repeat(' + cols + ', 1fr)';
  wall.style.gridAutoRows = rowH + 'px';
  wall.style.gap = gap + 'px';
  var n = Math.min(cols * rows, shw.pool.length);
  // 今出ているタイルは、入る分だけ残す
  var keep = shw.tiles.slice(0, n);
  shw.tiles.slice(n).forEach(function (t) { shw.shown.delete(t.a.key); });
  shw.tiles = keep;
  wall.innerHTML = '';
  keep.forEach(function (t) { wall.appendChild(t.el); });
  var gen = shw.gen;
  (async function fill() {
    var allowNoArt = false;
    while (shw.tiles.length < n && gen === shw.gen) {
      var x = await _shwNext(gen, allowNoArt);
      if (gen !== shw.gen) return;
      if (!x) { if (allowNoArt) break; allowNoArt = true; continue; }
      if (!x.url && !allowNoArt) { allowNoArt = true; }
      var t = _shwMakeTile(x);
      shw.tiles.push(t);
      wall.appendChild(t.el);
      requestAnimationFrame(function (el) { return function () { el.classList.add('is-in'); }; }(t.el));
    }
    _shwMarkPlaying();
    _shwStart();
  })();
}
function _shwMakeTile(x) {
  var el = document.createElement('button');
  el.type = 'button';
  el.className = 'shw-tile' + (Math.random() < 0.5 ? ' shw-ax-x' : '');
  el.innerHTML = '<span class="shw-card"><span class="shw-face shw-f0">' + _shwFaceHtml(x) + '</span><span class="shw-face shw-f1"></span></span>' + _shwInfoHtml(x.a);
  el.title = x.a.name + (x.a.artist ? ' ／ ' + x.a.artist : '') + '（押すと再生）';
  var t = { el: el, a: x.a, side: 0, deg: 0 };
  el._shw = t;
  shw.shown.add(x.a.key);
  return t;
}

/* ---------- 入れ替え ---------- */
function _shwStart() {
  _shwStop();
  if (shw.paused || currentPage !== 'shuffle' || document.hidden) return;
  var ms = _shwOpt(SHW_SPEEDS, 'shwSpeed', 'normal')[2];
  var gen = shw.gen;
  var step = function () {
    if (gen !== shw.gen) return;
    if (currentPage !== 'shuffle' || !document.getElementById('shw-wall')) { _shwStop(); return; }
    shw.tick++;
    var r = Math.random();
    if (shw.tiles.length >= 4 && r < 0.28) _shwSwap(); else _shwFlip(gen);
    if (shw.tick % 4 === 0) _shwMarkPlaying();
    shw.timer = setTimeout(step, ms * (0.7 + Math.random() * 0.6));
  };
  shw.timer = setTimeout(step, Math.min(ms, 900));
}
function _shwStop() { if (shw.timer) clearTimeout(shw.timer); shw.timer = 0; }
function _shwPickTile(exclude) {
  var cand = shw.tiles.filter(function (t) { return !t.busy && t !== exclude && !t.el.classList.contains('is-sel') && (_shwTouch() || !t.el.matches(':hover')) && !t.el.matches(':focus-visible'); });
  return cand.length ? cand[Math.floor(Math.random() * cand.length)] : null;
}
// ① 裏返って別のアルバムになる
async function _shwFlip(gen) {
  if (shw.shown.size >= shw.pool.length) { _shwSwap(); return; }   // 全部出ているときは場所の入れ替えだけ
  var t = _shwPickTile();
  if (!t) return;
  t.busy = true;
  var x = await _shwNext(gen, false);
  if (gen !== shw.gen || !x) { t.busy = false; return; }
  shw.shown.add(x.a.key);
  var hidden = t.el.querySelector(t.side ? '.shw-f0' : '.shw-f1');
  hidden.innerHTML = _shwFaceHtml(x);
  var img = hidden.querySelector('img');
  if (img && img.decode) { try { await img.decode(); } catch (e) { /* そのまま */ } }
  if (gen !== shw.gen) return;
  var old = t.a;
  t.deg += 180; t.side = 1 - t.side; t.a = x.a;
  t.el.querySelector('.shw-card').style.transform = (t.el.classList.contains('shw-ax-x') ? 'rotateX(' : 'rotateY(') + t.deg + 'deg)';
  t.el.title = x.a.name + (x.a.artist ? ' ／ ' + x.a.artist : '') + '（押すと再生）';
  var info = t.el.querySelector('.shw-info'); if (info) info.outerHTML = _shwInfoHtml(x.a).replace(/<span class="shw-play"[\s\S]*$/, '');
  setTimeout(function () {
    shw.shown.delete(old.key);
    t.busy = false;
    _shwMarkPlaying();
  }, 900);
}
// ② 2枚のタイルが場所を入れ替わる（FLIP：入れ替えたあと、元の場所から動いて見せる）
function _shwSwap() {
  var a = _shwPickTile(); if (!a) return;
  var b = _shwPickTile(a); if (!b) return;
  var wall = document.getElementById('shw-wall'); if (!wall) return;
  a.busy = b.busy = true;
  var ra = a.el.getBoundingClientRect(), rb = b.el.getBoundingClientRect();
  var na = a.el.nextSibling;
  if (na === b.el) wall.insertBefore(b.el, a.el);
  else { wall.insertBefore(a.el, b.el); wall.insertBefore(b.el, na); }
  [[a, ra], [b, rb]].forEach(function (p) {
    var el = p[0].el, r0 = p[1], r1 = el.getBoundingClientRect();
    el.style.transition = 'none';
    el.style.transform = 'translate(' + (r0.left - r1.left) + 'px,' + (r0.top - r1.top) + 'px)';
    el.classList.add('is-moving');
  });
  requestAnimationFrame(function () {
    requestAnimationFrame(function () {
      [a, b].forEach(function (t) { t.el.style.transition = ''; t.el.style.transform = ''; });
      setTimeout(function () { [a, b].forEach(function (t) { t.el.classList.remove('is-moving'); t.busy = false; }); }, 850);
    });
  });
  var i = shw.tiles.indexOf(a), j = shw.tiles.indexOf(b);
  if (i >= 0 && j >= 0) { shw.tiles[i] = b; shw.tiles[j] = a; }
}
// 再生中の曲のアルバムのタイルに印
function _shwMarkPlaying() {
  var p = player && player.currentPath, t = p ? library.byPath[p] : null, key = t ? albumKeyOf(t) : '';
  shw.tiles.forEach(function (x) { x.el.classList.toggle('is-playing', !!key && x.a.key === key); });
}

/* ---------- 見出しのボタン ---------- */
function _shwRenderTools() {
  var sp = _shwOpt(SHW_SPEEDS, 'shwSpeed', 'normal')[0], sz = _shwOpt(SHW_SIZES, 'shwSize', 'm')[0];
  document.getElementById('shw-speed').innerHTML = SHW_SPEEDS.map(function (o) { return '<button class="tab-btn' + (o[0] === sp ? ' active' : '') + '" data-shw-speed="' + o[0] + '">' + o[1] + '</button>'; }).join('');
  document.getElementById('shw-size').innerHTML = SHW_SIZES.map(function (o) { return '<button class="tab-btn' + (o[0] === sz ? ' active' : '') + '" data-shw-size="' + o[0] + '">' + o[1] + '</button>'; }).join('');
  var pb = document.getElementById('shw-pause');
  pb.innerHTML = (shw.paused ? ICONS.play + '<span class="shw-btn-label">動かす</span>' : ICONS.pause + '<span class="shw-btn-label">止める</span>');
  pb.title = shw.paused ? 'タイルの入れ替えを動かす' : 'タイルの入れ替えを止める';
  pb.setAttribute('aria-pressed', shw.paused);
}
function shuffleWallPlayAll() {
  var paths = _shwShuffle(library.tracks.filter(function (t) {
    var hs = typeof hiddenAlbumKeys === 'function' ? hiddenAlbumKeys() : null;
    return !(hs && hs.has(albumKeyOf(t)));
  }).map(function (t) { return t.path; }));
  if (!paths.length) { showToast('曲がありません。'); return; }
  playQueue(paths, 0, 'shuffle（全曲をばらばらに）');
}
(function initShuffleWall() {
  var page = document.getElementById('page-shuffle');
  if (!page) return;
  page.addEventListener('click', function (ev) {
    var b;
    if ((b = ev.target.closest('[data-shw-speed]'))) { ui.shwSpeed = b.getAttribute('data-shw-speed'); saveUi(); _shwRenderTools(); _shwStart(); return; }
    if ((b = ev.target.closest('[data-shw-size]'))) { ui.shwSize = b.getAttribute('data-shw-size'); saveUi(); _shwRenderTools(); _shwLayout(true); return; }
    if (ev.target.closest('#shw-pause')) { shw.paused = !shw.paused; _shwRenderTools(); if (shw.paused) _shwStop(); else _shwStart(); return; }
    if (ev.target.closest('#shw-reshuffle')) { renderShuffleWall(true); return; }
    if (ev.target.closest('#shw-playall')) { shuffleWallPlayAll(); return; }
    var tile = ev.target.closest('.shw-tile');
    // 指で操作する画面：1回目のタップは選ぶだけ（名前と再生ボタンを出す）。選んでいるタイルをもう1回タップで再生
    if (tile && tile._shw && _shwTouch() && !tile.classList.contains('is-sel')) {
      page.querySelectorAll('.shw-tile.is-sel').forEach(function (x) { x.classList.remove('is-sel'); });
      tile.classList.add('is-sel');
      return;
    }
    if (tile && tile._shw) { tile.classList.remove('is-sel'); playAlbum(tile._shw.a, 0); setTimeout(_shwMarkPlaying, 300); return; }
    // タイルの外をタップしたら、選んでいたタイルを外す
    page.querySelectorAll('.shw-tile.is-sel').forEach(function (x) { x.classList.remove('is-sel'); });
  });
  page.addEventListener('contextmenu', function (ev) {
    var tile = ev.target.closest('.shw-tile');
    if (!tile || !tile._shw || typeof openAlbumContextMenu !== 'function') return;
    ev.preventDefault(); ev.stopPropagation();
    openAlbumContextMenu(tile._shw.a, ev.clientX, ev.clientY);
  }, true);
  var rz = 0;
  window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { if (currentPage === 'shuffle') _shwLayout(false); }, 250); });
  document.addEventListener('visibilitychange', function () {
    if (currentPage !== 'shuffle') return;
    if (document.hidden) _shwStop(); else _shwStart();
  });
})();
