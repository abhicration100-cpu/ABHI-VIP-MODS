const express = require("express");
const TelegramBot = require("node-telegram-bot-api");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "public")));

const PORT = Number(process.env.PORT || 10000);
const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = String(process.env.ADMIN_ID || "");
const ADMIN_KEY = process.env.ADMIN_KEY || "";
const API_URL = process.env.API_URL || "https://draw.ar-lottery01.com/WinGo/WinGo_1M/GetHistoryIssuePage.json";
const POLL_MS = Math.max(5000, Number(process.env.POLL_MS || 10000));
const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "state.json");

if (!BOT_TOKEN) {
  console.error("Missing BOT_TOKEN environment variable.");
  process.exit(1);
}

fs.mkdirSync(DATA_DIR, { recursive: true });

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    return { subscribers: [], enabled: true, lastPeriod: null, pending: null, lastResult: null, stats: { win: 0, loss: 0, jackpot: 0 } };
  }
}
let state = loadState();
function saveState() {
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
function isAdmin(id) {
  return ADMIN_ID && String(id) === ADMIN_ID;
}
function auth(req, res, next) {
  const key = req.get("x-admin-key") || req.body?.adminKey;
  if (!ADMIN_KEY || key !== ADMIN_KEY) return res.status(401).json({ ok: false, error: "Unauthorized: check ADMIN_KEY." });
  next();
}
function toNum(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 9 ? n : null;
}
function pick(obj, names) {
  if (!obj || typeof obj !== "object") return undefined;
  for (const name of names) if (obj[name] !== undefined && obj[name] !== null) return obj[name];
  return undefined;
}
function extractRows(json) {
  const candidates = [
    json?.data?.list, json?.data?.records, json?.data?.result,
    json?.list, json?.records, json?.result, json?.data
  ];
  let rows = candidates.find(Array.isArray);
  if (!rows) {
    const queue = [json];
    while (queue.length) {
      const cur = queue.shift();
      if (!cur || typeof cur !== "object") continue;
      if (Array.isArray(cur)) {
        if (cur.length && cur.some(x => x && typeof x === "object" && pick(x, ["issueNumber","issue","period","periodNumber","issue_no"]) !== undefined)) {
          rows = cur; break;
        }
        queue.push(...cur.slice(0, 20));
      } else {
        for (const v of Object.values(cur)) if (v && typeof v === "object") queue.push(v);
      }
    }
  }
  if (!Array.isArray(rows)) throw new Error("API response did not contain a recognizable history list.");
  return rows.map(row => ({
    period: String(pick(row, ["issueNumber","issue","period","periodNumber","issue_no","drawNumber"]) ?? ""),
    number: toNum(pick(row, ["number","openNumber","result","num","winningNumber","lotteryNumber"])),
    raw: row
  })).filter(x => x.period && x.number !== null);
}
async function fetchHistory() {
  const response = await fetch(API_URL, { headers: { "accept": "application/json", "user-agent": "RDX-ABHI-Bot/1.0" }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("API HTTP " + response.status);
  const json = await response.json();
  const rows = extractRows(json);
  if (!rows.length) throw new Error("No valid period/number rows found in API response.");
  return rows;
}
function side(n) { return n >= 5 ? "BIG" : "SMALL"; }

// A transparent trend heuristic, not a reliable forecast of a random draw.
function makePrediction(rows, nextPeriod) {
  const recent = rows.slice(0, 20);
  const counts = Array(10).fill(0);
  let big = 0, small = 0;
  for (const r of recent) {
    counts[r.number]++;
    if (side(r.number) === "BIG") big++; else small++;
  }
  const target = big >= small ? "SMALL" : "BIG"; // simple contrarian trend heuristic
  const ranked = counts.map((count, n) => ({ n, count })).sort((a,b) => a.count - b.count || a.n - b.n);
  const nums = ranked.slice(0, 2).map(x => x.n);
  const confidence = Math.round(50 + Math.min(15, Math.abs(big-small) * 1.5)); // heuristic score only
  return { period: nextPeriod, target, numbers: nums, confidence, createdAt: Date.now() };
}
function nextPeriodFrom(latest) {
  // WinGo issue IDs are commonly numeric and increment by one. If not numeric, stop rather than invent a period.
  if (!/^\d+$/.test(latest)) throw new Error("Latest period is not numeric; cannot safely calculate next period.");
  return (BigInt(latest) + 1n).toString();
}
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

async function safeSend(chatId, text) {
  try { return await bot.sendMessage(chatId, text, { parse_mode: "HTML", disable_web_page_preview: true }); }
  catch (e) { console.error("Telegram send failed for", chatId, e.message); return null; }
}
function predictionText(p, status = "⏳ WAITING") {
  return [
    "<b>⚡RDX ABHI AI PREDICTION ⚡</b>",
    "━━━━━━━━━━━━━━",
    `<b>📆 Period: ${escapeHtml(p.period)}</b>`,
    "<b>⏰ Market: 1 MINUTE</b>",
    `<b>🎯 Target: ${p.target}</b>`,
    `<b>🔢 Number: ${p.numbers.join(" • ")}</b>`,
    `<b>📊 Trend Score: ${p.confidence}%</b>`,
    `<b>📌 Status: ${status}</b>`,
    "━━━━━━━━━━━━━━",
    "<i>Trend-based estimate only; not a guaranteed result.</i>"
  ].join("\n");
}
function escapeHtml(s) { return String(s).replace(/[&<>"]/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;" }[c])); }

async function publishPrediction(p) {
  const messages = [];
  for (const chatId of state.subscribers) {
    const msg = await safeSend(chatId, predictionText(p));
    if (msg) messages.push({ chatId, messageId: msg.message_id });
  }
  state.pending = { ...p, messages };
  saveState();
}
async function updatePending(actual) {
  const p = state.pending;
  if (!p || actual.period !== p.period) return false;
  const exact = p.numbers.includes(actual.number);
  const sideWin = side(actual.number) === p.target;
  let status;
  if (exact) { status = "💎 JACKPOT"; state.stats.jackpot++; }
  else if (sideWin) { status = "✅ WIN"; state.stats.win++; }
  else { status = "❌ LOSS"; state.stats.loss++; }
  state.lastResult = { period: actual.period, number: actual.number, side: side(actual.number), status, checkedAt: Date.now() };
  for (const m of p.messages || []) {
    try { await bot.editMessageText(predictionText(p, `${status} • RESULT ${actual.number} (${side(actual.number)})`), { chat_id: m.chatId, message_id: m.messageId, parse_mode: "HTML", disable_web_page_preview: true }); }
    catch (e) { console.error("Telegram edit failed:", e.message); }
  }
  state.pending = null;
  saveState();
  return true;
}

bot.onText(/\/start/, async msg => {
  const id = String(msg.chat.id);
  if (!state.subscribers.includes(id)) { state.subscribers.push(id); saveState(); }
  await safeSend(id, "⚡ <b>RDX ABHI AI PREDICTION</b>\n\nBot connected. You will receive new 1-minute period estimates automatically.\n\nCommands: /status");
});
bot.onText(/\/status/, async msg => {
  const pending = state.pending ? `${state.pending.period} — ${state.pending.target}` : "No pending prediction";
  await safeSend(msg.chat.id, `📡 <b>Bot Status</b>\nAuto: ${state.enabled ? "ON" : "OFF"}\nSubscribers: ${state.subscribers.length}\nPending: ${escapeHtml(pending)}\nWIN: ${state.stats.win} | LOSS: ${state.stats.loss} | JACKPOT: ${state.stats.jackpot}`);
});
bot.onText(/\/stop/, async msg => {
  if (!isAdmin(msg.from.id)) return safeSend(msg.chat.id, "Admin only.");
  state.enabled = false; saveState();
  safeSend(msg.chat.id, "⏸ Auto prediction stopped.");
});
bot.onText(/\/resume/, async msg => {
  if (!isAdmin(msg.from.id)) return safeSend(msg.chat.id, "Admin only.");
  state.enabled = true; saveState();
  safeSend(msg.chat.id, "▶️ Auto prediction resumed.");
});
bot.on("polling_error", e => console.error("Telegram polling error:", e.message));

let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const rows = await fetchHistory();
    const latest = rows[0];
    if (state.pending && latest.period === state.pending.period) {
      await updatePending(latest);
    }
    // A new latest result means the next period can be announced.
    if (state.enabled && latest.period !== state.lastPeriod) {
      state.lastPeriod = latest.period;
      let next;
      try { next = nextPeriodFrom(latest.period); }
      catch (e) { console.error(e.message); saveState(); return; }
      const p = makePrediction(rows, next);
      await publishPrediction(p);
      saveState();
    }
  } catch (e) {
    console.error("Polling error:", e.message);
  } finally { busy = false; }
}
app.get("/api/health", (_req,res) => res.json({ ok: true, service: "RDX ABHI AI PREDICTION", enabled: state.enabled }));
app.get("/api/admin/status", auth, (_req,res) => res.json({
  ok: true, enabled: state.enabled, subscribers: state.subscribers.length,
  pending: state.pending ? { period: state.pending.period, target: state.pending.target, numbers: state.pending.numbers } : null,
  lastResult: state.lastResult, stats: state.stats, pollMs: POLL_MS
}));
app.post("/api/admin/toggle", auth, (req,res) => {
  if (typeof req.body.enabled !== "boolean") return res.status(400).json({ ok:false, error:"enabled must be true or false" });
  state.enabled = req.body.enabled; saveState();
  res.json({ ok:true, enabled:state.enabled });
});
app.post("/api/admin/test", auth, async (_req,res) => {
  const sent = await safeSend(ADMIN_ID, "✅ RDX ABHI bot test message. Telegram connection is working.");
  res.json({ ok: !!sent });
});
app.listen(PORT, () => console.log(`RDX ABHI server listening on ${PORT}`));
tick();
setInterval(tick, POLL_MS);
