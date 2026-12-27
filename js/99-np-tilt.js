/* =========================================================
   99-np-tilt.js ― 再生画面の「傾けて縦横切り替え」（スマホ版 v8.25.15）
   ・スマホ本体の「画面の自動回転」がオフでも、再生画面を開いている間は、端末を横に倒すと横向き・縦に戻すと縦向きの並びにする。
     全画面にしないので、ブラウザの注意文（全画面の終わり方）は出ない
   ・しくみ：Android の Chrome は全画面のときしか画面の向きを固定できない（screen.orientation.lock）。そこで画面の向きは縦のまま、
     body ごと 90° 回して見せる（メニュー・ダイアログ・お知らせも body の中なので一緒に回る）
       CSS の条件：@media の幅と高さ・縦横を入れ替える（00-view-mode.js の _vm.swap）→ 71 の「再生画面の横向き」の並びがそのまま当たる
       CSS の長さ：vw と vh、safe-area の上下左右、touch-action の pan-x と pan-y を入れ替える
       JS の座標：clientX/Y・getBoundingClientRect・innerWidth/Height・elementFromPoint を、回したあとの座標で返す（回している間だけ）
   ・傾きは 90-np-fullscreen.js のセンサーと同じ判定（_npfsWant）。同じ向きが 0.9 秒続いたら切り替える
     （自動回転がオンの端末では、本体が先に回るので、こちらは働かない）
   ・全画面の間は今までどおり 90 が向きを固定する（こちらは戻しておく）。再生画面を閉じたら必ず元に戻す
   ・時計・電池の帯はスマホ本体のものなので回らない。保存するものは無い
   ========================================================= */

var NPTILT_HOLD_MS = 900;
var npTilt = { dir: 0, cand: null, since: 0, scrollY: 0, css: null, undo: null };   // dir：0＝縦、1＝左に倒した（90°）、-1＝右に倒した（-90°）

function _npTiltCanUse() {
  try {
    if (typeof np === 'undefined' || !np.open || _npfsElement() || document.hidden) return false;
    if (!window.matchMedia || !matchMedia('(pointer: coarse)').matches) return false;
    var o = window.screen && screen.orientation;
    return !!o && o.type === 'portrait-primary' && !(o.angle % 360);   // 本体の画面が縦のときだけ（自動回転で横になっていたら何もしない）
  } catch (e) { return false; }
}
// 90 のセンサーから。want：'portrait-primary' / 'landscape-primary' / 'landscape-secondary' / ''（判断しない）
function npTiltFeed(want) {
  if (!_npTiltCanUse()) { if (npTilt.dir) npTiltSet(0); npTilt.cand = null; return; }
  if (!want) { npTilt.cand = null; return; }
  var d = want === 'landscape-primary' ? 1 : want === 'landscape-secondary' ? -1 : 0;
  if (d === npTilt.dir) { npTilt.cand = null; return; }
  var now = Date.now();
  if (d !== npTilt.cand) { npTilt.cand = d; npTilt.since = now; return; }
  if (now - npTilt.since < NPTILT_HOLD_MS) return;
  npTilt.cand = null;
  npTiltSet(d);
}

/* ---------- CSS の長さなど ---------- */
var NPTILT_ENV = {
  '1': { left: 'top', top: 'right', right: 'bottom', bottom: 'left' },
  '-1': { left: 'bottom', bottom: 'right', right: 'top', top: 'left' }
};
function _npTiltCssText(s, dir) {
  return s.replace(/([\d.]+(?:d|s|l)?)v(w|h)\b/g, function (m, n, a) { return n + 'v' + (a === 'w' ? 'h' : 'w'); })
    .replace(/safe-area-inset-(left|top|right|bottom)/g, function (m, k) { return 'safe-area-inset-' + NPTILT_ENV[dir][k]; })
    .replace(/(touch-action\s*:\s*)pan-(x|y)\b/g, function (m, p, a) { return p + 'pan-' + (a === 'x' ? 'y' : 'x'); });
}
function _npTiltCss(dir) {
  if (!npTilt.css) {
    npTilt.css = [];
    var walk = function (rules) {
      for (var i = 0; i < rules.length; i++) {
        var r = rules[i];
        if (r.style && r.selectorText && /[\d.](?:d|s|l)?v[wh]\b|safe-area-inset|touch-action\s*:\s*pan-/.test(r.style.cssText)) npTilt.css.push({ st: r.style, orig: r.style.cssText });
        if (r.cssRules && r.cssRules.length) walk(r.cssRules);
      }
    };
    for (var i = 0; i < document.styleSheets.length; i++) {
      var rules = null;
      try { rules = document.styleSheets[i].cssRules; } catch (e) { rules = null; }   // 別のサイトの CSS は読めない
      if (rules) walk(rules);
    }
  }
  npTilt.css.forEach(function (it) { it.st.cssText = dir ? _npTiltCssText(it.orig, dir) : it.orig; });
}

