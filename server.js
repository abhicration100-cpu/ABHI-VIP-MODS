const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const PORT = Number(process.env.PORT || 10000);
const API_URL = process.env.API_URL || "https://draw.ar-lottery01.com/WinGo/WinGo_1M/GetHistoryIssuePage.json";
const BOT_TOKEN = process.env.BOT_TOKEN || "";
const ADMIN_ID = String(process.env.ADMIN_ID || "");
const POLL_MS = Math.max(8000, Number(process.env.POLL_MS || 12000));
const DB_FILE = path.join(__dirname, "data.json");

function loadDB() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, "utf8")); }
  catch { return { chats: [], history: [], settings: { enabled: true }, lastIssue: null, lastPrediction: null }; }
}
let db = loadDB();
function saveDB() {
  try { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }
  catch (e) { console.error("Could not save data:", e.message); }
}

async function telegram(method, payload) {
  if (!BOT_TOKEN) throw new Error("BOT_TOKEN is not configured on the server.");
  const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || "Telegram API error");
  return j.result;
}
async function sendAll(text) {
  const ids = [...new Set(db.chats.map(String))];
  for (const chat_id of ids) {
    try { await telegram("sendMessage", { chat_id, text, parse_mode: "HTML", disable_web_page_preview: true }); }
    catch (e) { console.error("Telegram send failed for", chat_id, e.message); }
  }
}
function pick(obj, paths) {
  for (const p of paths) {
    let v = obj;
    for (const k of p.split(".")) v = v && v[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
}
function normalizeRows(json) {
  const candidates = [
    json?.data?.list, json?.data?.records, json?.data?.result,
    json?.list, json?.records, Array.isArray(json?.data) ? json.data : null
  ];
  const rows = candidates.find(Array.isArray) || [];
  return rows.map(x => ({
    issue: String(pick(x, ["issueNumber","issue","period","periodNumber","drawIssue","issue_no"]) ?? ""),
    number: Number(pick(x, ["number","openNumber","result","winningNumber","open_code"]) ?? NaN)
  })).filter(x => x.issue && Number.isInteger(x.number) && x.number >= 0 && x.number <= 9);
}
function side(n) { return n >= 5 ? "BIG" : "SMALL"; }

// Transparent baseline heuristic: the next digit is unknown. This produces a
// low-confidence trend-following label, not a guaranteed or predictive hack.
function makePrediction(rows) {
  const recent = rows.slice(0, 20);
  const big = recent.filter(x => x.number >= 5).length;
  const small = recent.length - big;
  const chosen = big === small ? (recent[0] ? (side(recent[0].number) === "BIG" ? "SMALL" : "BIG") : "BIG")
                               : (big > small ? "SMALL" : "BIG");
  const digitCounts = Array(10).fill(0);
  recent.forEach(x => digitCounts[x.number]++);
  const leastSeen = digitCounts.indexOf(Math.min(...digitCounts));
  return { side: chosen, number: leastSeen, confidence: recent.length ? "LOW" : "UNAVAILABLE" };
}
let busy = false;
async function pollGame() {
  if (busy) return;
  busy = true;
  try {
    const r = await fetch(API_URL, { headers: { "accept": "application/json", "user-agent": "ABHI-VIP-MODS/1.0" }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`Game API HTTP ${r.status}`);
    const json = await r.json();
    const rows = normalizeRows(json);
    if (!rows.length) throw new Error("API response parsed, but no known issue/number fields were found. Check the API JSON structure.");
    const latest = rows[0];
    if (latest.issue !== db.lastIssue) {
      db.lastIssue = latest.issue;
      db.history.unshift({ issue: latest.issue, result: latest.number, side: side(latest.number), at: new Date().toISOString() });
      db.history = db.history.slice(0, 100);
      const pending = db.lastPrediction;
      if (pending && pending.issue !== latest.issue) {
        pending.actual = latest.number;
        pending.status = pending.number === latest.number || pending.side === side(latest.number) ? "HIT" : "MISS";
        pending.checkedAt = new Date().toISOString();
        saveDB();
        await sendAll(`📊 <b>ABHI VIP MODS — RESULT</b>\nPeriod: <code>${pending.issue}</code>\nPredicted: ${pending.side} / ${pending.number}\nActual: ${latest.number} (${side(latest.number)})\nStatus: <b>${pending.status}</b>`);
      }
      if (db.settings.enabled) {
        const nextIssue = String((BigInt(latest.issue) + 1n));
        const pred = makePrediction(rows);
        db.lastPrediction = { issue: nextIssue, side: pred.side, number: pred.number, status: "WAITING", confidence: pred.confidence, createdAt: new Date().toISOString() };
        saveDB();
        await sendAll(`🔥 <b>ABHI VIP MODS</b>\n🎮 <b>WIN GO 1 MINUTE</b>\n\nPERIOD: <code>${nextIssue}</code>\nPREDICTION: <b>${pred.side}</b>\nNUMBER: <b>${pred.number}</b>\nSTATUS: <b>WAITING</b>\n\n<i>Trend estimate only — no guaranteed result.</i>`);
      }
    }
    db.apiStatus = { ok: true, checkedAt: new Date().toISOString(), latest };
    saveDB();
  } catch (e) {
    db.apiStatus = { ok: false, checkedAt: new Date().toISOString(), error: e.message };
    saveDB();
    console.error("Poll error:", e.message);
  } finally { busy = false; }
}

app.get("/api/status", (_req, res) => res.json({
  botConfigured: Boolean(BOT_TOKEN), enabled: db.settings.enabled,
  chats: db.chats.length, api: db.apiStatus || { ok: false, error: "Waiting for first API check" },
  lastPrediction: db.lastPrediction, history: db.history.slice(0, 20)
}));
app.post("/api/admin/toggle", (req, res) => {
  // Protect this endpoint with ADMIN_KEY; set it in hosting environment.
  if (!process.env.ADMIN_KEY || req.headers["x-admin-key"] !== process.env.ADMIN_KEY)
    return res.status(401).json({ error: "Admin key required. Configure ADMIN_KEY on the server." });
  db.settings.enabled = Boolean(req.body.enabled); saveDB();
  res.json({ ok: true, enabled: db.settings.enabled });
});
app.get("/health", (_req, res) => res.json({ ok: true }));

// Telegram long-polling: /start registers the chat for automatic broadcasts.
async function telegramLoop() {
  if (!BOT_TOKEN) { console.warn("BOT_TOKEN missing; Telegram bot is disabled."); return; }
  let offset = 0;
  while (true) {
    try {
      const updates = await telegram("getUpdates", { offset, timeout: 25, allowed_updates: ["message"] });
      for (const u of updates) {
        offset = u.update_id + 1;
        const msg = u.message;
        if (!msg?.chat?.id || !msg.text) continue;
        const chatId = String(msg.chat.id);
        const cmd = msg.text.trim().split(/\s+/)[0].toLowerCase();
        if (cmd === "/start") {
          if (!db.chats.includes(chatId)) { db.chats.push(chatId); saveDB(); }
          await telegram("sendMessage", { chat_id: chatId, text: "🔥 ABHI VIP MODS connected!\nYou will receive WinGo 1 Minute updates when automatic mode is ON.\n\nCommands: /status", });
        } else if (cmd === "/status") {
          await telegram("sendMessage", { chat_id: chatId, text: `Auto mode: ${db.settings.enabled ? "ON" : "OFF"}\nRegistered chats: ${db.chats.length}\nLatest API check: ${db.apiStatus?.checkedAt || "not checked"}` });
        } else if (cmd === "/stop") {
          db.chats = db.chats.filter(x => x !== chatId); saveDB();
          await telegram("sendMessage", { chat_id: chatId, text: "Auto messages stopped. Send /start to subscribe again." });
        } else if (cmd === "/admin" && ADMIN_ID && chatId === ADMIN_ID) {
          await telegram("sendMessage", { chat_id: chatId, text: `Admin status\nAuto mode: ${db.settings.enabled ? "ON" : "OFF"}\nSubscribers: ${db.chats.length}` });
        }
      }
    } catch (e) {
      console.error("Telegram polling error:", e.message);
      await new Promise(r => setTimeout(r, 4000));
    }
  }
}

app.listen(PORT, () => {
  console.log(`ABHI VIP MODS server listening on ${PORT}`);
  pollGame();
  setInterval(pollGame, POLL_MS);
  telegramLoop();
});
