/* ============================================================
   우리집 — 도어락 인증 · 카톡형 채팅/물품 · 실시간 주식
   ============================================================ */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  setPersistence, browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  getFirestore, collection, addDoc, query, orderBy, onSnapshot,
  doc, setDoc, updateDoc, deleteDoc, serverTimestamp, limit
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

/* ---------- Firebase ---------- */
const firebaseConfig = {
  apiKey: "AIzaSyA3kD3zFeCJpUTOk4gCzF4SYpmpZOcGjZo",
  authDomain: "our-house-memo.firebaseapp.com",
  projectId: "our-house-memo",
  storageBucket: "our-house-memo.firebasestorage.app",
  messagingSenderId: "506544433627",
  appId: "1:506544433627:web:5b346efc5e8091dcf91ffe"
};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

/* 문 열쇠 계정 — 비밀번호는 4자리 PIN 뒤에 붙는 접두어만 알고 있습니다. */
const DOOR_EMAIL = "door@ourhouse.kr";
const DOOR_PREFIX = "DoorLock!";
const PIN_LEN = 4;

/* ---------- 보유 종목 ---------- */
const HOLDINGS = [
  { code: "032820", market: "KQ", name: "우리기술", shares: 217, avg: 22400 },
  { code: "242040", market: "KQ", name: "나무기술", shares: 264, avg: 8339, sub: "나무AX" },
  { code: "458730", market: "KS", name: "TIGER 미국배당다우존스", shares: 274, avg: 13813 },
  { code: "379780", market: "KS", name: "RISE 미국S&P500", shares: 31, avg: 21593 },
  { code: "368590", market: "KS", name: "RISE 미국나스닥100", shares: 22, avg: 27384 }
];

/* ---------- 상태 ---------- */
const state = {
  entered: false,
  busy: false,
  pin: [],
  fails: 0,
  cooldownUntil: 0,
  nick: "",
  itemMode: false,
  notice: null,
  noticeOpen: false,
  shopOpen: false,
  messages: [],
  quotes: {},
  lastFetch: null,
  sourceNote: "",
  tab: "chat"
};
let suppressAuto = false;
let unsubMsgs = null;
let unsubNotice = null;
let stockTimer = null;

/* ---------- DOM ---------- */
const $ = (id) => document.getElementById(id);
const lockView = $("lockView");
const doorStage = $("doorStage");
const ledDots = [...$("ledDots").querySelectorAll("i")];
const ledText = $("ledText");
const ledLight = $("ledLight");
const lockHint = $("lockHint");
const keypad = $("keypad");
const appView = $("appView");
const messagesEl = $("messages");
const composer = $("composer");
const msgInput = $("msgInput");
const itemToggle = $("itemToggle");
const itemHint = $("itemHint");
const shopSlot = $("shopSlot");
const noticeSlot = $("noticeSlot");
const nickModal = $("nickModal");
const nickInput = $("nickInput");
const nickSaveBtn = $("nickSave");
const nickCancelBtn = $("nickCancel");
const noticeModal = $("noticeModal");
const noticeInput = $("noticeInput");
const noticeSaveBtn = $("noticeSave");
const noticeCancelBtn = $("noticeCancel");
const toastEl = $("toast");
const stockCards = $("stockCards");
const stockTotal = $("stockTotal");
const stockUpdated = $("stockUpdated");
const stockRefreshBtn = $("stockRefresh");

const NICK_KEY = "ourhouse.nickname";
const ROUTE_KEY = "ourhouse.stockroute";
const QUOTE_KEY = "ourhouse.quote.";

/* ============================================================
   사운드 (Web Audio)
   ============================================================ */
let actx = null;
function audio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!actx) actx = new AC();
  if (actx.state === "suspended") actx.resume().catch(() => {});
  return actx;
}
function tone(freq, dur = 0.06, type = "square", vol = 0.05, delay = 0) {
  const ac = audio();
  if (!ac) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain);
  gain.connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.03);
}
const sfx = {
  key: () => tone(1240, 0.045, "square", 0.035),
  erase: () => tone(520, 0.07, "triangle", 0.04),
  fail: () => { tone(190, 0.16, "sawtooth", 0.055); tone(150, 0.2, "sawtooth", 0.05, 0.13); },
  unlock: () => {
    tone(880, 0.09, "sine", 0.06);
    tone(1175, 0.09, "sine", 0.06, 0.1);
    tone(1568, 0.16, "sine", 0.055, 0.2);
  },
  bolt: () => { tone(120, 0.09, "square", 0.05); tone(90, 0.12, "sine", 0.045, 0.07); },
  lock: () => { tone(320, 0.07, "square", 0.05); tone(180, 0.12, "square", 0.045, 0.06); },
  pop: () => tone(660, 0.05, "sine", 0.03)
};

/* ============================================================
   도어락 키패드
   ============================================================ */
const KEYS = [
  { k: "1" }, { k: "2" }, { k: "3" },
  { k: "4" }, { k: "5" }, { k: "6" },
  { k: "7" }, { k: "8" }, { k: "9" },
  { k: "*", label: "＊", small: "지우기", fn: true },
  { k: "0" },
  { k: "#", label: "#", small: "열기", fn: true }
];

