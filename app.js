/* Vision 2027 · savings vision board
   Everything is stored in localStorage under STORE_KEY. */

const STORE_KEY = "vb2027:v1";
const COLORS = ["#e4572e", "#f3a712", "#6b8f71", "#4f74b0", "#f09bb3", "#a48fd1", "#2a211d"];
const EMOJIS = ["🛵", "🛴", "🏍️", "🚲", "✈️", "🏡", "🚗", "💻", "📱", "🎓", "💍", "🛟", "🌴", "📷", "🎸", "👶", "🐶", "💪", "📚", "🏝️", "💎"];
const MANTRAS = [
  "I am building a life I don't need a vacation from.",
  "Small deposits, giant dreams.",
  "Future me is already proud.",
  "I pay myself first.",
  "Money flows to me with ease and stays with intention.",
  "Every 'no' to a want is a 'yes' to a dream.",
  "Slow money is still money.",
  "I am the CEO of my savings.",
  "2027: soft life, strong savings.",
  "Consistency over intensity.",
];

const DEFAULT_CURRENCY = "₹";

const seedGoals = () => [
  { id: uid(), title: "Japan in cherry blossom season", emoji: "🌸", target: 250000, saved: 80000, deadline: "2027-03-25", color: COLORS[4], image: "", note: "ramen, temples & sakura" },
  { id: uid(), title: "Emergency fund", emoji: "🛟", target: 300000, saved: 120000, deadline: "2027-12-31", color: COLORS[2], image: "", note: "peace of mind is priceless" },
  { id: uid(), title: "New laptop", emoji: "💻", target: 90000, saved: 90000, deadline: "2027-06-30", color: COLORS[3], image: "", note: "for the side hustle" },
  { id: uid(), title: "Dream home fund", emoji: "🏡", target: 1000000, saved: 150000, deadline: "2027-12-31", color: COLORS[1], image: "", note: "a balcony full of plants" },
];

function uid() { return Math.random().toString(36).slice(2, 10); }

/* ---------------- State ---------------- */
let state = load();

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return migrateToRupees(normalize(JSON.parse(raw)));
  } catch (e) { console.warn("Could not load saved data", e); }
  return { currency: DEFAULT_CURRENCY, goals: seedGoals(), challenge: { base: 100, done: [] }, log: [] };
}
// Earlier versions started in dollars with dollar-sized sample goals.
// If the board is still those untouched samples, swap in the rupee ones.
function migrateToRupees(s) {
  const oldSeed = [4000, 6000, 1500, 20000];
  const untouched = s.currency === "$" && s.goals.length === 4 &&
    s.goals.every((g, i) => g.target === oldSeed[i]) && s.challenge.done.length === 0;
  if (untouched) return { currency: DEFAULT_CURRENCY, goals: seedGoals(), challenge: { base: 100, done: [] }, log: [] };
  return s;
}
function normalize(s) {
  return {
    currency: typeof s.currency === "string" ? s.currency : DEFAULT_CURRENCY,
    goals: Array.isArray(s.goals) ? s.goals.filter(g => g && g.title).map(g => ({
      id: String(g.id || uid()),
      title: String(g.title).slice(0, 40),
      emoji: String(g.emoji || "✨").slice(0, 4),
      target: Math.max(1, Number(g.target) || 1),
      saved: Math.max(0, Number(g.saved) || 0),
      deadline: /^\d{4}-\d{2}-\d{2}$/.test(g.deadline) ? g.deadline : "2027-12-31",
      color: COLORS.includes(g.color) ? g.color : COLORS[0],
      image: typeof g.image === "string" && g.image.startsWith("data:image/") ? g.image : "",
      note: typeof g.note === "string" ? g.note.slice(0, 80) : "",
    })) : [],
    log: Array.isArray(s.log) ? s.log.filter(e => e && typeof e.g === "string" && Number.isFinite(e.a) && /^\d{4}-\d{2}-\d{2}$/.test(e.d)).slice(-1000) : [],
    challenge: {
      base: Math.max(1, Number(s.challenge?.base) || 100),
      done: Array.isArray(s.challenge?.done) ? s.challenge.done.filter(n => Number.isInteger(n) && n >= 1 && n <= 52) : [],
    },
  };
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (e) { if (!cloud.ready) toast("Couldn't save in this browser. Use Copy backup to keep your data."); }
  scheduleCloudSave();
}

/* ---------------- Account storage ----------------
   On the hosted claude.ai page each signed-in person gets a private board
   at data/users/<their id>/: one "board" document for goals and settings,
   plus one "img-<goalId>" document per photo (keeps each doc well under
   the 256 KiB limit). Anywhere else (localhost, a file) we fall back to
   localStorage only. */
const SESSION = uid() + uid(); // tells this tab's own saves apart from other devices
const cloud = { ready: false, col: null, imgs: {}, timer: null, chain: Promise.resolve(), readOnly: false, lastSig: "", unsub: null };

const SYNC_SHORT = { cloud: "Saved ✓", busy: "Saving…", warn: "Not synced", local: "This device" };
function setSync(mode, text) {
  const s = $("#sync");
  s.dataset.mode = mode;
  s.dataset.short = SYNC_SHORT[mode] || "";
  s.textContent = text;
  s.title = text;
}

