# RDX ABHI AI PREDICTION — Telegram Bot

## Files
- `server.js` — Telegram bot, API polling, prediction and result matching.
- `package.json` — Node dependencies.
- `public/index.html` — Admin dashboard.

## GitHub layout
```
server.js
package.json
README.md
public/index.html
```

## Render setup
Create a **Web Service** from this repository:
- Runtime: Node
- Branch: main
- Root Directory: blank
- Build Command: `npm install`
- Start Command: `npm start`
- Instance: Free for testing

Add Environment Variables:
- `BOT_TOKEN` — Telegram bot token from BotFather
- `ADMIN_ID` — your numeric Telegram user ID
- `ADMIN_KEY` — a long private password you create
- `API_URL` — `https://draw.ar-lottery01.com/WinGo/WinGo_1M/GetHistoryIssuePage.json`
- `POLL_MS` — `10000` (minimum 5000)

Do not commit tokens or admin keys to GitHub.

## Use
1. Start the deployed service.
2. Open your Telegram bot and send `/start`.
3. Subscribers receive a prediction when the API reports a new latest period.
4. `/status` shows bot status.
5. Admin Telegram account can use `/stop` and `/resume`.
6. Dashboard URL is your Render service URL. Enter `ADMIN_KEY` to view status and toggle auto mode.

## Important behavior
- The app reads the newest API history row and expects a numeric period ID that increments by one.
- It expects history rows to expose period fields such as `issueNumber` and result fields such as `number`. If the API uses a different JSON structure, adjust `extractRows()` in `server.js`.
- Prediction is a simple historical-frequency/trend heuristic. It does not predict random draws reliably and the displayed Trend Score is not a real probability.
- When the next period appears in the API history, the bot edits the earlier Telegram message to WIN, LOSS, or JACKPOT. JACKPOT means one of the two selected numbers exactly matched.
- Render Free services may spin down after inactivity. For continuous 24/7 operation use an always-on hosting plan or another reliable process host.
- Local `data/state.json` stores subscribers and state. On hosts with ephemeral filesystems this can reset on redeploy/restart; use a persistent disk or external database for durable subscriber storage.