function buildKeypad() {
  keypad.innerHTML = KEYS.map((b) => `
    <button type="button" class="key${b.fn ? " fn" : ""}" data-key="${b.k}" aria-label="${b.small || b.k}">
      <span>${b.label || b.k}</span>${b.small ? `<small>${b.small}</small>` : ""}
    </button>`).join("");
}
buildKeypad();

keypad.addEventListener("click", (e) => {
  const btn = e.target.closest(".key");
  if (!btn) return;
  pressKey(btn.dataset.key);
});

document.addEventListener("keydown", (e) => {
  if (lockView.hidden) return;
  if (/^[0-9]$/.test(e.key)) { pressKey(e.key); flashKey(e.key); }
  else if (e.key === "*" || e.key === "Backspace") { e.preventDefault(); pressKey("*"); flashKey("*"); }
  else if (e.key === "#" || e.key === "Enter") { pressKey("#"); flashKey("#"); }
});

function flashKey(k) {
  const btn = keypad.querySelector(`[data-key="${k}"]`);
  if (!btn) return;
  btn.classList.add("press");
  setTimeout(() => btn.classList.remove("press"), 110);
}

function renderLed(mode) {
  ledDots.forEach((dot, i) => {
    dot.classList.toggle("on", i < state.pin.length);
    dot.classList.toggle("g", mode === "ok");
    dot.classList.toggle("r", mode === "err");
  });
}

function setLed(mode, text) {
  ledText.textContent = text || "";
  ledText.classList.toggle("ok", mode === "ok");
  ledText.classList.toggle("err", mode === "err");
  ledLight.classList.toggle("ok", mode === "ok");
  ledLight.classList.toggle("err", mode === "err");
  renderLed(mode);
}

function resetLock() {
  state.pin = [];
  doorStage.classList.remove("err");
  setLed("", "잠김");
  lockHint.textContent = "비밀번호 4자리를 누르면 문이 열려요";
}

function pressKey(k) {
  if (state.busy || state.cooldownUntil > Date.now()) return;
  if (k === "*") {
    if (state.pin.length) { state.pin.pop(); sfx.erase(); }
    setLed("", state.pin.length ? "입력 중" : "잠김");
    return;
  }
  if (k === "#") { tryUnlock(); return; }
  if (!/^[0-9]$/.test(k)) return;
  if (state.pin.length >= PIN_LEN) return;
  state.pin.push(k);
  sfx.key();
  setLed("", "입력 중");
  if (state.pin.length === PIN_LEN) setTimeout(tryUnlock, 220);
}

async function tryUnlock() {
  if (state.busy) return;
  if (state.cooldownUntil > Date.now()) {
    const left = Math.ceil((state.cooldownUntil - Date.now()) / 1000);
    setLed("err", `${left}초 뒤 다시`);
    return;
  }
  if (state.pin.length !== PIN_LEN) {
    setLed("err", "4자리를 입력하세요");
    setTimeout(() => setLed("", "잠김"), 1200);
    return;
  }
  state.busy = true;
  suppressAuto = true;
  const guess = state.pin.join("");
  setLed("", "확인 중…");
  try {
    await setPersistence(auth, browserLocalPersistence);
    await signInWithEmailAndPassword(auth, DOOR_EMAIL, DOOR_PREFIX + guess);
    state.pin = [];
    state.fails = 0;
    unlockSuccess();
  } catch (err) {
    const code = err && err.code ? err.code : "";
    state.pin = [];
    if (code === "auth/too-many-requests") {
      state.cooldownUntil = Date.now() + 60000;
      doorFail("너무 많이 시도했어요", "잠시 후 다시 시도해 주세요");
    } else if (code === "auth/network-request-failed") {
      doorFail("연결 실패", "인터넷 연결을 확인해 주세요");
    } else {
      state.fails += 1;
      if (state.fails >= 5) {
        state.cooldownUntil = Date.now() + 20000;
        doorFail("잠금 대기", "20초 뒤 다시 시도할 수 있어요");
        setTimeout(() => { state.fails = 0; resetLock(); }, 20000);
      } else {
        doorFail("비밀번호 오류", `${5 - state.fails}번 더 틀리면 잠깁니다`);
      }
    }
  } finally {
    state.busy = false;
  }
}

let doorTimers = [];
function clearDoorTimers() { doorTimers.forEach(clearTimeout); doorTimers = []; }

function doorFail(title, sub) {
  sfx.fail();
  setLed("err", title);
  lockHint.textContent = sub;
  doorStage.classList.add("err");
  doorTimers.push(setTimeout(() => {
    doorStage.classList.remove("err");
    setLed("", "잠김");
  }, 700));
  doorTimers.push(setTimeout(() => {
    doorStage.classList.remove("err");
    setLed("", "잠김");
    lockHint.textContent = "비밀번호 4자리를 누르면 문이 열려요";
  }, 2400));
}

