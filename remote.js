/* 수업 리모컨 — 수신 코드
   수업 자료(HTML)에 아래 한 줄을 넣으면 폰으로 장면을 넘길 수 있다.
     <script src="(이 파일의 주소)" async></script>
   R 키, 또는 마우스를 움직이면 오른쪽 아래에 뜨는 "폰 리모컨" 단추 → QR 창 → 폰으로 찍기.
   폰에서 "다음/이전"을 누르면 이 페이지에 → / ← 키가 눌린 것처럼 전달한다.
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
  var es = null, cache = null, snapshot = false, lastF = null, lastB = null;
  var ready = null, state = "idle";          // idle | loading | ok | error
  var panelOpen = false, closeTimer = 0, tabTimer = 0;
  var hostBusy = false, hostDirty = false;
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
     지난번 숫자와의 차이만큼 넘기므로, 신호가 겹쳐 와도 누른 횟수가 빠지지 않는다. */
  function onPhones(all, from, first) {
    if (!owner) {                              // 처음 연결한 폰만 받는다. 다른 폰의 칸은 읽지 않는다.
      var id = from || Object.keys(all)[0];
      if (!id || !all[id]) return;
      owner = id; sset("owner", owner);
      lastF = 0; lastB = 0;
      connected();
    }
    var rec = all[owner];
    var f = rec ? +rec.f || 0 : 0, b = rec ? +rec.b || 0 : 0;
    if (first || lastF === null) {             // 지금까지의 기록은 넘기지 않고 기준으로만 삼는다(새로 고친 뒤 등)
      lastF = f; lastB = b;
      writeHost(); render();
      return;
    }
    var df = f - lastF, dbk = b - lastB, i;
    lastF = f; lastB = b;
    if (df >= 0 && dbk >= 0) {                 // 숫자가 줄었으면 폰을 새로 연 것이므로 넘기지 않는다
      for (i = 0; i < Math.min(dbk, 5); i++) press("ArrowLeft", 37);
      for (i = 0; i < Math.min(df, 5); i++) press("ArrowRight", 39);
    }
    writeHost();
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
    var body = JSON.stringify({ o: owner, a: (lastF || 0) + (lastB || 0), t: Date.now() });
    fetch(url("host"), { method: "PUT", body: body })
      .catch(function () { /* 다음 신호 때 다시 보낸다 */ })
      .then(function () { hostBusy = false; if (hostDirty) writeHost(); });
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
    lastF = null; lastB = null; snapshot = false;
    api.connected = false;
    api.url = BASE + "#" + room;
    connect();
    render();
  }

  /* ── 화면 ── */
  var CSS =
    ":host{all:initial}" +
    "*{box-sizing:border-box;font-family:system-ui,'Malgun Gothic','Apple SD Gothic Neo',sans-serif}" +
    ".tab{position:fixed;right:18px;bottom:18px;display:flex;align-items:center;gap:8px;padding:10px 16px;border:1px solid rgba(255,255,255,.3);border-radius:999px;" +
    "background:rgba(27,34,48,.88);color:#fff;font-size:15px;font-weight:600;cursor:pointer;opacity:0;pointer-events:none;transition:opacity .35s}" +
    ".tab.show{opacity:1;pointer-events:auto}" +
    ".tab:hover{background:rgba(27,34,48,1)}" +
    ".tab kbd{font:inherit;font-size:12px;font-weight:700;padding:1px 6px;border-radius:5px;background:rgba(255,255,255,.18)}" +
    ".dot{width:9px;height:9px;border-radius:50%;background:#8a93a3;flex:none}" +
    ".dot.on{background:#4ade80}" +
    ".panel{position:fixed;right:18px;bottom:18px;width:min(340px,calc(100vw - 36px));padding:20px;border-radius:18px;" +
    "background:#1b2230;color:#fff;border:1px solid rgba(255,255,255,.16);box-shadow:0 18px 50px rgba(0,0,0,.45);text-align:center}" +
    ".panel[hidden]{display:none}" +
    ".head{display:flex;align-items:center;justify-content:center;gap:8px;font-size:14px;font-weight:600;color:#c9d1de;" +
    "padding-bottom:14px;margin-bottom:16px;border-bottom:1px solid rgba(255,255,255,.14)}" +
    ".title{font-size:19px;font-weight:700;margin:0 0 14px}" +
    ".qr{width:min(260px,100%);aspect-ratio:1;margin:0 auto 14px;padding:10px;border-radius:12px;background:#fff}" +
    ".qr svg{display:block;width:100%;height:100%}" +
    ".note{font-size:14px;line-height:1.55;color:#c9d1de;margin:0 0 16px;word-break:keep-all}" +
    ".btn{display:block;width:100%;padding:12px;border-radius:10px;border:1px solid rgba(255,255,255,.28);background:transparent;" +
    "color:#fff;font-size:15px;font-weight:600;cursor:pointer}" +
    ".btn + .btn{margin-top:8px}" +
    ".btn:hover{background:rgba(255,255,255,.1)}";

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
    root.append(tab, panel);

    // 이 창을 누른 것이 수업 자료의 "화면을 누르면 다음" 동작으로 번지지 않게 한다
    ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend"].forEach(function (t) {
      box.addEventListener(t, function (e) { e.stopPropagation(); });
    });
    (document.body || document.documentElement).appendChild(box);

    window.addEventListener("mousemove", function () { showTab(2600); }, { passive: true });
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
      panel.appendChild(h("p", "note", "폰에서 ‘다음’을 누르면 화면이 넘어갑니다."));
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
      panel.appendChild(h("p", "note", "폰 카메라로 QR 코드를 찍으세요. 처음 연결한 폰 한 대만 화면을 넘길 수 있습니다."));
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