function imagesFrom(docs) {
  const imgs = {};
  for (const [k, v] of Object.entries(docs)) {
    if (k.startsWith("img-") && typeof v?.src === "string") imgs[k.slice(4)] = v.src;
  }
  return imgs;
}
function signature(docs) {
  const imgs = imagesFrom(docs);
  return (docs.board?.savedAt || "") + "|" + Object.keys(imgs).sort().map(k => k + ":" + imgs[k].length).join(",");
}

function applyRemote(docs) {
  const board = docs.board.state;
  const imgs = imagesFrom(docs);
  state = normalize({ ...board, goals: (board.goals || []).map(g => ({ ...g, image: imgs[g.id] || "" })) });
  cloud.imgs = Object.fromEntries(state.goals.filter(g => g.image).map(g => [g.id, g.image]));
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch {}
  renderAll();
}

async function initCloud() {
  if (!window.claude || typeof window.claude.use !== "function") {
    setSync("local", "Saved on this device");
    return;
  }
  // Hold the page still until the account answers, so a quick tap on a
  // fresh phone can't overwrite the real board with the example one.
  document.body.classList.add("loading-board");
  const release = () => document.body.classList.remove("loading-board");
  setSync("busy", "Loading your board…");
  const slow = setTimeout(() => {
    release();
    setSync("warn", "Account not reachable yet, saving on this device");
  }, 10000);
  const giveUp = (msg) => { clearTimeout(slow); release(); setSync("warn", msg); };

  try {
    const [db, user] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
    const id = db && user ? await user.id() : null;
    if (!id) {
      clearTimeout(slow); release();
      setSync("local", "Sign in to claude.ai to save to your account");
      return;
    }
    user.me().then(p => {
      const first = (p && p.name || "").trim().split(/\s+/)[0];
      if (first) $("#kicker").textContent = `${first}'s savings vision board`;
    }).catch(() => {});

    cloud.col = db.collection("data/users/" + id);
    // One live listener: loads the board, then keeps phone and computer in step.
    cloud.unsub = cloud.col.onSnapshot(qs => {
      if (qs.metadata.hasPendingWrites) return; // our own save echoing back
      const docs = Object.fromEntries(qs.docs.map(d => [d.id, d.data()]));
      const sig = signature(docs);

      if (!cloud.ready) {
        if (qs.metadata.fromCache) {
          if (docs.board?.state) applyRemote(docs); // show last-known copy while we wait
          return;
        }
        const wasLocal = !document.body.classList.contains("loading-board");
        clearTimeout(slow); release();
        cloud.ready = true;
        cloud.lastSig = sig;
        if (docs.board?.state) {
          applyRemote(docs); // the account always wins over this browser's copy
          if (wasLocal) toast("Loaded your board from your account");
          setSync("cloud", "Saved to your account");
        } else {
          // First time with this account: move this browser's board into it.
          cloud.imgs = imagesFrom(docs);
          queueCloudWrite();
        }
        return;
      }

      if (sig === cloud.lastSig) return;
      cloud.lastSig = sig;
      if (docs.board?.state && docs.board.by !== SESSION) {
        applyRemote(docs);
        toast("Updated from your other device ✦");
      }
    }, err => {
      console.warn("Account listener stopped", err);
      if (!cloud.ready) giveUp("Couldn't reach your account, saving on this device");
      else setSync("warn", "Lost connection to your account, refresh to reconnect");
    });
  } catch (e) {
    console.warn("Account storage unavailable", e);
    giveUp("Couldn't reach your account, saving on this device");
  }
}

function scheduleCloudSave() {
  if (!cloud.ready || cloud.readOnly) return;
  setSync("busy", "Saving…");
  clearTimeout(cloud.timer);
  cloud.timer = setTimeout(queueCloudWrite, 500);
}

// One write at a time: each save waits for the previous one.
function queueCloudWrite() {
  cloud.chain = cloud.chain.then(writeCloud, writeCloud);
  return cloud.chain;
}

async function writeCloud() {
  if (!cloud.ready || cloud.readOnly) return;
  try {
    const board = { ...state, goals: state.goals.map(({ image, ...g }) => g) };
    await cloud.col.doc("board").set({ state: board, savedAt: new Date().toISOString(), by: SESSION });
    for (const g of state.goals) {
      if ((cloud.imgs[g.id] || "") === g.image) continue;
      if (g.image) await cloud.col.doc("img-" + g.id).set({ src: g.image });
      else await cloud.col.doc("img-" + g.id).delete();
      if (g.image) cloud.imgs[g.id] = g.image; else delete cloud.imgs[g.id];
    }
    for (const gid of Object.keys(cloud.imgs)) {
      if (state.goals.some(g => g.id === gid)) continue;
      await cloud.col.doc("img-" + gid).delete();
      delete cloud.imgs[gid];
    }
    setSync("cloud", "Saved to your account");
  } catch (e) {
    console.warn("Cloud save failed", e);
    if (e?.code === "invalid_argument") {
      cloud.readOnly = true;
      setSync("warn", "You can view this board but not save to it");
    } else if (e?.code === "quota_exceeded") {
      setSync("warn", "Account storage is full, try removing some photos");
    } else {
      setSync("warn", "Not saved to your account yet, will retry on your next change");
    }
  }
}