function unlockSuccess() {
  sfx.unlock();
  setLed("ok", "열림");
  lockHint.textContent = "어서 오세요!";
  doorStage.classList.add("unlocked");
  doorTimers.push(setTimeout(() => {
    sfx.bolt();
    doorStage.classList.add("open");
  }, 260));
  doorTimers.push(setTimeout(() => {
    enterApp();
    lockView.classList.add("fade");
  }, 1320));
  doorTimers.push(setTimeout(() => {
    lockView.hidden = true;
    lockView.classList.remove("fade");
    doorStage.classList.remove("open", "unlocked");
    resetLock();
    suppressAuto = false;
  }, 1900));
}

function showLock() {
  clearDoorTimers();
  state.entered = false;
  appView.hidden = true;
  lockView.hidden = false;
  doorStage.classList.remove("open", "unlocked", "err");
  resetLock();
}

/* ============================================================
   닉네임
   ============================================================ */
function loadNick() {
  return (localStorage.getItem(NICK_KEY) || "").trim();
}
function saveNick(name) {
  state.nick = name;
  localStorage.setItem(NICK_KEY, name);
  $("nickLabel").textContent = name;
  const av = $("nickAvatar");
  av.textContent = name.slice(0, 1);
  av.style.background = `hsl(${hueOf(name)} 70% 46%)`;
  av.style.color = "#fff";
}
function hueOf(s) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}
function ensureNickname() {
  const saved = loadNick();
  if (saved) { saveNick(saved); return; }
  openNickModal(true);
}
function openNickModal(first) {
  nickInput.value = state.nick || "";
  nickModal.hidden = false;
  nickCancelBtn.hidden = !!first;
  setTimeout(() => nickInput.focus(), 60);
}
$("nickBtn").addEventListener("click", () => openNickModal(false));
nickCancelBtn.addEventListener("click", () => { nickModal.hidden = true; });
$("nickChips").addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  nickInput.value = chip.dataset.name;
  [...$("nickChips").children].forEach((c) => c.classList.toggle("on", c === chip));
});
nickSaveBtn.addEventListener("click", () => {
  const name = nickInput.value.trim().slice(0, 12);
  if (!name) { nickInput.focus(); return; }
  saveNick(name);
  nickModal.hidden = true;
  toast(`이름을 ‘${name}’(으)로 저장했어요`);
});
nickInput.addEventListener("keydown", (e) => { if (e.key === "Enter") nickSaveBtn.click(); });

/* ============================================================
   채팅
   ============================================================ */
const timeFmt = new Intl.DateTimeFormat("ko-KR", { hour: "numeric", minute: "2-digit", hour12: true });
const dateFmt = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "short" });
const ymdFmt = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" });

function toDate(ts) {
  if (!ts) return new Date();
  if (typeof ts.toDate === "function") return ts.toDate();
  if (ts instanceof Date) return ts;
  const d = new Date(ts);
  return isNaN(d.getTime()) ? new Date() : d;
}
const esc = (s) => String(s == null ? "" : s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function subscribeChat() {
  if (unsubMsgs) return;
  const q = query(collection(db, "house_messages"), orderBy("createdAt", "asc"), limit(400));
  unsubMsgs = onSnapshot(q, (snap) => {
    state.messages = snap.docs.map((d) => {
      const data = d.data() || {};
      return { id: d.id, ...data, pending: d.metadata ? d.metadata.hasPendingWrites : false };
    });
    renderMessages();
    renderShop();
  }, (err) => {
    console.warn("chat", err);
    toast(err.code === "permission-denied" ? "채팅 권한이 없어요 (보안 규칙 확인)" : "채팅 연결에 문제가 있어요");
  });
}

function renderMessages() {
  if (!state.messages.length) {
    messagesEl.innerHTML = `<div class="empty-chat"><div class="empty-emoji">💬</div>
      <p>아직 대화가 없어요.<br>첫 메시지를 남겨보세요!</p></div>`;
    return;
  }
  const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 90;
  const firstRender = messagesEl.dataset.rendered !== "1";
  let lastYmd = "";
  const html = state.messages.map((m) => {
    const d = toDate(m.createdAt);
    const ymd = ymdFmt.format(d);
    let out = "";
    if (ymd !== lastYmd) {
      lastYmd = ymd;
      out += `<div class="date-sep">${esc(dateFmt.format(d))}</div>`;
    }
    const isMine = m.author === state.nick;
    const hue = hueOf(m.author || "?");
    const initial = (m.author || "?").slice(0, 1);
    const bought = !!m.bought;
    const bubbleInner = m.isItem
      ? `<div class="item-line"><span class="item-box"></span><span class="item-text">${esc(m.text)}</span></div>`
      : esc(m.text);
    const bubbleCls = `bubble${m.isItem ? " item" : ""}${m.isItem && bought ? " done" : ""}`;
    out += `
      <div class="row ${isMine ? "mine" : "other"}" data-id="${esc(m.id)}">
        ${isMine ? "" : `<div class="who-avatar" style="background:hsl(${hue} 62% 46%)">${esc(initial)}</div>`}
        <div class="body">
          ${isMine ? "" : `<div class="who-name">${esc(m.author || "이름없음")}</div>`}
          <div class="${bubbleCls}" ${m.isItem ? `role="button" tabindex="0" aria-pressed="${bought}"` : ""}>${bubbleInner}</div>
          <div class="meta">
            <span class="bubble-time">${esc(timeFmt.format(d))}</span>
            <button type="button" class="pin" data-pin="${esc(m.id)}" title="이 메시지를 공지로 고정">📢 공지로</button>
            ${isMine ? `<button type="button" class="pin del" data-del="${esc(m.id)}" title="이 메시지 삭제">🗑</button>` : ""}
          </div>
        </div>
      </div>`;
    return out;
  }).join("");
  messagesEl.innerHTML = html;
  if (firstRender || nearBottom) {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }
  messagesEl.dataset.rendered = "1";
}

messagesEl.addEventListener("click", async (e) => {
  const delBtn = e.target.closest("[data-del]");
  if (delBtn) {
    if (!window.confirm("이 메시지를 삭제할까요?")) return;
    try { await deleteDoc(doc(db, "house_messages", delBtn.dataset.del)); toast("메시지를 삭제했어요"); }
    catch (err) { toast("삭제하지 못했어요"); }
    return;
  }
  const pinBtn = e.target.closest(".pin");
  if (pinBtn) {
    const msg = state.messages.find((m) => m.id === pinBtn.dataset.pin);
    if (msg) {
      const text = (msg.isItem ? "🛒 " : "") + msg.text;
      await writeNotice(text, msg.author || state.nick);
    }
    return;
  }
  const bubble = e.target.closest(".bubble.item");
  if (bubble) {
    const row = bubble.closest(".row");
    const msg = state.messages.find((m) => m.id === row.dataset.id);
    if (!msg) return;
    sfx.pop();
    try {
      await updateDoc(doc(db, "house_messages", msg.id), { bought: !msg.bought });
    } catch (err) { toast("변경에 실패했어요"); }
  }
});
messagesEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    const bubble = e.target.closest(".bubble.item");
    if (bubble) { e.preventDefault(); bubble.click(); }
  }
});