/* ---------- JS の座標（回している間だけ差し替える） ---------- */
function _npTiltPatch() {
  if (npTilt.undo) return;
  var undo = [];
  var put = function (obj, key, make) {
    var d = Object.getOwnPropertyDescriptor(obj, key);
    if (!d || !d.configurable) return null;
    Object.defineProperty(obj, key, make(d));
    undo.push(function () { Object.defineProperty(obj, key, d); });
    return d;
  };
  var dW = Object.getOwnPropertyDescriptor(window, 'innerWidth'), dH = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  var W = function () { return dW.get.call(window); }, H = function () { return dH.get.call(window); };
  npTilt.rawW = W; npTilt.rawH = H;
  var getter = function (g) { return function (d) { return { configurable: true, enumerable: d.enumerable, get: g, set: d.set }; }; };
  put(window, 'innerWidth', getter(H));
  put(window, 'innerHeight', getter(W));
  [window.MouseEvent, window.Touch].forEach(function (C) {
    if (!C) return;
    var p = C.prototype, dx = Object.getOwnPropertyDescriptor(p, 'clientX'), dy = Object.getOwnPropertyDescriptor(p, 'clientY');
    if (!dx || !dy) return;
    put(p, 'clientX', getter(function () { var y = dy.get.call(this); return npTilt.dir > 0 ? y : H() - y; }));
    put(p, 'clientY', getter(function () { var x = dx.get.call(this); return npTilt.dir > 0 ? W() - x : x; }));
  });
  put(Element.prototype, 'getBoundingClientRect', function (d) {
    return { configurable: true, enumerable: d.enumerable, writable: true, value: function () {
      var r = d.value.call(this);
      return npTilt.dir > 0 ? new DOMRect(r.top, W() - r.right, r.height, r.width) : new DOMRect(H() - r.bottom, r.left, r.height, r.width);
    } };
  });
  put(Document.prototype, 'elementFromPoint', function (d) {
    return { configurable: true, enumerable: d.enumerable, writable: true, value: function (x, y) {
      return npTilt.dir > 0 ? d.value.call(this, W() - y, x) : d.value.call(this, y, H() - x);
    } };
  });
  npTilt.undo = function () { undo.reverse().forEach(function (f) { f(); }); };
}
function _npTiltUnpatch() { if (npTilt.undo) { npTilt.undo(); npTilt.undo = null; } }