/* ---------------- Helpers ---------------- */
const $ = (sel) => document.querySelector(sel);
function money(n) {
  const v = Math.round(n * 100) / 100;
  const opts = Number.isInteger(v) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  // Rupees use Indian grouping: 1,00,000 rather than 100,000
  const locale = state.currency === "₹" ? "en-IN" : undefined;
  return state.currency + v.toLocaleString(locale, opts);
}
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k === "style") Object.assign(node.style, v);
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) node.append(c);
  return node;
}
function monthsUntil(dateStr) {
  const end = new Date(dateStr + "T23:59:59");
  return (end - new Date()) / (1000 * 60 * 60 * 24 * 30.44);
}
function tiltFor(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return ((Math.abs(h) % 70) / 10 - 3.5).toFixed(1) + "deg";
}
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 2800);
}

/* ---------------- Render ---------------- */
function renderAll() {
  $("#currency").value = state.currency;
  renderStats();
  renderBoard();
  renderJar();
  renderChallenge();
  renderMonth();
}

/* ---------------- Monthly savings (Dec 2026 – Dec 2027) ---------------- */
const PLAN_MONTHS = Array.from({ length: 13 }, (_, i) => {
  const d = new Date(2026, 11 + i, 1);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
});
function localDate(d = new Date()) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
const currentKey = () => localDate().slice(0, 7);
const keyDate = k => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, 1);
const monthLabel = (k, opts = { month: "long", year: "numeric" }) => keyDate(k).toLocaleDateString(undefined, opts);
let selectedMonth = (() => {
  const k = currentKey();
  return k < PLAN_MONTHS[0] ? PLAN_MONTHS[0] : k > PLAN_MONTHS.at(-1) ? PLAN_MONTHS.at(-1) : k;
})();

function logMove(goalId, amt, date = localDate()) {
  amt = Math.round(amt * 100) / 100;
  if (!amt) return;
  state.log.push({ g: goalId, a: amt, d: date });
  if (state.log.length > 1000) state.log.splice(0, state.log.length - 1000);
}

// Whole calendar months from month a to month b, counting both ("2026-12".."2027-03" = 4).
const monthSpan = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7)) + 1;

// Targets per goal:
// - this month (and past months): what was left at the start of that month,
//   split evenly over the months up to the goal's date. Money saved that
//   month counts against it, so the number stays fixed all month.
// - future months: the same even split worked out from this month, so the
//   plan shows a steady amount every month until each goal's date.
function monthPlan(key = currentKey()) {
  const nowKey = currentKey();
  const base = key > nowKey ? nowKey : key;
  const from = base + "-01";
  const rows = state.goals.map(g => {
    const mine = state.log.filter(e => e.g === g.id);
    const inMonth = mine.filter(e => e.d.startsWith(key)).reduce((a, e) => a + e.a, 0);
    const sinceBase = mine.filter(e => e.d >= from).reduce((a, e) => a + e.a, 0);
    const startLeft = Math.max(0, g.target - (g.saved - sinceBase));
    const dueKey = g.deadline.slice(0, 7);
    const ended = dueKey < key;
    const span = Math.max(1, monthSpan(base, dueKey));
    const target = startLeft <= 0 || ended ? 0 : Math.ceil(startLeft / span);
    return { g, thisMonth: inMonth, target, left: Math.max(0, target - inMonth), ended: ended && g.saved < g.target };
  });
  const sum = k => rows.reduce((a, r) => a + r[k], 0);
  const saved = sum("thisMonth"), target = sum("target");
  return { key, rows, saved, target, left: Math.max(0, target - saved) };
}