/* 살 것 요약 */
function renderShop() {
  const items = state.messages.filter((m) => m.isItem);
  if (!items.length) {
    shopSlot.innerHTML = "";
    return;
  }
  const left = items.filter((m) => !m.bought).length;
  const rows = items.slice().reverse().map((m) => `
    <button type="button" class="shop-item${m.bought ? " done" : ""}" data-shop="${esc(m.id)}">
      <span class="box"></span><span class="label">${esc(m.text)}</span>
      <span class="who">${esc(m.author || "")}</span>
    </button>`).join("");
  shopSlot.innerHTML = `
    <div class="shop${state.shopOpen ? " open" : ""}" id="shopBox">
      <button type="button" class="shop-bar" id="shopBar">
        <span>🛒 살 것</span>
        <span class="shop-count">${left}개 남음 · 전체 ${items.length}개</span>
        <span class="shop-chev">▼</span>
      </button>
      <div class="shop-list" ${state.shopOpen ? "" : "hidden"}>${rows}</div>
    </div>`;
}
shopSlot.addEventListener("click", async (e) => {
  const bar = e.target.closest("#shopBar");
  if (bar) {
    state.shopOpen = !state.shopOpen;
    renderShop();
    return;
  }
  const row = e.target.closest("[data-shop]");
  if (row) {
    const msg = state.messages.find((m) => m.id === row.dataset.shop);
    if (!msg) return;
    sfx.pop();
    try { await updateDoc(doc(db, "house_messages", msg.id), { bought: !msg.bought }); }
    catch (err) { toast("변경에 실패했어요"); }
  }
});

/* 입력 */
itemToggle.addEventListener("click", () => {
  state.itemMode = !state.itemMode;
  itemToggle.setAttribute("aria-pressed", String(state.itemMode));
  itemHint.hidden = !state.itemMode;
  msgInput.placeholder = state.itemMode ? "살 물품을 입력하세요 (예: 휴지 3롤)" : "메시지를 입력하세요";
  msgInput.focus();
  sfx.pop();
});

msgInput.addEventListener("input", () => {
  msgInput.style.height = "auto";
  msgInput.style.height = Math.min(msgInput.scrollHeight, 120) + "px";
});
msgInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    composer.requestSubmit();
  }
});

composer.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = msgInput.value.trim();
  if (!text) return;
  if (!state.nick) { openNickModal(true); return; }
  const isItem = state.itemMode;
  msgInput.value = "";
  msgInput.style.height = "auto";
  messagesEl.dataset.fresh = "yes";
  try {
    await addDoc(collection(db, "house_messages"), {
      text,
      author: state.nick,
      uid: auth.currentUser ? auth.currentUser.uid : null,
      createdAt: serverTimestamp(),
      isItem,
      bought: false
    });
  } catch (err) {
    console.warn(err);
    toast("메시지를 보내지 못했어요");
    msgInput.value = text;
  }
});

