/* 수업 리모컨 — 수신 코드
   수업 자료(HTML)에 아래 한 줄을 넣으면 폰으로 장면을 넘길 수 있다.
     <script src="(이 파일의 주소)" async></script>
   R 키, 또는 마우스를 움직이면 오른쪽 아래에 뜨는 "폰 리모컨" 단추 → QR 창 → 폰으로 찍기.
   폰에서 "다음/이전"을 누르면 이 페이지에 → / ← 키가 눌린 것처럼 전달한다.
   폰의 마우스 판을 문지르면 화면 안의 가상 마우스가 움직이고, 톡 치면 그 자리를 누른다.
   인터넷이 안 되면 이 파일 자체가 불러와지지 않으므로 자료는 평소처럼 키보드로 넘어간다. */
(function () {
  "use strict";
  if (window.__lessonRemote || window.top !== window) return;
  var self = document.currentScript;
  var BASE = self && self.src ? self.src.replace(/[^\/]*$/, "") : "";
  if (!BASE) return;

  var api = window.__lessonRemote = { url: "", connected: false };
  var KEY = "lessonRemote.";
  var db = "", room = "", owner = "";
  var es = null, cache = null, snapshot = false, lastF = null, lastB = null, lastC = 0;
  var px = null, py = null;                  // 폰이 마지막으로 보낸 마우스 자리(화면 기준 0~1)
  var mouse = { x: .5, y: .5, tx: .5, ty: .5, placed: false, shown: false, movedAt: -1e9, raf: 0, at: 0, over: null, hide: 0, el: null };
  var ready = null, state = "idle";          // idle | loading | ok | error
  var panelOpen = false, closeTimer = 0, tabTimer = 0;
  var hostBusy = false, hostDirty = false, resizeTimer = 0;
  var box, root, tab, panel;

  function sget(k) { try { return sessionStorage.getItem(KEY + k) || ""; } catch (e) { return ""; } }
  function sset(k, v) { try { sessionStorage.setItem(KEY + k, v); } catch (e) { /* 저장이 막혀 있어도 동작에는 지장 없다 */ } }

  function randomId(n) {
    var abc = "abcdefghijkmnpqrstuvwxyz23456789", a = new Uint8Array(n), s = "";
    crypto.getRandomValues(a);
    for (var i = 0; i < n; i++) s += abc[a[i] & 31];
    return s;
  }

  /* ── 준비: 설정(config.js)과 QR 그리는 부분(qrcode.js)을 같은 곳에서 불러온다 ── */
  function load(file) {
    return new Promise(function (ok, no) {
      var s = document.createElement("script");
      s.src = BASE + file;
      s.onload = function () { ok(); };
      s.onerror = function () { no(new Error(file)); };
      document.head.appendChild(s);
    });
  }
  function prepare() {
    if (!ready) {
      ready = Promise.all([load("config.js"), load("qrcode.js")]).then(function () {
        db = String((window.LESSON_REMOTE && window.LESSON_REMOTE.db) || "").replace(/\/+$/, "");
      });
      ready.catch(function () { ready = null; });
    }
    return ready;
  }

  /* ── 중계소와 주고받기 ── */
  function url(name) { return db + "/rooms/" + room + "/" + name + ".json"; }

  function connect() {
    if (es) es.close();
    cache = null;
    es = new EventSource(url("p"));           // p 아래에 폰마다 자기 칸이 있다
    es.addEventListener("put", function (e) { receive(e, false); });
    es.addEventListener("patch", function (e) { receive(e, true); });
    writeHost();
  }

  function receive(e, patch) {
    var m;
    try { m = JSON.parse(e.data); } catch (x) { return; }
    if (!m) return;
    var path = m.path || "/";
    cache = merge(cache, path, m.data, patch);
    var first = !snapshot;                     // 이 페이지를 연 뒤 처음 받는 것은 "지금까지의 기록"이다
    snapshot = true;
    onPhones(cache || {}, path.split("/").filter(Boolean)[0] || "", first);
  }

  /* 중계소가 보내는 "어느 자리를 무엇으로 바꿔라"를 그대로 반영한다 */
  function merge(top, path, data, patch) {
    var keys = path.split("/").filter(Boolean), k;
    if (!keys.length) {
      if (!patch) return data;
      top = top && typeof top === "object" ? top : {};
      for (k in data) top[k] = data[k];
      return top;
    }
    top = top && typeof top === "object" ? top : {};
    var o = top;
    for (var i = 0; i < keys.length - 1; i++) {
      if (!o[keys[i]] || typeof o[keys[i]] !== "object") o[keys[i]] = {};
      o = o[keys[i]];
    }
    var last = keys[keys.length - 1];
    if (patch) {
      o[last] = o[last] && typeof o[last] === "object" ? o[last] : {};
      for (k in data) o[last][k] = data[k];
    } else o[last] = data;
    return top;
  }

  /* 폰은 "다음을 지금까지 몇 번, 이전을 몇 번 눌렀는지"를 보낸다.
     지난번 숫자와의 차이만큼 넘기므로, 신호가 겹쳐 와도 누른 횟수가 빠지지 않는다.
     마우스는 화면 기준 자리(x, y: 0~1)와 누른 횟수(c)로 온다. */
  function onPhones(all, from, first) {
    var fresh = false;
    if (!owner) {                              // 처음 연결한 폰만 받는다. 다른 폰의 칸은 읽지 않는다.
      var id = from || Object.keys(all)[0];
      if (!id || !all[id]) return;
      owner = id; sset("owner", owner);
      lastF = 0; lastB = 0;
      fresh = true;
      connected();
    }
    var rec = all[owner] || {};
    var f = +rec.f || 0, b = +rec.b || 0, c = +rec.c || 0;
    var hasXY = typeof rec.x === "number" && typeof rec.y === "number";
    if (first || lastF === null) {             // 지금까지의 기록은 넘기지 않고 기준으로만 삼는다(새로 고친 뒤 등)
      lastF = f; lastB = b; lastC = c;
      if (hasXY) { px = rec.x; py = rec.y; }
      writeHost(); render();
      return;
    }
    if (fresh) { lastC = c; if (hasXY) { px = rec.x; py = rec.y; } }   // 연결하기 전의 마우스 기록은 따라 하지 않는다
    var df = f - lastF, dbk = b - lastB, dc = c - lastC, i;
    lastF = f; lastB = b; lastC = c;
    if (hasXY && (rec.x !== px || rec.y !== py)) {
      px = rec.x; py = rec.y;
      moveTo(px, py);
    }
    if (df >= 0 && dbk >= 0) {                 // 숫자가 줄었으면 폰을 새로 연 것이므로 넘기지 않는다
      for (i = 0; i < Math.min(dbk, 5); i++) press("ArrowLeft", 37);
      for (i = 0; i < Math.min(df, 5); i++) press("ArrowRight", 39);
    }
    if (dc > 0) for (i = 0; i < Math.min(dc, 3); i++) click();
    if (fresh || df || dbk || dc) writeHost();  // 마우스가 움직일 때마다 답하지는 않는다
  }

  function press(key, code) {
    var t = document.activeElement || document.body || document.documentElement;
    ["keydown", "keyup"].forEach(function (type) {
      var ev = new KeyboardEvent(type, { key: key, code: key, bubbles: true, cancelable: true, composed: true, view: window });
      try {                                    // 옛 방식(keyCode)으로 키를 읽는 자료도 있다
        Object.defineProperty(ev, "keyCode", { get: function () { return code; } });
        Object.defineProperty(ev, "which", { get: function () { return code; } });
      } catch (e) { /* 정의가 안 되면 key 값만으로 전달된다 */ }
      t.dispatchEvent(ev);
    });
  }

  /* 폰에게 "누가 연결됐고, 몇 번째 신호까지 받았는지" 알려 준다 (한 번에 하나씩 차례로 보낸다) */
  function writeHost() {
    if (!db || !room) return;
    if (hostBusy) { hostDirty = true; return; }
    hostBusy = true; hostDirty = false;
    var ratio = Math.round(window.innerWidth / Math.max(1, window.innerHeight) * 1000) / 1000;   // 폰이 세로 이동량을 맞추는 데 쓴다
    var body = JSON.stringify({ o: owner, a: (lastF || 0) + (lastB || 0) + (lastC || 0), t: Date.now(), r: ratio });
    fetch(url("host"), { method: "PUT", body: body })
      .catch(function () { /* 다음 신호 때 다시 보낸다 */ })
      .then(function () { hostBusy = false; if (hostDirty) writeHost(); });
  }

  /* ── 가상 마우스 ──
     진짜 마우스를 움직이는 것이 아니라, 화면 안에 화살표를 그리고 그 자리의 요소에게
     "마우스가 여기로 왔다 / 여기를 눌렀다"는 신호를 보낸다. 이 페이지 안에서만 통한다. */
  function moveTo(nx, ny) {
    mouse.tx = Math.min(1, Math.max(0, nx));
    mouse.ty = Math.min(1, Math.max(0, ny));
    if (!mouse.placed) { mouse.x = mouse.tx; mouse.y = mouse.ty; mouse.placed = true; }
    if (!mouse.raf) mouse.raf = requestAnimationFrame(glide);
  }

  /* 신호 사이사이를 부드럽게 잇는다. 화면 주사율과 상관없이 같은 빠르기로 따라가도록 지난 시간으로 계산한다
     (남은 거리의 약 3분의 2를 0.03초마다 좁힌다 → 폰 신호보다 0.03초쯤 뒤따른다). */
  function glide(now) {
    mouse.raf = 0;
    var dt = mouse.at ? Math.min(80, Math.max(1, now - mouse.at)) : 16;
    mouse.at = now;
    var k = 1 - Math.exp(-dt / 28);
    var dx = mouse.tx - mouse.x, dy = mouse.ty - mouse.y;
    if (Math.abs(dx) * window.innerWidth < .6 && Math.abs(dy) * window.innerHeight < .6) { mouse.x = mouse.tx; mouse.y = mouse.ty; }
    else { mouse.x += dx * k; mouse.y += dy * k; }
    place(true);
    if (mouse.x !== mouse.tx || mouse.y !== mouse.ty) mouse.raf = requestAnimationFrame(glide);
    else mouse.at = 0;
  }

  function point() {
    return {
      x: Math.min(window.innerWidth - 1, Math.max(0, mouse.x * window.innerWidth)),
      y: Math.min(window.innerHeight - 1, Math.max(0, mouse.y * window.innerHeight))
    };
  }

  function place(moved) {
    var p = point();
    if (mouse.el) {
      mouse.el.style.transform = "translate3d(" + p.x.toFixed(1) + "px," + p.y.toFixed(1) + "px,0)";
      mouse.el.classList.add("show");
      mouse.shown = true;
      clearTimeout(mouse.hide);
      mouse.hide = setTimeout(function () { mouse.shown = false; mouse.el.classList.remove("show"); }, 4000);
    }
    var el = under(p);
    hover(el, p);
    if (moved) { mouse.movedAt = Date.now(); fire(el, "pointermove", p); fire(el, "mousemove", p); }
    return el;
  }

  function under(p) {
    var el = document.elementFromPoint(p.x, p.y);
    if (el === box) el = root.elementFromPoint(p.x, p.y) || el;   // 리모컨 창 위라면 그 안의 단추를 찾는다
    return el || document.documentElement;
  }

  function chain(el) {
    var a = [];
    while (el) { if (el.nodeType === 1) a.push(el); el = el.parentNode || el.host; }
    return a;
  }

  function hover(el, p) {                      // 마우스가 다른 요소 위로 옮겨 갔을 때의 신호
    var old = mouse.over;
    if (el === old) return;
    mouse.over = el;
    var was = old && old.isConnected ? chain(old) : [], now = chain(el);
    if (was.length) {
      fire(old, "pointerout", p, { related: el }); fire(old, "mouseout", p, { related: el });
      was.forEach(function (n) {
        if (now.indexOf(n) < 0) { fire(n, "pointerleave", p, { related: el, flat: true }); fire(n, "mouseleave", p, { related: el, flat: true }); }
      });
    }
    fire(el, "pointerover", p, { related: old }); fire(el, "mouseover", p, { related: old });
    now.slice().reverse().forEach(function (n) {
      if (was.indexOf(n) < 0) { fire(n, "pointerenter", p, { related: old, flat: true }); fire(n, "mouseenter", p, { related: old, flat: true }); }
    });
  }

  function fire(el, type, p, o) {
    o = o || {};
    var init = {
      bubbles: !o.flat, cancelable: !o.flat, composed: true, view: window,
      clientX: p.x, clientY: p.y, screenX: p.x + (window.screenX || 0), screenY: p.y + (window.screenY || 0),
      button: 0, buttons: o.down ? 1 : 0, detail: o.detail || 0, relatedTarget: o.related || null
    };
    var ev;
    if (type.indexOf("pointer") === 0 && window.PointerEvent) {
      init.pointerId = 1; init.pointerType = "mouse"; init.isPrimary = true; init.width = 1; init.height = 1; init.pressure = o.down ? .5 : 0;
      ev = new PointerEvent(type, init);
    } else if (type.indexOf("pointer") === 0) return;
    else ev = new MouseEvent(type, init);
    try { el.dispatchEvent(ev); } catch (e) { /* 요소가 사라졌으면 넘어간다 */ }
  }

  /* 폰에서 톡 쳤을 때. 마우스를 움직인 지 30초가 넘었으면 화살표를 다시 보여 주기만 한다
     (폰을 쥐다가 판을 스친 것이 엉뚱한 자리를 누르지 않게). 그다음 톡부터는 누른다. */
  function click() {
    if (Date.now() - mouse.movedAt > 30000) { mouse.placed = true; mouse.movedAt = Date.now(); mouse.x = mouse.tx; mouse.y = mouse.ty; place(false); return; }
    mouse.x = mouse.tx; mouse.y = mouse.ty;
    var el = place(false), p = point();
    fire(el, "pointerdown", p, { down: true }); fire(el, "mousedown", p, { down: true, detail: 1 });
    fire(el, "pointerup", p); fire(el, "mouseup", p, { detail: 1 });
    fire(el, "click", p, { detail: 1 });
    if (mouse.el) {
      mouse.el.classList.remove("tap");
      void mouse.el.offsetWidth;
      mouse.el.classList.add("tap");
    }
  }

  function start() {
    room = sget("room");
    owner = sget("owner");
    if (!room) { room = randomId(20); sset("room", room); owner = ""; sset("owner", ""); }
    api.url = BASE + "#" + room;
    connect();
  }

  function connected() {
    api.connected = true;
    render();
    clearTimeout(closeTimer);
    closeTimer = setTimeout(function () { panelOpen = false; render(); }, 1800);
  }

  function reset() {                           // 다른 폰으로 바꾸기: 새 방, 새 QR
    owner = ""; sset("owner", "");
    room = randomId(20); sset("room", room);
    lastF = null; lastB = null; lastC = 0; snapshot = false;
    px = py = null; mouse.placed = false;
    api.connected = false;
    api.url = BASE + "#" + room;
    connect();
    render();
  }

  /* ── 화면 ── */
  var CSS =
    ":host{all:initial}" +
    "*{box-sizing:border-box;font-family:system-ui,'Malgun Gothic','Apple SD Gothic Neo',sans-serif}" +
    ".tab{position:fixed;right:18px;bottom:18px;display:flex;align-items:center;gap:9px;padding:10px 14px 10px 15px;border:1px solid rgba(237,240,232,.16);border-radius:999px;" +
    "background:rgba(19,37,31,.94);color:#edf0e8;font-size:15px;font-weight:500;cursor:pointer;opacity:0;pointer-events:none;transition:opacity .35s}" +
    ".tab.show{opacity:1;pointer-events:auto}" +
    ".tab:hover{background:#1c352d}" +
    ".tab kbd{font:inherit;font-size:12px;padding:1px 7px;border-radius:6px;background:rgba(237,240,232,.13);color:#c3cfc7}" +
    ".dot{width:8px;height:8px;border-radius:50%;background:#5d7269;flex:none}" +
    ".dot.on{background:#9be0b4}" +
    ".panel{position:fixed;right:18px;bottom:18px;width:min(320px,calc(100vw - 36px));padding:18px;border-radius:24px;" +
    "background:#13251f;color:#edf0e8;border:1px solid rgba(237,240,232,.14);box-shadow:0 20px 60px rgba(8,18,15,.5);text-align:left}" +
    ".panel[hidden]{display:none}" +
    ".head{display:flex;align-items:center;gap:9px;font-size:13px;color:#93a69c;margin:2px 4px 12px}" +
    ".title{font-size:21px;font-weight:600;line-height:1.3;letter-spacing:-.01em;margin:0 4px 14px}" +
    ".qr{width:100%;aspect-ratio:1;margin:0 0 14px;padding:14px;border-radius:16px;background:#edf0e8}" +
    ".qr svg{display:block;width:100%;height:100%}" +
    ".qr svg rect{fill:#edf0e8}.qr svg path{fill:#13251f}" +
    ".note{font-size:14px;line-height:1.6;color:#93a69c;margin:0 4px 16px;word-break:keep-all}" +
    ".btn{display:block;width:100%;padding:13px 16px;border:0;border-radius:14px;background:#1c352d;" +
    "color:#edf0e8;font-size:15px;font-weight:500;text-align:left;cursor:pointer}" +
    ".btn + .btn{margin-top:8px}" +
    ".btn:hover{background:#24423a}" +
    ".cur{position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;opacity:0;transition:opacity .6s;will-change:transform}" +
    ".cur.show{opacity:1;transition-duration:.12s}" +
    ".cur svg{position:absolute;left:-4px;top:-3px;width:34px;height:34px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.4))}" +
    ".cur::after{content:'';position:absolute;left:-24px;top:-24px;width:48px;height:48px;border-radius:50%;border:3px solid #f0d36b;opacity:0}" +
    ".cur.tap::after{animation:tap .45s ease-out}" +
    "@keyframes tap{0%{opacity:.95;transform:scale(.3)}100%{opacity:0;transform:scale(1.2)}}";

  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function build() {
    box = document.createElement("div");
    box.setAttribute("data-lesson-remote", "");
    box.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;z-index:2147483647;";
    root = box.attachShadow({ mode: "open" });
    var st = document.createElement("style");
    st.textContent = CSS;
    root.appendChild(st);

    tab = h("button", "tab");
    tab.type = "button";
    tab.append(h("span", "dot"), h("span", "", "폰 리모컨"), h("kbd", "", "R"));
    tab.addEventListener("click", function () { toggle(true); });
    panel = h("div", "panel");
    panel.hidden = true;
    mouse.el = h("div", "cur");                  // 가상 마우스 화살표
    mouse.el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 2v17l4.6-4.1 3 6.7 2.8-1.2-3-6.6h6.2z" fill="#edf0e8" stroke="#13251f" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    root.append(tab, panel, mouse.el);

    // 이 창을 누른 것이 수업 자료의 "화면을 누르면 다음" 동작으로 번지지 않게 한다
    ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend"].forEach(function (t) {
      box.addEventListener(t, function (e) { e.stopPropagation(); });
    });
    (document.body || document.documentElement).appendChild(box);

    window.addEventListener("mousemove", function (e) { if (e.isTrusted) showTab(2600); }, { passive: true });   // 가상 마우스로는 뜨지 않는다
    window.addEventListener("resize", function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { if (owner) writeHost(); if (mouse.shown) place(false); }, 400);
    });
    window.addEventListener("keydown", function (e) {
      if (!e.isTrusted || e.ctrlKey || e.altKey || e.metaKey) return;
      var t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""))) return;
      if (e.code === "KeyR") toggle();
      else if (e.key === "Escape" && panelOpen) toggle(false);
    }, true);
    showTab(6000);
  }

  function showTab(ms) {
    if (!tab) return;
    tab.classList.add("show");
    clearTimeout(tabTimer);
    tabTimer = setTimeout(function () { tab.classList.remove("show"); }, ms);
  }

  function toggle(open) {
    panelOpen = open == null ? !panelOpen : open;
    clearTimeout(closeTimer);
    if (panelOpen && state !== "ok") {
      state = "loading";
      prepare().then(function () {
        state = "ok";
        if (db && !es) start();
        render();
      }, function () { state = "error"; render(); });
    }
    render();
  }

  function render() {
    if (!root) return;
    var on = !!owner && !!es;
    tab.firstChild.className = "dot" + (on ? " on" : "");
    tab.style.display = panelOpen ? "none" : "";
    panel.hidden = !panelOpen;
    if (!panelOpen) return;
    panel.textContent = "";

    var head = h("div", "head");
    head.append(h("span", "dot" + (on ? " on" : "")), h("span", "", on ? "폰이 연결됨" : "폰 리모컨"));
    panel.appendChild(head);

    if (state === "loading") {
      panel.appendChild(h("p", "note", "준비하는 중…"));
    } else if (state === "error") {
      panel.appendChild(h("p", "note", "리모컨을 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 다시 열어 주세요."));
    } else if (!db) {
      panel.appendChild(h("p", "note", "리모컨이 아직 설정되지 않았습니다."));
    } else if (on) {
      panel.appendChild(h("p", "title", "폰으로 넘길 수 있습니다"));
      panel.appendChild(h("p", "note", "폰에서 ‘다음’을 누르면 화면이 넘어가고, 마우스 판을 문지르면 화살표가 움직입니다."));
      var change = h("button", "btn", "다른 폰으로 바꾸기");
      change.type = "button";
      change.addEventListener("click", reset);
      panel.appendChild(change);
    } else {
      panel.appendChild(h("p", "title", "폰으로 화면 넘기기"));
      var qr = h("div", "qr");
      var q = window.LESSON_REMOTE_QR(0, "M");
      q.addData(api.url);
      q.make();
      qr.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      panel.appendChild(qr);
      panel.appendChild(h("p", "note", "폰 카메라로 QR 코드를 찍으세요. 처음 연결한 폰 한 대만 쓸 수 있습니다."));
    }
    var close = h("button", "btn", "닫기");
    close.type = "button";
    close.addEventListener("click", function () { toggle(false); });
    panel.appendChild(close);
  }

  function init() {
    build();
    if (sget("room")) {                        // 새로 고쳐도 이미 연결한 폰은 그대로 쓸 수 있게 다시 잇는다
      prepare().then(function () { state = "ok"; if (db) { start(); render(); } }, function () { /* 창을 열 때 다시 시도한다 */ });
    }
  }
  if (document.body) init();
  else document.addEventListener("DOMContentLoaded", init);
})();