function renderMonth() {
  const key = selectedMonth;
  const nowKey = currentKey();
  const isNow = key === nowKey, isPast = key < nowKey;
  const p = monthPlan(key);
  const short = monthLabel(key, { month: "short" });

  $("#monthName").textContent = monthLabel(key) + (isNow ? " · now" : "");
  $("#monthPrev").disabled = key === PLAN_MONTHS[0];
  $("#monthNext").disabled = key === PLAN_MONTHS.at(-1);

  const cols = [
    [isNow ? "Saved this month" : `Saved in ${short}`, money(p.saved), "got"],
    [`Target for ${short}`, money(p.target), ""],
    [p.left ? "Still to save" : "Target hit! 🎉", money(p.left), "need"],
  ];
  $("#monthCols").replaceChildren(...cols.map(([l, v, cls]) =>
    el("div", { class: "mcol " + cls }, el("small", { text: l }), el("b", { text: v }))));
  const pct = p.target ? Math.min(100, Math.max(0, (p.saved / p.target) * 100)) : (p.saved > 0 ? 100 : 0);
  $("#monthFill").style.width = pct + "%";

  const now = new Date();
  const daysInMonth = new Date(keyDate(key).getFullYear(), keyDate(key).getMonth() + 1, 0).getDate();
  const daysLeft = isNow ? daysInMonth - now.getDate() + 1 : daysInMonth;
  let line;
  if (!p.target && !p.saved) line = "Nothing planned for this month.";
  else if (!p.left) line = `Target for ${short} reached. Anything extra gets you there sooner.`;
  else if (isPast) line = `${monthLabel(key)} is over: you saved ${money(p.saved)} of ${money(p.target)} (${Math.floor(pct)}%).`;
  else if (isNow) line = `${Math.floor(pct)}% done · ${daysLeft} day${daysLeft === 1 ? "" : "s"} left · about ${money(Math.ceil(p.left / daysLeft))} a day`;
  else line = `Plan for ${monthLabel(key)}: save ${money(p.left)}, about ${money(Math.ceil(p.left / daysLeft))} a day.`;
  $("#monthLine").textContent = line;

  // Entries for the selected month, newest first, each removable
  const entries = state.log.map((e, i) => ({ ...e, i })).filter(e => e.d.startsWith(key)).sort((a, b) => b.d.localeCompare(a.d) || b.i - a.i);
  const list = $("#monthEntries");
  list.replaceChildren(el("h3", { class: "month-h3", text: `Entries in ${monthLabel(key)}` }));
  if (!entries.length) {
    list.append(el("p", { class: "muted", text: "Nothing entered for this month yet. Tap + Add savings to record it." }));
  } else {
    for (const e of entries) {
      const g = state.goals.find(x => x.id === e.g);
      list.append(el("div", { class: "mentry" },
        el("span", { class: "mentry-date", text: new Date(e.d + "T00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" }) }),
        el("span", { class: "mentry-goal", text: g ? `${g.emoji} ${g.title}` : "Removed goal" }),
        el("b", { class: e.a < 0 ? "neg" : "", text: (e.a < 0 ? "−" : "+") + money(Math.abs(e.a)) }),
        el("button", { class: "icon-btn small-x", "aria-label": "Delete this entry", title: "Delete entry", onclick: () => deleteEntry(e.i), text: "✕" })));
    }
  }

  // Per-goal breakdown with a quick add
  const head = el("div", { class: "mrow mhead" },
    el("span", { text: "Goal" }), el("span", { text: `Saved in ${short}` }), el("span", { text: "Target" }), el("span", { text: "Still to save" }), el("span"));
  const rows = p.rows.map(r => el("div", { class: "mrow" + (r.left ? "" : " done") },
    el("span", { class: "mgoal", text: `${r.g.emoji} ${r.g.title}` }),
    el("span", { "data-l": `Saved in ${short}`, text: money(r.thisMonth) }),
    el("span", { "data-l": "Target", text: r.target ? money(r.target) : "—" }),
    el("span", { "data-l": "Still to save", class: "mleft", text: r.ended ? "Date passed" : r.target ? (r.left ? money(r.left) : "Done ✓") : (r.g.saved >= r.g.target ? "Funded ✓" : "—") }),
    el("button", { class: "btn btn-ghost small madd", onclick: () => openMonthDialog(r.g.id), text: "+ Add", "aria-label": `Add savings for ${r.g.title} in ${monthLabel(key)}` })));
  $("#monthTable").replaceChildren(head, ...(rows.length ? rows : [el("p", { class: "muted", text: "Pin a dream on the board to get a monthly plan." })]));

  // All 13 months at a glance; tap one to open it
  $("#monthBars").replaceChildren(...PLAN_MONTHS.map(k => {
    const mp = monthPlan(k);
    const done = mp.target ? mp.saved >= mp.target : mp.saved > 0;
    const w = mp.target ? Math.min(100, Math.max(0, (mp.saved / mp.target) * 100)) : (mp.saved > 0 ? 100 : 0);
    return el("button", {
      type: "button",
      class: "mbar" + (k === key ? " sel" : "") + (k === nowKey ? " now" : "") + (done ? " hit" : ""),
      "aria-pressed": String(k === key),
      "aria-label": `${monthLabel(k)}: saved ${money(mp.saved)} of ${money(mp.target)}`,
      onclick: () => { selectedMonth = k; renderMonth(); },
    },
      el("span", { class: "mbar-label", text: monthLabel(k, { month: "short", year: "2-digit" }) }),
      el("span", { class: "mbar-track" }, el("span", { class: "mbar-fill", style: { width: w + "%" } })),
      el("span", { class: "mbar-val" }, el("b", { text: money(mp.saved) }), el("small", { text: " / " + money(mp.target) })));
  }));
}

function deleteEntry(i) {
  const e = state.log[i];
  if (!e) return;
  const g = state.goals.find(x => x.id === e.g);
  if (g) g.saved = Math.max(0, g.saved - e.a);
  state.log.splice(i, 1);
  commit();
  toast("Entry deleted");
}

function openMonthDialog(goalId = null) {
  if (!state.goals.length) { toast("Pin a dream on the board first"); return; }
  const f = $("#monthForm");
  f.reset();
  const ms = f.elements.month, gs = f.elements.goal;
  ms.replaceChildren(...PLAN_MONTHS.map(k => el("option", { value: k, text: monthLabel(k) })));
  ms.value = selectedMonth;
  gs.replaceChildren(...state.goals.map(g => el("option", { value: g.id, text: `${g.emoji} ${g.title}` })));
  if (goalId) gs.value = goalId;
  $("#monthDialog").showModal();
  f.elements.amount.focus();
}

