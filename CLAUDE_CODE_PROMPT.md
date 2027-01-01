# Claude Code prompt: AI Automation Dashboard

Paste everything below the line into Claude Code to rebuild this app from scratch, or open this folder in Claude Code and use it as the spec when you ask for changes.

---

Build a Node 20+ Express app: a live dashboard for ten other AI apps (WhatsApp receptionist, docs chat, support copilot, lead chatbot, content engine, phone receptionist, invoice reader, review replies, meeting notes, website chatbot builder).
- POST /api/events accepts {app, type, details} with x-api-key DASHBOARD_KEY; sanitize details (plain object, short strings), keep the latest 5,000 in Postgres. Apps sharing the database write events straight in. The page polls GET /api/events every 5 seconds for new ones.
- GET /api/stats returns 24-hour totals (events, conversations, bookings, booking value in JMD, leads, hot leads, docs questions, tickets, content pieces), per-app counts and 24 hourly buckets. GET /api/status checks each app's /health from APP_URLS.
- POST /api/summary asks Claude for a short plain-English summary of the last 24 hours with 3 suggestions.
- Demo tools: seed a realistic day of events (SEED_DEMO=1 on first start), clear (needs the key), both can be turned off with ALLOW_DEMO_TOOLS=false.
- Frontend (plain HTML/CSS/JS): KPI tiles, an SVG activity chart, app status cards, a live feed, and the summary button.
- Use @anthropic-ai/sdk with ANTHROPIC_API_KEY and CLAUDE_MODEL. GET /health.
- Footer: "Designed and Developed by Tajé Pierre André Thomas · AI automation portfolio".

Project conventions:
- No frontend framework or build step. Static files are served from /public.
- Shared helpers live in lib/ (claude.js, store.js, ratelimit.js, dashboard.js) and the shared stylesheets in public/ (base.css, controls.css, visuals.css, status.css, footer-and-access.css). In the full portfolio they are copied from _shared/ by `npm run sync`, so edit them there.
- Deploys to Vercel as one Express function: server.js does `module.exports = app` and only calls app.listen when VERCEL isn't set. Static files live in public/ (served by Vercel's CDN). Data goes to Postgres (Neon) through lib/store.js and DATABASE_URL; no files are written at runtime.
- Write a smoke test that runs the app against a mock of the Claude Messages API (set ANTHROPIC_BASE_URL to the mock) so it can be tested with no API key.
- Keep demo data fictional. Never commit API keys.