/* ============================================================
   공지 (house_settings/notice)
   ============================================================ */
function subscribeNotice() {
  if (unsubNotice) return;
  unsubNotice = onSnapshot(doc(db, "house_settings", "notice"), (snap) => {
    state.notice = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    renderNotice();
  }, (err) => {
    console.warn("notice", err);
  });
}

function renderNotice() {
  const n = state.notice;
  if (!n || !n.text) {
    noticeSlot.innerHTML = `
      <div class="notice-empty">
        <span>📢 공지가 없어요</span>
        <button type="button" id="noticeEmptyBtn">등록하기</button>
      </div>`;
    const b = $("noticeEmptyBtn");
    if (b) b.addEventListener("click", () => openNoticeModal(""));
    return;
  }
  const when = n.updatedAt ? timeFmt.format(toDate(n.updatedAt)) : "";
  noticeSlot.innerHTML = `
    <div class="notice${state.noticeOpen ? " open" : ""}">
      <button type="button" class="notice-head" id="noticeHead">
        <span class="notice-icon">📢</span>
        <span class="notice-text">${esc(n.text)}</span>
        <span class="notice-chev">▼</span>
      </button>
      <div class="notice-body" ${state.noticeOpen ? "" : "hidden"}>
        <p>${esc(n.text)}</p>
        <div class="notice-meta">${esc(n.author || "")}${n.author && when ? " · " : ""}${esc(when)} 고정</div>
        <div class="notice-actions">
          <button type="button" id="noticeEditBtn">✏️ 공지 수정</button>
          <button type="button" id="noticeClearBtn" class="danger">공지 내리기</button>
        </div>
      </div>
    </div>`;
  $("noticeHead").addEventListener("click", () => {
    state.noticeOpen = !state.noticeOpen;
    renderNotice();
  });
  const editBtn = $("noticeEditBtn");
  if (editBtn) editBtn.addEventListener("click", () => openNoticeModal(n.text || ""));
  const clearBtn = $("noticeClearBtn");
  if (clearBtn) clearBtn.addEventListener("click", clearNotice);
}

function openNoticeModal(text) {
  noticeInput.value = text || "";
  noticeModal.hidden = false;
  setTimeout(() => noticeInput.focus(), 60);
}
noticeCancelBtn.addEventListener("click", () => { noticeModal.hidden = true; });
noticeSaveBtn.addEventListener("click", async () => {
  const text = noticeInput.value.trim();
  if (!text) { noticeInput.focus(); return; }
  noticeSaveBtn.disabled = true;
  await writeNotice(text, state.nick || "우리집");
  noticeSaveBtn.disabled = false;
  noticeModal.hidden = true;
});

async function writeNotice(text, author) {
  try {
    await setDoc(doc(db, "house_settings", "notice"), {
      text: String(text).slice(0, 400),
      author: author || state.nick || "",
      updatedAt: serverTimestamp()
    });
    state.noticeOpen = true;
    toast("📢 공지를 고정했어요");
  } catch (err) {
    console.warn(err);
    toast("공지를 저장하지 못했어요");
  }
}

async function clearNotice() {
  if (!window.confirm("공지를 내릴까요?\n채팅방 위 고정이 사라져요.")) return;
  try {
    await deleteDoc(doc(db, "house_settings", "notice"));
    state.noticeOpen = false;
    toast("공지를 내렸어요");
  } catch (err) {
    toast("공지를 내리지 못했어요");
  }
}

/* ============================================================
   주식 시세
   ============================================================ */
const num = (v) => {
  if (typeof v === "number") return v;
  if (v == null) return NaN;
  const n = parseFloat(String(v).replace(/[^0-9.\-]/g, ""));
  return isNaN(n) ? NaN : n;
};
const fmt = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString("ko-KR") : "—");
const signed = (n) => (n > 0 ? "+" : n < 0 ? "" : "") + fmt(n);
const won = (n) => (Number.isFinite(n) ? fmt(n) + "원" : "—");
const pct = (n) => (Number.isFinite(n) ? `${n > 0 ? "+" : ""}${n.toFixed(2)}%` : "—");