$("#monthDialog").addEventListener("close", () => {
  const action = $("#monthDialog").returnValue;
  if (action !== "add" && action !== "withdraw") return;
  const f = $("#monthForm").elements;
  const g = state.goals.find(x => x.id === f.goal.value);
  const amt = Math.abs(Number(f.amount.value));
  const key = f.month.value;
  if (!g || !amt || !PLAN_MONTHS.includes(key)) return;
  // Date the entry today if it's this month, otherwise the 1st of that month
  const date = key === currentKey() ? localDate() : key + "-01";
  const wasDone = g.saved >= g.target;
  const before = g.saved;
  g.saved = action === "add" ? g.saved + amt : Math.max(0, g.saved - amt);
  logMove(g.id, g.saved - before, date);
  selectedMonth = key;
  if (action === "add") dropCoin();
  if (!wasDone && g.saved >= g.target) { confetti(); toast(`🎉 "${g.title}" is FULLY FUNDED!`); }
  else toast(`${action === "add" ? "+" : "−"}${money(amt)} for ${g.title} in ${monthLabel(key)}`);
  commit();
});

$("#addMonthBtn").addEventListener("click", () => openMonthDialog());
$("#monthPrev").addEventListener("click", () => {
  const i = PLAN_MONTHS.indexOf(selectedMonth);
  if (i > 0) { selectedMonth = PLAN_MONTHS[i - 1]; renderMonth(); }
});
$("#monthNext").addEventListener("click", () => {
  const i = PLAN_MONTHS.indexOf(selectedMonth);
  if (i < PLAN_MONTHS.length - 1) { selectedMonth = PLAN_MONTHS[i + 1]; renderMonth(); }
});

function renderStats() {
  const saved = state.goals.reduce((a, g) => a + g.saved, 0);
  const target = state.goals.reduce((a, g) => a + g.target, 0);
  const done = state.goals.filter(g => g.saved >= g.target).length;
  const perMonth = state.goals.reduce((a, g) => {
    const left = g.target - g.saved;
    if (left <= 0) return a;
    return a + left / Math.max(1, monthsUntil(g.deadline));
  }, 0);
  $("#st-saved").textContent = money(saved);
  $("#st-togo").textContent = money(Math.max(0, target - saved));
  $("#st-done").textContent = `${done}/${state.goals.length}`;
  $("#st-month").textContent = money(monthPlan().target);
}

function renderBoard() {
  const wrap = $("#cards");
  wrap.replaceChildren();
  state.goals.forEach((g, i) => wrap.append(goalCard(g, i)));
  wrap.append(el("button", { class: "add-card", onclick: () => openGoalDialog() },
    el("div", {}, el("span", { text: "+" }), "pin a new dream")));
}

