# AI Automation Dashboard

![CI](https://github.com/Taje-P-A-Thomas/automation-dashboard/actions/workflows/ci.yml/badge.svg)

One screen that shows what the other ten apps are doing, live: conversations, bookings and booking value, leads, phone calls, documents answered, invoices read, tickets handled, review replies, meeting notes, website chatbot answers and content made. A live feed updates as events arrive, each app shows whether it is up, and one button asks Claude for a plain-English summary of the last 24 hours with suggestions.

Part of Tajé Thomas's AI portfolio. Designed and Developed by Tajé Pierre André Thomas. Powered by Claude.

**Live demo:** https://taje-automation-dashboard.vercel.app  
**Portfolio pillar:** AI & Software Systems  
**More of my work:** [all projects](https://github.com/Taje-P-A-Thomas?tab=repositories)

## Screenshots

![Live numbers from all ten automations](docs/screenshots/home.jpg)
_Live numbers from all ten automations._

![Health checks for every app and the live feed](docs/screenshots/health.jpg)
_Health checks for every app and the live feed._

![The sign-in dialog: your own account, or the demo account in one tap](docs/screenshots/signin.jpg)
_The sign-in dialog: your own account, or the demo account in one tap._

## How it works

- The other apps write their events straight into the shared Postgres database when they use the same `DATABASE_URL`. If an app uses a different database, set `DASHBOARD_URL` on it and it sends events to `POST /api/events` with the shared `DASHBOARD_KEY` instead. The latest 5,000 events are kept.
- The page checks for new events every 5 seconds while it's open (Vercel functions are short-lived, so polling replaces the old live stream).
- Set `APP_URLS` and the dashboard checks each app's `/health` to show it as up or down.
- "Fill with demo data" seeds a realistic day of activity so the dashboard looks alive before real traffic arrives. It is on by default (a day of sample events kept topped up); `SEED_DEMO=0` turns it off.

This app ignores `DASHBOARD_URL` (it is the dashboard).
- Visitors always land on a full day of activity: a baseline of sample events is kept topped up across the last 24 hours, real events from the other apps arrive on top, and sample events older than two days are removed.

## Demo mode and shared interface

- **Works without a key.** `GET /api/ai-status` tells the page whether `ANTHROPIC_API_KEY` is set. Without it, the header shows "Demo mode", a short note explains that the AI steps are paused, and any AI button opens a friendly explanation instead of a bare error.
- **All 11 apps menu** in the header links every live demo in the portfolio.
- **Look and feel:** a slow-moving light in the hero, cards that fade in and light up under the pointer, phone-safe layouts, and a footer linking the other apps. The shared files are `public/ui.js` and the stylesheets `public/base.css`, `controls.css`, `visuals.css`, `status.css` and `footer-and-access.css`, loaded in that order.

## Quality pass (December 22, 2026)

Every page scores 99 to 100 in Google Lighthouse for performance, accessibility, best practices and SEO on phone and desktop. The font is self-hosted, each page has a description, share preview and its own icon, the app menu works by keyboard with a "Skip to the app" link, unknown addresses get a friendly 404 page, and `vercel.json` adds security headers.

## Accounts

The **Sign in** button in the header opens a small dialog: sign in, create an account with an email and password, or **Try the demo account** in one tap.

- **Signed out** works as before: the shared demo data, cleared at midnight Jamaica time.
- **With your own account** the app saves nothing extra (the dashboard shows the whole portfolio's activity) to your account, with no daily reset. Only you can see or change it. You can delete the account and everything in it from the account panel.
- **The demo account** is shared by every visitor who taps it and uses the live demo data. It can look at owner views but not change them.
- AI limits don't change when you sign in: the same per-visitor rate limits and sample mode apply to everyone.

Clearing every event (`POST /api/demo/clear`) works for the owner's sign-in (`OWNER_EMAILS`) or the dashboard key; the owner sees a **Clear all events** button. The demo account can add sample events but not clear them.

Passwords are hashed with scrypt and a salt per user; a session is a random token sent as `Authorization: Bearer …`, of which only a SHA-256 hash is stored (30 days, 1 day for the demo). Sign-in attempts are limited per visitor and per email (10 per 10 minutes) in Postgres. Accounts live in tables `aip_users` and `aip_auth_sessions`; a member's saved work is filed under their own workspace key, so no account can read another's.

| Route | What it does |
|-------|--------------|
| `POST /api/account/signup` | `{ email, password, name? }` → `{ token, account }` |
| `POST /api/account/signin` | `{ email, password }` → `{ token, account }` |
| `POST /api/account/demo` | signs in to the shared demo account |
| `POST /api/account/signout`, `GET /api/account/me` | sign out; who is signed in |
| `DELETE /api/account` | `{ password }` → deletes the account and its saved work |
| `GET /api/account/members` | owner only: how many accounts, and the newest |

Settings: `OWNER_EMAILS` (comma-separated, also read as `ADMIN_EMAILS`) names the owner's sign-in emails; `SIGN_IN_LIMIT_MAX` changes the sign-in limit. Without a database the account routes answer 503 and the app carries on signed out.

## Run it locally

```bash
npm install
cp .env.example .env   # then add your ANTHROPIC_API_KEY
export $(grep -v '^#' .env | xargs)   # or set the variables another way
npm start
```

Open http://localhost:3006

## Settings

See `.env.example`. `ANTHROPIC_API_KEY` and `DATABASE_URL` are required.

## API

- `POST /api/events` {app, type, details} (header `x-api-key`)
- `GET /api/events`, `GET /api/stats`, `GET /api/status`
- `POST /api/summary`
- `POST /api/demo/seed`, `POST /api/demo/clear` (clear needs the key)
- `GET /health`

## Deploy

Import this repository into Vercel as a new project and leave **Root Directory** empty. Add `ANTHROPIC_API_KEY` (your Claude key) and `DATABASE_URL` (a Neon pooled connection string), then deploy. The app creates its own tables on the first visit. Optional: `CLAUDE_MODEL`, `RATE_LIMIT_MAX` and `RATE_LIMIT_WINDOW_MIN`.

## Rebuild or extend it with Claude Code

`CLAUDE_CODE_PROMPT.md` has the prompt that describes this app, ready to paste into Claude Code.

## Built with

| | |
|---|---|
| **Languages** | JavaScript, HTML, CSS, SQL |
| **Tools** | Node.js 24, Express 5, Anthropic SDK (Claude API), Neon Postgres (pg), Vercel Functions, SVG charts, health checks, polling every 5 seconds |
| **Architecture** | Ten apps report events → Neon Postgres (activity) → Express 5 API on Vercel Functions totals and hourly counts → browser polls every 5 seconds and draws SVG charts → health checks ping each app → Claude writes the 24-hour summary |

## Checks

- `npm run lint`, `npm run typecheck` and `npm run format:check`: ESLint, the JSDoc type check (TypeScript) and Prettier
- `npm test`: unit tests, plus the end-to-end smoke test when `TEST_DATABASE_URL` points at an empty Postgres database (CI runs it on Postgres 16)

## Licence

All rights reserved. Copyright (c) 2026 Tajé Pierre André Thomas. The code is published so people can read it; copying, modifying, distributing or using it needs his written permission. See [LICENSE](LICENSE).