/* 종목코드 뒤에 붙는 시장 접미어. 코스닥은 .KQ, 코스피·ETF는 .KS입니다. */
const mkt = (market) => (market === "KS" ? "KS" : "KQ");
const symbol = (code, market) => `${code}.${mkt(market)}`;
const naverUrl = (code) => `https://polling.finance.naver.com/api/realtime/domestic/stock/${code}`;
const yahooUrl = (code, market) => `https://query1.finance.yahoo.com/v8/finance/chart/${symbol(code, market)}?interval=1m&range=1d`;
const viaAllorigins = (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`;
const viaAlloriginsGet = (u) => `https://api.allorigins.win/get?url=${encodeURIComponent(u)}`;
const viaCodetabs = (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`;
const viaJina = (u) => `https://r.jina.ai/${u}`;

/* 브라우저에서 CORS 때문에 직접 못 부르므로 프록시를 거칩니다.
   실측 결과: 네이버 금융은 프록시에서도 막히고, 야후 파이낸스(코스닥)가 안정적으로 응답합니다.
   ※ 야후 regularMarketPrice는 한국장 종가/지연 시세입니다. */
const ROUTES = [
  { key: "n:ag", source: "네이버 금융", kind: "naver", timeout: 9000, build: (c) => viaAlloriginsGet(naverUrl(c)) },
  { key: "y:ag", source: "야후 파이낸스", kind: "yahoo", timeout: 9000, build: (c, m) => viaAlloriginsGet(yahooUrl(c, m)) },
  { key: "n:j", source: "네이버 금융", kind: "naver", timeout: 8000, build: (c) => viaJina(naverUrl(c)) },
  { key: "y:j", source: "야후 파이낸스", kind: "yahoo", timeout: 8000, build: (c, m) => viaJina(yahooUrl(c, m)) },
  { key: "y:ar", source: "야후 파이낸스", kind: "yahoo", timeout: 7000, build: (c, m) => viaAllorigins(yahooUrl(c, m)) },
  { key: "y:ct", source: "야후 파이낸스", kind: "yahoo", timeout: 7000, build: (c, m) => viaCodetabs(yahooUrl(c, m)) },
  { key: "n:d", source: "네이버 금융", kind: "naver", timeout: 4000, build: (c) => naverUrl(c) }
];

/* 프록시마다 응답 모양이 달라서(JSON / {contents:"..."} / jina 텍스트) 느슨하게 풀어냅니다. */
function extractJson(text) {
  if (!text) return null;
  if (typeof text !== "string") text = String(text);
  try {
    const d = JSON.parse(text);
    if (d && typeof d.contents === "string") return extractJson(d.contents);
    return d;
  } catch (_) {}
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a >= 0 && b > a) {
    try {
      const d = JSON.parse(text.slice(a, b + 1));
      if (d && typeof d.contents === "string") return extractJson(d.contents);
      return d;
    } catch (_) {}
  }
  return null;
}

function parseYahoo(code, raw) {
  const r = raw && raw.chart && Array.isArray(raw.chart.result) ? raw.chart.result[0] : null;
  if (!r || !r.meta) return null;
  const m = r.meta;
  const price = num(m.regularMarketPrice);
  if (!Number.isFinite(price)) return null;
  const prev = num(m.chartPreviousClose != null ? m.chartPreviousClose : m.previousClose);
  const diff = Number.isFinite(prev) ? price - prev : 0;
  const ratio = prev ? (diff / prev) * 100 : 0;
  return {
    code,
    price,
    diff,
    ratio,
    dir: diff > 0 ? 1 : diff < 0 ? -1 : 0,
    marketState: m.marketState || "",
    dayHigh: num(m.regularMarketDayHigh),
    dayLow: num(m.regularMarketDayLow),
    tradedAt: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : ""
  };
}

function parseNaver(code, raw) {
  const d = raw && Array.isArray(raw.datas) ? raw.datas[0] : raw;
  if (!d) return null;
  const price = num(d.closePrice);
  if (!Number.isFinite(price)) return null;
  const diff = num(d.compareToPreviousClosePrice);
  let ratio = num(d.fluctuationsRatio);
  const dirName = (d.compareToPreviousPrice && d.compareToPreviousPrice.name) || "";
  let dir = 0;
  if (dirName === "RISING" || dirName === "UPPER_LIMIT") dir = 1;
  else if (dirName === "FALLING" || dirName === "LOWER_LIMIT") dir = -1;
  else if (Number.isFinite(diff)) dir = diff > 0 ? 1 : diff < 0 ? -1 : 0;
  if (!Number.isFinite(ratio) && Number.isFinite(diff) && price) {
    ratio = (diff / (price - diff)) * 100;
  }
  return {
    code,
    name: d.stockName || "",
    price,
    diff: Number.isFinite(diff) ? diff : 0,
    ratio: Number.isFinite(ratio) ? ratio : 0,
    dir,
    status: d.marketStatus || "",
    session: d.marketSessionType || "",
    tradedAt: d.localTradedAt || ""
  };
}

async function tryRoute(route, code, market) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), route.timeout || 8000);
  try {
    const res = await fetch(route.build(code, market), { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) return null;
    const text = await res.text();
    const data = extractJson(text);
    if (!data) return null;
    const q = route.kind === "yahoo" ? parseYahoo(code, data) : parseNaver(code, data);
    if (!q) return null;
    q.source = route.source;
    return q;
  } catch (err) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getQuote(code, market) {
  const routes = ROUTES.slice();
  const saved = localStorage.getItem(ROUTE_KEY);
  const idx = routes.findIndex((r) => r.key === saved);
  if (idx > 0) routes.unshift(routes.splice(idx, 1)[0]);
  /* 두 개씩 동시에 시도해서 빨리 성공하는 쪽을 씁니다. 최대 두 묶음. */
  for (let i = 0; i < routes.length && i < 4; i += 2) {
    const chunk = routes.slice(i, i + 2);
    const results = await Promise.all(chunk.map((r) => tryRoute(r, code, market)));
    const hit = results.map((q, k) => (q ? k : -1)).find((k) => k >= 0);
    if (hit !== undefined && hit >= 0) {
      localStorage.setItem(ROUTE_KEY, chunk[hit].key);
      state.sourceNote = chunk[hit].source;
      return results[hit];
    }
  }
  return null;
}

function kstMarketChip() {
  const now = new Date();
  const kstMs = now.getTime() + (now.getTimezoneOffset() + 540) * 60000;
  const kst = new Date(kstMs);
  const day = kst.getDay();
  const hm = kst.getHours() * 100 + kst.getMinutes();
  if (day === 0 || day === 6) return { text: "휴장", cls: "closed" };
  if (hm >= 900 && hm <= 1530) return { text: "장중", cls: "" };
  return { text: "장마감", cls: "closed" };
}

function statusChip(q) {
  if (q.marketState) {
    const map = {
      REGULAR: { text: "장중", cls: "" },
      CLOSED: { text: "장마감", cls: "closed" },
      PRE: { text: "장전", cls: "after" },
      PREPRE: { text: "장전", cls: "after" },
      POST: { text: "시간외", cls: "after" },
      POSTPOST: { text: "시간외", cls: "after" }
    };
    if (map[q.marketState]) return map[q.marketState];
  }
  if (q.session === "afterMarket") return { text: "시간외", cls: "after" };
  if (q.session === "preMarket") return { text: "장전", cls: "after" };
  if (q.status === "OPEN") return { text: "장중", cls: "" };
  if (q.status === "CLOSE") return { text: "장마감", cls: "closed" };
  return kstMarketChip();
}

function cardHTML(h) {
  const q = state.quotes[h.code];
  const cost = h.shares * h.avg;
  if (!q) {
    return `
      <div class="stock-card" data-code="${h.code}">
        <div class="sc-top">
          <div><span class="sc-name">${esc(h.name)}</span><span class="sc-code">${h.code}</span></div>
          <span class="sc-status closed">불러오는 중</span>
        </div>
        <div class="sc-price-row"><span class="skeleton" style="width:120px;height:22px"></span></div>
        <div class="sc-rows">
          <span class="k">보유</span><span class="v">${fmt(h.shares)}주</span>
          <span class="k">평단가</span><span class="v">${won(h.avg)}</span>
          <span class="k">매수금액</span><span class="v">${won(cost)}</span>
        </div>
      </div>`;
  }
  const value = q.price * h.shares;
  const pl = value - cost;
  const rate = cost ? (pl / cost) * 100 : 0;
  const dirCls = q.dir > 0 ? "up" : q.dir < 0 ? "down" : "flat";
  const arrow = q.dir > 0 ? "▲" : q.dir < 0 ? "▼" : "–";
  const chip = statusChip(q);
  const stale = q.stale ? `<div class="stale">방금 시세를 못 받아 마지막 값을 보여줘요</div>` : "";
  return `
    <div class="stock-card" data-code="${h.code}">
      <div class="sc-top">
        <div>
          <span class="sc-name">${esc(h.name)}</span><span class="sc-code">${h.code}</span>
          ${h.sub ? `<span class="sc-code">${esc(h.sub)}</span>` : ""}
        </div>
        <span class="sc-status ${chip.cls}">${esc(chip.text)}</span>
      </div>
      <div class="sc-price-row">
        <span class="sc-price ${dirCls}">${fmt(q.price)}<span class="unit">원</span></span>
        <span class="sc-chg ${dirCls}">${arrow} ${fmt(Math.abs(q.diff))} (${pct(q.ratio)})</span>
      </div>
      <div class="sc-rows">
        <span class="k">보유</span><span class="v">${fmt(h.shares)}주</span>
        <span class="k">평단가</span><span class="v">${won(h.avg)}</span>
        <span class="k">매수금액</span><span class="v">${won(cost)}</span>
        <span class="k">평가금액</span><span class="v big">${won(value)}</span>
        <span class="k">평가손익</span><span class="v big ${pl > 0 ? "up" : pl < 0 ? "down" : "flat"}">${signed(pl)}원</span>
        <span class="k">수익률</span><span class="v ${rate > 0 ? "up" : rate < 0 ? "down" : "flat"}">${pct(rate)}</span>
      </div>
      ${stale}
    </div>`;
}

function renderStocks() {
  stockCards.innerHTML = HOLDINGS.map(cardHTML).join("");
  let cost = 0, value = 0, anyMissing = false;
  HOLDINGS.forEach((h) => {
    const c = h.shares * h.avg;
    cost += c;
    const q = state.quotes[h.code];
    if (q) value += q.price * h.shares;
    else { value += c; anyMissing = true; }
  });
  const pl = value - cost;
  const rate = cost ? (pl / cost) * 100 : 0;
  stockTotal.innerHTML = `
    <h3>합계 ${anyMissing ? "(일부 시세 미수신)" : ""}</h3>
    <div class="tot-grid">
      <div><div class="k">총 매수금액</div><div class="v">${won(cost)}</div></div>
      <div><div class="k">총 평가금액</div><div class="v">${won(value)}</div></div>
      <div><div class="k">총 평가손익</div><div class="v ${pl > 0 ? "up" : pl < 0 ? "down" : "flat"}">${signed(pl)}원</div></div>
      <div><div class="k">총 수익률</div><div class="v ${rate > 0 ? "up" : rate < 0 ? "down" : "flat"}">${pct(rate)}</div></div>
    </div>`;
  if (state.lastFetch) {
    const t = new Date(state.lastFetch);
    stockUpdated.textContent = `${timeFmt.format(t)} 기준${state.sourceNote ? " · " + state.sourceNote : ""}`;
  }
  $("stockSource").textContent = state.sourceNote
    ? `시세 출처: ${state.sourceNote}${state.sourceNote === "야후 파이낸스" ? " · 한국장 시세는 최대 15분 지연될 수 있어요" : ""}`
    : "";
}

function cacheQuote(q) {
  try { localStorage.setItem(QUOTE_KEY + q.code, JSON.stringify({ ...q, at: Date.now() })); } catch {}
}
function readCache(code) {
  try {
    const raw = localStorage.getItem(QUOTE_KEY + code);
    if (!raw) return null;
    const q = JSON.parse(raw);
    if (!q || !Number.isFinite(q.price)) return null;
    return { ...q, stale: true };
  } catch { return null; }
}

async function refreshStocks(manual = false) {
  if (manual) {
    stockRefreshBtn.classList.add("spin");
    sfx.pop();
  }
  if (!Object.keys(state.quotes).length) {
    renderStocks();
    HOLDINGS.forEach((h) => {
      const cached = readCache(h.code);
      if (cached) { state.quotes[h.code] = cached; }
    });
    if (Object.keys(state.quotes).length) renderStocks();
  }
  let got = 0;
  await Promise.all(HOLDINGS.map(async (h) => {
    const q = await getQuote(h.code, h.market).catch(() => null);
    if (q) {
      state.quotes[h.code] = q;
      cacheQuote(q);
      got += 1;
    } else if (state.quotes[h.code]) {
      state.quotes[h.code] = { ...state.quotes[h.code], stale: true };
    }
    renderStocks();
  }));
  if (got) state.lastFetch = Date.now();
  else if (!state.lastFetch) {
    stockUpdated.textContent = "시세 연결 실패 — ↻ 로 다시 시도";
  }
  renderStocks();
  stockRefreshBtn.classList.remove("spin");
  return got;
}

function startStocks() {
  if (stockTimer) return;
  refreshStocks();
  stockTimer = setInterval(() => {
    if (document.hidden) return;
    refreshStocks();
  }, 15000);
}
stockRefreshBtn.addEventListener("click", () => refreshStocks(true));

/* ============================================================
   화면 전환 / 진입
   ============================================================ */
function enterApp() {
  if (state.entered) return;
  state.entered = true;
  appView.hidden = false;
  lockView.hidden = true;
  lockView.classList.remove("fade");
  doorStage.classList.remove("open", "unlocked", "err");
  resetLock();
  suppressAuto = false;
  ensureNickname();
  subscribeChat();
  subscribeNotice();
  startStocks();
  applyTab(state.tab);
}

function stopSubs() {
  if (unsubMsgs) { unsubMsgs(); unsubMsgs = null; }
  if (unsubNotice) { unsubNotice(); unsubNotice = null; }
  if (stockTimer) { clearInterval(stockTimer); stockTimer = null; }
  state.messages = [];
  state.notice = null;
  state.quotes = {};
  shopSlot.innerHTML = "";
  noticeSlot.innerHTML = "";
}

$("logoutBtn").addEventListener("click", async () => {
  if (!window.confirm("문을 잠그고 나갈까요?\n(다시 들어오려면 비밀번호가 필요해요)")) return;
  sfx.lock();
  try { await signOut(auth); } catch (e) {}
  stopSubs();
  showLock();
  toast("🔒 문을 잠갔어요");
});

onAuthStateChanged(auth, (user) => {
  if (user) {
    if (suppressAuto) return;
    if (!state.entered) {
      // 저장된 세션으로 입장
      enterApp();
    }
  } else {
    if (state.entered) stopSubs();
    state.entered = false;
    appView.hidden = true;
    if (lockView.hidden) showLock();
  }
});

/* 모바일 탭 */
function applyTab(tab) {
  state.tab = tab;
  [...$("mobileTabs").children].forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  $("chatPanel").classList.toggle("active", tab === "chat");
  $("stockPanel").classList.toggle("active", tab === "stock");
  if (tab === "chat") {
    requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });
  }
}
$("mobileTabs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tab]");
  if (!b) return;
  applyTab(b.dataset.tab);
});

/* 토스트 */
let toastTimer = null;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  requestAnimationFrame(() => toastEl.classList.add("show"));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove("show");
    setTimeout(() => { toastEl.hidden = true; }, 240);
  }, 2200);
}

/* 시작 */
resetLock();
applyTab("chat");