function goalCard(g, i) {
  const pct = Math.min(100, (g.saved / g.target) * 100);
  const left = Math.max(0, g.target - g.saved);
  const months = monthsUntil(g.deadline);
  const done = g.saved >= g.target;

  let plan;
  if (done) plan = el("p", { class: "plan" }, "🎉 Fully funded — go live it!");
  else if (months <= 0) plan = el("p", { class: "plan" }, "Target date passed · ", el("strong", { text: money(left) }), " to go");
  else {
    const perMonth = left / Math.max(1, monthSpan(currentKey(), g.deadline.slice(0, 7)));
    const perWeek = left / Math.max(1, months * 4.345);
    plan = el("p", { class: "plan" },
      el("strong", { text: money(Math.ceil(perMonth)) }), "/month · ",
      el("strong", { text: money(Math.ceil(perWeek)) }), "/week",
      el("br"),
      "by " + new Date(g.deadline + "T00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }));
  }

  const pic = el("div", { class: "card-pic" }, el("span", { class: "emoji", text: g.emoji }));
  if (g.image) {
    const img = el("img", { src: g.image, alt: g.title, loading: "lazy", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => img.remove());
    pic.append(img);
  }
  pic.append(el("span", { class: "pct", text: Math.floor(pct) + "%" }));

  const card = el("article", {
    class: "card",
    style: { animationDelay: i * 60 + "ms" },
  },
    pic,
    el("h3", { text: g.title }),
    g.note ? el("p", { class: "note", text: g.note }) : null,
    el("div", { class: "amounts" },
      el("button", { type: "button", class: "got", title: "Edit collected amount", "aria-label": "Edit collected amount for " + g.title, onclick: () => openGoalDialog(g.id, "saved") },
        el("small", { text: "Collected ✎" }), el("b", { text: money(g.saved) })),
      el("div", { class: "need" }, el("small", { text: "Needed" }), el("b", { text: money(left) }))),
    el("p", { class: "goal-line", text: "Goal " + money(g.target) }),
    el("div", { class: "progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": Math.floor(pct), "aria-label": g.title + " progress" },
      el("span")),
    plan,
    el("div", { class: "card-actions" },
      el("button", { class: "btn add", onclick: () => openDeposit(g.id), text: done ? "+ Add extra" : "+ Add money" }),
      el("button", { class: "icon-btn", title: "Edit", "aria-label": "Edit " + g.title, onclick: () => openGoalDialog(g.id), text: "✎" }),
      el("button", { class: "icon-btn", title: "Remove", "aria-label": "Remove " + g.title, onclick: () => removeGoal(g.id), text: "✕" }),
    ),
    done ? el("div", { class: "stamp", text: "ACHIEVED" }) : null,
  );
  // custom properties need setProperty
  card.style.setProperty("--tilt", tiltFor(g.id));
  card.style.setProperty("--accent", g.color);
  requestAnimationFrame(() => { card.querySelector(".progress span").style.width = pct + "%"; });
  return card;
}

function renderJar() {
  const saved = state.goals.reduce((a, g) => a + g.saved, 0);
  const target = state.goals.reduce((a, g) => a + g.target, 0);
  const pct = target ? Math.min(1, saved / target) : 0;
  const top = 250 - 6 - pct * 184; // liquid surface y inside the jar
  $("#liquid").style.transform = `translateY(${top}px)`;
  $("#jarPct").textContent = Math.round(pct * 100) + "%";

  const lines = [
    [0, "An empty jar is just a beginning."],
    [0.1, "The first coins are the bravest."],
    [0.3, "Look at you, building momentum!"],
    [0.5, "Halfway there — keep stacking."],
    [0.75, "So close you can taste it."],
    [1, "Jar full. Dreams funded. ✦"],
  ];
  $("#jarLine").textContent = lines.filter(([t]) => pct >= t).pop()[1];
  $("#jarDetail").textContent = target
    ? `${money(saved)} saved across ${state.goals.length} dream${state.goals.length === 1 ? "" : "s"}, out of ${money(target)} total.`
    : "Pin your first dream on the board to start filling the jar.";

  const legend = $("#jarLegend");
  legend.replaceChildren(...state.goals.map(g => {
    const p = Math.min(100, (g.saved / g.target) * 100);
    return el("div", { class: "legend-row" },
      el("span", { class: "dot", style: { background: g.color } }),
      el("span", { text: `${g.emoji} ${g.title}` }),
      el("b", { text: Math.floor(p) + "%" }),
      el("div", { class: "legend-bar" }, el("span", { style: { width: p + "%", background: g.color } })),
    );
  }));
}

function weekOfChallenge() {
  // Week 1 starts Jan 1 2027; before that we highlight week 1.
  const start = new Date("2027-01-01T00:00:00");
  const w = Math.floor((new Date() - start) / (7 * 864e5)) + 1;
  return Math.min(52, Math.max(1, w));
}

function renderChallenge() {
  const { base, done } = state.challenge;
  $("#challengeBase").value = base;
  const total = base * (52 * 53) / 2;
  const savedAmt = done.reduce((a, w) => a + w * base, 0);
  $("#chFill").style.width = (savedAmt / total) * 100 + "%";
  $("#chSaved").textContent = money(savedAmt);
  $("#chTotal").textContent = money(total);
  $("#chCount").textContent = done.length;

  const current = weekOfChallenge();
  const grid = $("#envelopes");
  grid.replaceChildren();
  for (let w = 1; w <= 52; w++) {
    const isDone = done.includes(w);
    grid.append(el("button", {
      class: "env" + (isDone ? " done" : "") + (w === current ? " current" : ""),
      "aria-pressed": String(isDone),
      "aria-label": `Week ${w}, ${money(w * base)}${isDone ? ", saved" : ""}`,
      onclick: () => toggleWeek(w),
    }, el("small", { text: "wk " + w }), el("b", { text: money(w * base) })));
  }
}

/* ---------------- Actions ---------------- */
let editingId = null;
let depositId = null;

let pendingImage = "";

// form.title / form.target are the form's own attributes, so always go through .elements
const goalFields = () => $("#goalForm").elements;

function setPendingImage(src) {
  pendingImage = src || "";
  $("#clearImg").hidden = !pendingImage;
}

function openGoalDialog(id = null, focusField = null) {
  editingId = id;
  const form = $("#goalForm");
  form.reset();
  const E = goalFields();
  const g = id ? state.goals.find(x => x.id === id) : null;
  $("#goalDialogTitle").textContent = g ? "Edit this dream" : "Pin a new dream";
  E.emoji.value = g?.emoji ?? "✨";
  E.title.value = g?.title ?? "";
  E.target.value = g?.target ?? "";
  E.saved.value = g ? Math.round(g.saved * 100) / 100 : 0;
  E.deadline.value = g?.deadline ?? "2027-12-31";
  E.note.value = g?.note ?? "";
  setPendingImage(g?.image);
  const color = g?.color ?? COLORS[state.goals.length % COLORS.length];
  form.querySelector(`input[name=color][value="${color}"]`).checked = true;
  updateGoalCols();
  $("#goalDialog").showModal();
  if (focusField) { E[focusField].focus(); E[focusField].select(); }
}

// Goal / Collected / Still needed boxes, shared by both dialogs
function renderMoneyCols(host, target, collected) {
  const needed = Math.max(0, target - collected);
  const cols = [
    ["Goal", money(target), ""],
    ["Collected", money(collected), "got"],
    [needed ? "Still needed" : "Fully funded!", money(needed), "need"],
  ];
  host.replaceChildren(...cols.map(([label, value, cls]) =>
    el("div", { class: "mcol " + cls }, el("small", { text: label }), el("b", { text: value }))));
}

function updateGoalCols() {
  const E = goalFields();
  const target = Math.max(0, Number(E.target.value) || 0);
  const collected = Math.max(0, Number(E.saved.value) || 0);
  renderMoneyCols($("#goalCols"), target, collected);
}
goalFields().target.addEventListener("input", updateGoalCols);
goalFields().saved.addEventListener("input", updateGoalCols);

// Shrink uploaded photos to a small JPEG data URL so they fit in localStorage
function readImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 640 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.78));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("bad image")); };
    img.src = url;
  });
}

