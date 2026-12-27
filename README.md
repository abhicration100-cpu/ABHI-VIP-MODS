# ABHI VIP MODS — WinGo 1M Telegram project

## Included
- `public/index.html`: mobile-first live dashboard
- `server.js`: API polling, Telegram `/start`, `/status`, `/stop`, broadcasts, result checking
- `.env.example`: environment variable template

## Deploy on Render (Node Web Service)
1. Upload this folder to a private GitHub repository.
2. Create a Render **Web Service** from that repository.
3. Build command: `npm install`
4. Start command: `npm start`
5. Add environment variables in Render:
   - `BOT_TOKEN`: your Telegram bot token (keep private)
   - `ADMIN_KEY`: a long random secret used to protect the admin toggle endpoint
   - `ADMIN_ID`: your numeric Telegram user ID (optional)
   - `POLL_MS`: `12000`
6. Deploy. Open the service URL and open the Telegram bot; send `/start`.

## API and prediction notes
The server expects an array of result records under common JSON paths and issue/number fields under common names. The supplied API could not be inspected from this environment. If the endpoint uses different field names, update `normalizeRows()` in `server.js` to match its actual JSON response.
The baseline prediction is deliberately described as a low-confidence trend estimate. Random lottery results cannot be reliably predicted from historical results.

## Important limitations
- Subscriber chat IDs are stored in `data.json` on the server filesystem. On ephemeral hosting, this file may reset after restart/redeploy; use a persistent disk or database for durable subscriptions.
- Telegram long polling is used. Do not run multiple server instances with the same bot token at the same time.
- Admin toggle endpoint: `POST /api/admin/toggle` with header `x-admin-key: <ADMIN_KEY>` and JSON `{ "enabled": true|false }`.
- Do not paste bot token into frontend HTML, public source code, or chat.