/* ---------- 回す・戻す ---------- */
function _npTiltPlace() {
  var b = document.body.style, W = npTilt.rawW(), H = npTilt.rawH();
  b.width = H + 'px'; b.height = W + 'px';
  b.transform = npTilt.dir > 0 ? 'translateX(' + W + 'px) rotate(90deg)' : 'translateY(' + H + 'px) rotate(-90deg)';
}
function npTiltSet(dir) {
  var was = npTilt.dir;
  if (dir === was) return;
  if (!was) npTilt.scrollY = window.scrollY;
  npTilt.dir = dir;
  if (dir) { _npTiltPatch(); _npTiltPlace(); }
  else { _npTiltUnpatch(); ['width', 'height', 'transform'].forEach(function (k) { document.body.style[k] = ''; }); }
  document.documentElement.classList.toggle('np-tilt', !!dir);
  _vm.swap = !!dir;
  _npTiltCss(dir);
  applyViewMode();
  if (!dir) window.scrollTo({ top: npTilt.scrollY, behavior: 'instant' });   // 下の一覧の位置を元に戻す
  if (typeof npLandBind === 'function') npLandBind();
  if (typeof npOneSync === 'function') npOneSync();
  if (typeof npLandRelayout === 'function') npLandRelayout();
  window.dispatchEvent(new Event('resize'));
}
// 本体の画面の大きさ・向きが変わったとき
window.addEventListener('resize', function () {
  if (!npTilt.dir) return;
  if (!_npTiltCanUse() && !document.hidden) { npTiltSet(0); return; }
  _npTiltPlace();
}, true);
if (window.screen && screen.orientation && screen.orientation.addEventListener) {
  screen.orientation.addEventListener('change', function () { if (npTilt.dir && !_npTiltCanUse()) npTiltSet(0); });
}

/* ---------- シークバー・音量バーなど（input type=range） ----------
   ブラウザのバーは「画面の縦の動き」をスクロールとみなして途中で止まるので、回している間は自分で値を入れる */
(function () {
  var cur = null;   // 動かしているバー { el, id }
  var bar = function (ev) { var t = ev.target; return npTilt.dir && t && t.matches && t.matches('input[type="range"]') && !t.disabled ? t : null; };
  var setAt = function (el, x) {
    var r = el.getBoundingClientRect(), th = Math.min(18, r.width / 2), k = Math.min(1, Math.max(0, (x - r.left - th / 2) / ((r.width - th) || 1)));
    var lo = el.min === '' ? 0 : +el.min, hi = el.max === '' ? 100 : +el.max, was = el.value;
    el.value = lo + (hi - lo) * k;   // step への丸めはブラウザがする
    if (el.value !== was) el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  document.addEventListener('touchstart', function (ev) { if (bar(ev)) ev.preventDefault(); }, { capture: true, passive: false });   // ブラウザのバーの動きを止める
  document.addEventListener('pointerdown', function (ev) {
    var el = bar(ev);
    if (!el || !ev.isPrimary || ev.pointerType === 'mouse') return;
    cur = { el: el, id: ev.pointerId };
    setAt(el, ev.clientX);
  }, true);
  document.addEventListener('pointermove', function (ev) { if (cur && cur.id === ev.pointerId) setAt(cur.el, ev.clientX); }, true);
  var end = function (ev) {
    if (!cur || cur.id !== ev.pointerId) return;
    var c = cur; cur = null;
    c.el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  document.addEventListener('pointerup', end, true);
  document.addEventListener('pointercancel', end, true);
})();

/* ---------- 今までの処理につなぐ ---------- */
(function () {
  var touch = function () { try { return !!(window.matchMedia && matchMedia('(pointer: coarse)').matches); } catch (e) { return false; } };
  var start = function () { if (typeof np !== 'undefined' && np.open && !document.hidden && touch()) _npfsStartSensor(); };
  var o = window.openNowPlaying;
  if (typeof o === 'function') window.openNowPlaying = function () {
    var r = o.apply(this, arguments);
    try { start(); } catch (e) { console.warn(e); }
    return r;
  };
  var h = window._npHide;
  if (typeof h === 'function') window._npHide = function () {
    try { npTiltSet(0); _npfsStopSensor(); npTilt.cand = null; } catch (e) { console.warn(e); }
    return h.apply(this, arguments);
  };
  // 全画面に入る前に戻しておく。全画面が終わったら、また傾きを見る
  var en = window.npFsEnter;
  if (typeof en === 'function') window.npFsEnter = function () {
    try { npTiltSet(0); } catch (e) { console.warn(e); }
    return en.apply(this, arguments);
  };
  var c = window._npfsCleanup;
  if (typeof c === 'function') window._npfsCleanup = function () {
    var r = c.apply(this, arguments);
    try { start(); } catch (e) { console.warn(e); }
    return r;
  };
  document.addEventListener('visibilitychange', start);
})();