goalFields().imageFile.addEventListener("change", async e => {
  const file = e.target.files[0];
  if (!file) return;
  try { setPendingImage(await readImage(file)); }
  catch { toast("Couldn't read that image, try a JPG or PNG."); }
});
$("#clearImg").addEventListener("click", () => {
  setPendingImage("");
  goalFields().imageFile.value = "";
});

$("#goalDialog").addEventListener("close", () => {
  if ($("#goalDialog").returnValue !== "save") return;
  const f = $("#goalForm");
  const E = goalFields();
  const data = {
    emoji: E.emoji.value.trim() || "✨",
    title: E.title.value.trim(),
    target: Math.max(1, Number(E.target.value)),
    deadline: E.deadline.value || "2027-12-31",
    color: f.querySelector("input[name=color]:checked")?.value || COLORS[0],
    image: pendingImage,
    note: E.note.value.trim(),
    saved: Math.max(0, Number(E.saved.value) || 0),
  };
  if (!data.title) return;
  if (editingId) {
    const g = state.goals.find(x => x.id === editingId);
    const wasDone = g.saved >= g.target;
    const prevSaved = g.saved;
    Object.assign(g, data);
    logMove(g.id, g.saved - prevSaved);
    if (!wasDone && g.saved >= g.target) { confetti(); toast(`🎉 "${g.title}" is FULLY FUNDED!`); }
    else toast("Dream updated ✎");
  } else {
    state.goals.push({ id: uid(), ...data });
    toast(`Pinned "${data.title}" to the board 📌`);
  }
  commit();
});

// In-page replacement for confirm(), which sandboxed viewers block
function askConfirm(text) {
  return new Promise(resolve => {
    const d = $("#confirmDialog");
    $("#confirmText").textContent = text;
    d.returnValue = "";
    d.addEventListener("close", () => resolve(d.returnValue === "ok"), { once: true });
    d.showModal();
  });
}

async function removeGoal(id) {
  const g = state.goals.find(x => x.id === id);
  if (!g || !(await askConfirm(`Unpin "${g.title}" from your board?`))) return;
  state.goals = state.goals.filter(x => x.id !== id);
  commit();
  toast("Dream unpinned");
}

function openDeposit(id) {
  depositId = id;
  const g = state.goals.find(x => x.id === id);
  const f = $("#depositForm");
  f.reset();
  $("#depositTitle").textContent = `${g.emoji} ${g.title}`;
  renderMoneyCols($("#depositCols"), g.target, g.saved);
  $("#depositAfter").textContent = "";
  const left = Math.max(0, g.target - g.saved);
  const amounts = [10, 50, 100, 500].map(n => n * (state.currency === "₹" || state.currency === "¥" ? 10 : 1));
  const quick = $("#quickAmounts");
  const pick = a => { f.amount.value = a; updateDepositAfter(); };
  quick.replaceChildren(...amounts.map(a => el("button", { type: "button", text: "+" + money(a), onclick: () => pick(a) })));
  if (left > 0) quick.append(el("button", { type: "button", text: "Finish it: " + money(left), onclick: () => pick(Math.round(left * 100) / 100) }));
  $("#depositDialog").showModal();
  f.amount.focus();
}

// Live preview of what Collected / Still needed become after this deposit
function updateDepositAfter() {
  const g = state.goals.find(x => x.id === depositId);
  const amt = Math.abs(Number($("#depositForm").amount.value) || 0);
  if (!g) return;
  if (!amt) {
    renderMoneyCols($("#depositCols"), g.target, g.saved);
    $("#depositAfter").textContent = "";
    return;
  }
  renderMoneyCols($("#depositCols"), g.target, g.saved + amt);
  $("#depositAfter").textContent =
    `Showing totals after adding ${money(amt)}. Now: ${money(g.saved)} collected, ${money(Math.max(0, g.target - g.saved))} needed.`;
}
$("#depositForm").amount.addEventListener("input", updateDepositAfter);
$("#editCollected").addEventListener("click", () => {
  const id = depositId;
  $("#depositDialog").close("cancel");
  openGoalDialog(id, "saved");
});

$("#depositDialog").addEventListener("close", () => {
  const action = $("#depositDialog").returnValue;
  if (action !== "add" && action !== "withdraw") return;
  const amt = Math.abs(Number($("#depositForm").amount.value));
  const g = state.goals.find(x => x.id === depositId);
  if (!g || !amt) return;
  const wasDone = g.saved >= g.target;
  if (action === "add") {
    g.saved += amt;
    logMove(g.id, amt);
    dropCoin();
    if (!wasDone && g.saved >= g.target) {
      confetti();
      toast(`🎉 "${g.title}" is FULLY FUNDED! You did it!`);
    } else toast(`+${money(amt)} toward ${g.emoji} ${g.title}`);
  } else {
    const before = g.saved;
    g.saved = Math.max(0, g.saved - amt);
    logMove(g.id, g.saved - before);
    toast(`−${money(amt)} from ${g.title}`);
  }
  commit();
});

function toggleWeek(w) {
  const d = state.challenge.done;
  const i = d.indexOf(w);
  if (i >= 0) d.splice(i, 1);
  else {
    d.push(w);
    if (d.length === 52) { confetti(); toast("🏆 52 weeks complete! Legendary."); }
    else toast(`Week ${w} sealed: +${money(w * state.challenge.base)} ✉️`);
  }
  commit();
}

function commit() { save(); renderAll(); }

/* ---------------- Fun stuff ---------------- */
function dropCoin() {
  const host = $("#coinDrop");
  for (let i = 0; i < 3; i++) {
    const c = el("div", { class: "coin", text: state.currency.trim().slice(0, 1) });
    c.style.animationDelay = i * 140 + "ms";
    c.style.left = 45 + Math.random() * 10 + "%";
    host.append(c);
    setTimeout(() => c.remove(), 1400 + i * 140);
  }
}

function confetti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const canvas = $("#confetti");
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  ctx.scale(dpr, dpr);
  const parts = Array.from({ length: 180 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 200,
    y: innerHeight * 0.35,
    vx: (Math.random() - 0.5) * 16,
    vy: Math.random() * -14 - 4,
    w: 6 + Math.random() * 8,
    h: 4 + Math.random() * 6,
    r: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3,
    c: COLORS[Math.floor(Math.random() * (COLORS.length - 1))],
  }));
  const start = performance.now();
  (function frame(t) {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += 0.35; p.vx *= 0.99;
      p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(p.r);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (t - start < 3500) requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, innerWidth, innerHeight);
  })(start);
}

function tickCountdown() {
  const now = new Date();
  const start27 = new Date("2027-01-01T00:00:00");
  const end27 = new Date("2028-01-01T00:00:00");
  let target, label;
  if (now < start27) { target = start27; label = "until 2027 begins ✦ get ready"; }
  else if (now < end27) { target = end27; label = "left in 2027 ✦ make them count"; }
  else { target = now; label = "2027 is a wrap. What a year!"; }
  const diff = Math.max(0, target - now);
  $("#cd-d").textContent = Math.floor(diff / 864e5);
  $("#cd-h").textContent = Math.floor(diff / 36e5) % 24;
  $("#cd-m").textContent = Math.floor(diff / 6e4) % 60;
  $("#cd-s").textContent = Math.floor(diff / 1e3) % 60;
  $("#cd-label").textContent = label;
}

let mantraIdx = 0;
function nextMantra() {
  const q = $("#mantraText");
  q.classList.add("fade");
  setTimeout(() => {
    mantraIdx = (mantraIdx + 1 + Math.floor(Math.random() * (MANTRAS.length - 1))) % MANTRAS.length;
    q.textContent = MANTRAS[mantraIdx];
    q.classList.remove("fade");
  }, 350);
}

/* ---------------- Wiring ---------------- */
function buildFormBits() {
  const picks = $("#emojiPicks");
  EMOJIS.forEach(e => picks.append(el("button", {
    type: "button", text: e, "aria-label": "Use " + e,
    onclick: () => { goalFields().emoji.value = e; },
  })));
  const sw = $("#swatchList");
  COLORS.forEach((c, i) => sw.append(el("label", {},
    el("input", { type: "radio", name: "color", value: c, "aria-label": "Colour " + (i + 1) }),
    el("span", { style: { background: c } }))));
}

$("#addGoalBtn").addEventListener("click", () => openGoalDialog());
$("#currency").addEventListener("change", e => { state.currency = e.target.value; commit(); });
$("#challengeBase").addEventListener("change", e => {
  state.challenge.base = Math.max(1, Number(e.target.value) || 1);
  commit();
});
$("#mantraBtn").addEventListener("click", nextMantra);

$("#exportBtn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(JSON.stringify(state));
    toast("Backup copied. Paste it into a .txt or .json file to keep it 💾");
  } catch {
    toast("Your browser blocked copying. Try again from a regular tab.");
  }
});
$("#importFile").addEventListener("change", async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    state = normalize(JSON.parse(await file.text()));
    commit();
    toast("Backup restored ✦");
  } catch {
    toast("That file doesn't look like a Vision 2027 backup.");
  }
  e.target.value = "";
});
$("#resetBtn").addEventListener("click", async () => {
  if (!(await askConfirm("Clear every dream, deposit and challenge week? This can't be undone."))) return;
  state = { currency: state.currency, goals: [], challenge: { base: 100, done: [] }, log: [] };
  commit();
  toast("Fresh board. Fresh start.");
});

buildFormBits();
renderAll();
initCloud();
tickCountdown();
setInterval(tickCountdown, 1000);
setInterval(() => { if (!document.hidden) nextMantra(); }, 9000);
