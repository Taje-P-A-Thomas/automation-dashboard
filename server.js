// App 6: AI Automation Dashboard
// Receives activity events from the other ten apps, shows live metrics and app health,
// and uses Claude to write a plain-English summary of the last 24 hours.
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { MODEL, getClient, textOf, errorHandler, useDemo, aiStatus } = require('./lib/claude');
useDemo(require('./demo'));
const { query, tx } = require('./lib/store');
const { rateLimit } = require('./lib/ratelimit');
const { accountMiddleware, accountRoutes } = require('./lib/account-routes');
const { ownerAccess } = require('./lib/owner-access');
const { saveEvent } = require('./lib/dashboard');

const PORT = process.env.PORT || 3006;
const KEY = process.env.DASHBOARD_KEY || '';
// Events are rows in Postgres (table aip_items, app 'dashboard', list 'events'). The other apps write
// them straight in when they share this database, or send them to POST /api/events.

const APPS = {
  'whatsapp-receptionist': { name: 'WhatsApp Receptionist', icon: '💬' },
  'docs-chat': { name: 'Docs Chat', icon: '📄' },
  'support-copilot': { name: 'Support Copilot', icon: '🎧' },
  'lead-chatbot': { name: 'Lead Chatbot', icon: '🧲' },
  'content-engine': { name: 'Content Engine', icon: '✍️' },
  'phone-receptionist': { name: 'Phone Receptionist', icon: '📞' },
  'invoice-reader': { name: 'Invoice Reader', icon: '🧾' },
  'review-replies': { name: 'Review Replies', icon: '⭐' },
  'meeting-notes': { name: 'Meeting Notes', icon: '📝' },
  'site-chatbot-builder': { name: 'Website Chatbot Builder', icon: '🤖' },
};

/**
 * Activity numbers for one app on the dashboard.
 * @typedef {{ total: number, last24h: number, byType: Record<string, number>, lastAt: string | null }} AppStats
 */

// APP_URLS="whatsapp-receptionist=https://...,docs-chat=https://..." enables the health checks.
/** @type {Record<string, string>} */
const APP_URLS = Object.fromEntries(
  (process.env.APP_URLS || '')
    .split(',')
    .map((p) => p.trim().split('='))
    .filter(([k, v]) => k && v && /^https?:\/\//.test(v))
    .map(([k, v]) => [k, v.replace(/\/$/, '')]),
);

// ---------- Events ----------
/**
 * A tidy event from what an app sent: short app and type names, an object for details, and a time
 * within a week of now (otherwise now).
 * @param {{ app: unknown, type: unknown, details?: JsonObject, at?: string }} input
 * @returns {DashboardEvent}
 */
function makeEvent({ app, type, details = {}, at }) {
  const event = {
    id: crypto.randomUUID(),
    app: String(app).slice(0, 40),
    type: String(type).slice(0, 40),
    details: details && typeof details === 'object' && !Array.isArray(details) ? details : {},
    at:
      at && !Number.isNaN(Date.parse(at)) && Math.abs(Date.parse(at) - Date.now()) < 7 * 864e5
        ? new Date(at).toISOString()
        : new Date().toISOString(),
  };
  return event;
}
/** @param {Parameters<typeof makeEvent>[0]} input */
async function addEvent(input) {
  const event = makeEvent(input);
  await saveEvent(event);
  return event;
}

const EVENTS = "FROM aip_items WHERE app = 'dashboard' AND coll = 'events'";
/**
 * The newest events, optionally for one app.
 * @param {number} limit
 * @param {string} [appId]
 * @returns {Promise<DashboardEvent[]>}
 */
async function recentEvents(limit, appId) {
  /** @type {import('pg').QueryResult<{ data: DashboardEvent }>} */
  const { rows } = appId
    ? await query(`SELECT data ${EVENTS} AND data->>'app' = $2 ORDER BY data->>'at' DESC, seq DESC LIMIT $1`, [
        limit,
        appId,
      ])
    : await query(`SELECT data ${EVENTS} ORDER BY data->>'at' DESC, seq DESC LIMIT $1`, [limit]);
  return rows.map((r) => r.data);
}
async function countEvents() {
  /** @type {import('pg').QueryResult<{ n: number }>} */
  const { rows } = await query(`SELECT count(*)::int AS n ${EVENTS}`);
  return rows[0].n;
}

/**
 * Event details as a small plain object (at most 1000 characters of JSON), or {}.
 * @param {unknown} d
 * @returns {JsonObject}
 */
function safeDetails(d) {
  try {
    const s = JSON.stringify(d ?? {});
    if (s.length > 1000) return { note: 'details truncated' };
    const o = JSON.parse(s);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch {
    return {};
  }
}

// ---------- Stats ----------
async function stats() {
  const now = Date.now();
  const dayAgo = now - 24 * 3600e3;
  // ISO timestamps sort as text, so the last 24 hours is a simple comparison.
  const [{ rows: recentRows }, { rows: totals }] = await Promise.all([
    /** @type {Promise<import('pg').QueryResult<{ data: DashboardEvent }>>} */ (
      query(`SELECT data ${EVENTS} AND data->>'at' >= $1`, [new Date(dayAgo).toISOString()])
    ),
    /** @type {Promise<import('pg').QueryResult<{ app: string, total: number, last_at: string }>>} */ (
      query(`SELECT data->>'app' AS app, count(*)::int AS total, max(data->>'at') AS last_at ${EVENTS} GROUP BY 1`)
    ),
  ]);
  const recent = recentRows.map((r) => r.data);
  /** @type {Record<string, AppStats>} */
  const byApp = {};
  for (const id of Object.keys(APPS)) byApp[id] = { total: 0, last24h: 0, byType: {}, lastAt: null };
  for (const t of totals) {
    const a = byApp[t.app] || (byApp[t.app] = { total: 0, last24h: 0, byType: {}, lastAt: null });
    a.total = t.total;
    a.lastAt = t.last_at;
  }
  for (const e of recent) {
    const a = byApp[e.app] || (byApp[e.app] = { total: 0, last24h: 0, byType: {}, lastAt: null });
    a.last24h += 1;
    a.byType[e.type] = (a.byType[e.type] || 0) + 1;
  }
  // 24 hourly buckets, oldest first.
  const hourly = Array.from({ length: 24 }, (_, i) => ({
    hour: new Date(now - (23 - i) * 3600e3).toISOString().slice(0, 13),
    count: 0,
  }));
  for (const e of recent) {
    const idx = 23 - Math.floor((now - Date.parse(e.at)) / 3600e3);
    if (idx >= 0 && idx < 24) hourly[idx].count += 1;
  }
  /** @param {string} app @param {string} type */
  const count = (app, type) => recent.filter((e) => e.app === app && e.type === type).length;
  /** @param {string} app @param {string} type @param {string} field */
  const sum = (app, type, field) =>
    recent.filter((e) => e.app === app && e.type === type).reduce((s, e) => s + (Number(e.details?.[field]) || 0), 0);
  const bookingValue = recent
    .filter((e) => e.type === 'booking')
    .reduce((s, e) => s + (Number(e.details?.value) || 0), 0);
  return {
    totals: {
      events24h: recent.length,
      bookings: count('whatsapp-receptionist', 'booking') + count('phone-receptionist', 'booking'),
      bookingValueJmd: bookingValue,
      leads: count('lead-chatbot', 'lead') + count('whatsapp-receptionist', 'lead'),
      handoffs: count('whatsapp-receptionist', 'handoff'),
      ticketsAnalyzed: count('support-copilot', 'ticket_analyzed'),
      docQuestions: count('docs-chat', 'doc_question'),
      contentPieces: recent
        .filter((e) => e.type === 'content_generated')
        .reduce((s, e) => s + (Number(e.details?.pieces) || 0), 0),
      calls: count('phone-receptionist', 'call_completed'),
      messagesTaken: count('phone-receptionist', 'message'),
      documentsRead: count('invoice-reader', 'document_extracted'),
      lineItems: sum('invoice-reader', 'document_extracted', 'items'),
      reviewReplies: count('review-replies', 'review_reply'),
      reviewsPosted: count('review-replies', 'review_posted'),
      meetings: count('meeting-notes', 'meeting_summarized'),
      actionItems: sum('meeting-notes', 'meeting_summarized', 'actions'),
      botAnswers: count('site-chatbot-builder', 'bot_chat'),
      botsBuilt: count('site-chatbot-builder', 'bot_built'),
    },
    byApp,
    hourly,
    apps: APPS,
  };
}

// ---------- Demo data ----------
/**
 * Add n sample events spread over the last 24 hours.
 * @param {DbClient} c
 * @param {number} [n]
 */
function seedDemo(c, n = 60) {
  /** @type {Array<[string, string, Record<string, unknown>]>} */
  const samples = [
    ['whatsapp-receptionist', 'chat', {}],
    ['whatsapp-receptionist', 'booking', { service: 'Skin fade', value: 2500 }],
    ['whatsapp-receptionist', 'booking', { service: 'Haircut + beard combo', value: 3200 }],
    ['whatsapp-receptionist', 'handoff', { urgency: 'normal' }],
    ['whatsapp-receptionist', 'lead', { interest: 'Wedding house call' }],
    ['docs-chat', 'doc_question', { found: true }],
    ['docs-chat', 'doc_uploaded', { pages: 12 }],
    ['support-copilot', 'ticket_analyzed', { category: 'delivery', priority: 'high', escalate: false }],
    ['support-copilot', 'ticket_analyzed', { category: 'missing_or_damaged', priority: 'normal', escalate: false }],
    ['lead-chatbot', 'chat', {}],
    ['lead-chatbot', 'lead', { temperature: 'hot', score: 75 }],
    ['lead-chatbot', 'lead', { temperature: 'warm', score: 45 }],
    ['content-engine', 'content_generated', { pieces: 4 }],
    ['content-engine', 'calendar_generated', { days: 7 }],
    ['phone-receptionist', 'call', { via: 'browser' }],
    ['phone-receptionist', 'call_completed', { outcome: 'booked', seconds: 94 }],
    ['phone-receptionist', 'booking', { service: '60-minute Swedish massage', value: 9500, channel: 'phone' }],
    ['phone-receptionist', 'message', { urgency: 'normal' }],
    [
      'invoice-reader',
      'document_extracted',
      { kind: 'receipt', vendor: 'Harbour Street Hardware', total: 9602.5, currency: 'JMD', items: 5 },
    ],
    [
      'invoice-reader',
      'document_extracted',
      { kind: 'invoice', vendor: 'Blue Ridge Coffee Roasters', total: 51456.75, currency: 'JMD', items: 4 },
    ],
    ['review-replies', 'review_reply', { stars: 5, sentiment: 'positive', tone: 'warm' }],
    ['review-replies', 'review_reply', { stars: 2, sentiment: 'negative', tone: 'professional', needsOwner: false }],
    ['review-replies', 'review_posted', {}],
    ['meeting-notes', 'meeting_summarized', { title: 'Weekly ops', words: 640, decisions: 3, actions: 6 }],
    ['site-chatbot-builder', 'bot_built', { name: 'Mango Walk Guesthouse', pages: 5 }],
    ['site-chatbot-builder', 'bot_chat', { bot: 'Mango Walk Guesthouse', answered: true }],
    ['site-chatbot-builder', 'bot_chat', { bot: 'Mango Walk Guesthouse', answered: true }],
  ];
  const events = [];
  for (let i = 0; i < n; i += 1) {
    const [app, type, details] = samples[Math.floor(Math.random() * samples.length)];
    events.push(
      makeEvent({
        app,
        type,
        details: { ...details, demo: true },
        at: new Date(Date.now() - Math.random() * 23.5 * 3600e3).toISOString(),
      }),
    );
  }
  events.sort((a, b) => (a.at < b.at ? -1 : 1)); // oldest first, so the newest get the highest sequence numbers
  return c.query(
    `INSERT INTO aip_items (app, coll, id, data)
     SELECT 'dashboard', 'events', x.id, x.data::jsonb FROM jsonb_to_recordset($1::jsonb) AS x(id text, data text)`,
    [JSON.stringify(events.map((e) => ({ id: e.id, data: JSON.stringify(e) })))],
  );
}

// Visitors always land on a full day of activity: a baseline of sample events (details.demo = true)
// is kept topped up across the last 24 hours, and real events from the other apps arrive on top.
// Sample events older than two days are removed, so the feed resets itself every day.
// SEED_DEMO=0 (or SAMPLE_DATA=0) turns this off. The advisory lock keeps instances from seeding together.
const DEMO_BASELINE = 60;
let lastTopUp = 0;
async function seedIfEmpty() {
  if (process.env.SEED_DEMO === '0' || (process.env.SAMPLE_DATA === '0' && process.env.SEED_DEMO !== '1')) return;
  if (Date.now() - lastTopUp < 10 * 60e3) return;
  lastTopUp = Date.now();
  try {
    await tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('aip_dashboard_seed'))");
      const dayAgo = new Date(Date.now() - 24 * 3600e3).toISOString();
      await c.query(`DELETE ${EVENTS} AND data->'details'->>'demo' = 'true' AND data->>'at' < $1`, [
        new Date(Date.now() - 48 * 3600e3).toISOString(),
      ]);
      /** @type {import('pg').QueryResult<{ n: number }>} */
      const { rows } = await c.query(
        `SELECT count(*)::int AS n ${EVENTS} AND data->'details'->>'demo' = 'true' AND data->>'at' >= $1`,
        [dayAgo],
      );
      const missing = DEMO_BASELINE - rows[0].n;
      if (missing >= 10) await seedDemo(c, missing);
    });
  } catch (e) {
    lastTopUp = 0;
    throw e;
  }
}

// ---------- HTTP ----------
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, 'public'))); // local only: on Vercel, public/ is served by the CDN
app.get('/api/ai-status', (req, res) => res.json(aiStatus()));
// Accounts: who is signed in (before the data, so a member's request loads their own workspace).
app.use(accountMiddleware('automation-dashboard'));
app.use('/api/account', accountRoutes('automation-dashboard'));
app.use('/api', (req, res, next) => {
  seedIfEmpty().then(() => next(), next);
});

app.post('/api/events', rateLimit({ max: 600, windowMs: 60_000 }), async (req, res, next) => {
  try {
    if (KEY && req.get('x-api-key') !== KEY) return res.status(401).json({ error: 'Invalid or missing x-api-key.' });
    const { app: appId, type, details, at } = req.body || {};
    if (!appId || !type || typeof appId !== 'string' || typeof type !== 'string')
      return res.status(400).json({ error: 'app and type are required strings.' });
    const event = await addEvent({ app: appId, type, details: safeDetails(details), at });
    return res.status(201).json({ ok: true, id: event.id });
  } catch (e) {
    return next(e);
  }
});

// The page polls this every few seconds for new activity (a live stream doesn't suit Vercel's
// short-lived functions, and polling works the same from any instance).
app.get('/api/events', async (req, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 50, 500);
    res.json({ events: await recentEvents(limit, typeof req.query.app === 'string' ? req.query.app : '') });
  } catch (e) {
    next(e);
  }
});

app.get('/api/stats', async (req, res, next) => {
  try {
    res.json(await stats());
  } catch (e) {
    next(e);
  }
});

app.get('/api/status', async (req, res) => {
  const ids = Object.keys(APPS);
  const out = await Promise.all(
    ids.map(async (id) => {
      const url = APP_URLS[id];
      if (!url) return [id, { configured: false }];
      const started = Date.now();
      try {
        const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(4000) });
        return [id, { configured: true, up: r.ok, ms: Date.now() - started, url }];
      } catch {
        return [id, { configured: true, up: false, url }];
      }
    }),
  );
  res.json({ status: Object.fromEntries(out) });
});

app.post('/api/summary', rateLimit({ max: 10 }), async (req, res, next) => {
  try {
    const s = await stats();
    const recent = (await recentEvents(80)).map((e) => ({ app: e.app, type: e.type, at: e.at, details: e.details }));
    const resp = await getClient().messages.create({
      model: MODEL,
      max_tokens: 700,
      system: `You write a short daily operations summary for a small business owner who runs ten AI automations (WhatsApp receptionist, document Q&A, support copilot, website lead chatbot, content engine, phone receptionist, invoice and receipt reader, review reply assistant, meeting notes summarizer, website chatbots built from their site).
Write 3-5 short bullet points in plain English: what happened in the last 24 hours, what stands out, and one practical suggestion. Use the numbers given; never invent any. Amounts are JMD. Plain text, bullets start with "• ".`,
      messages: [
        {
          role: 'user',
          content: `STATS (last 24h):\n${JSON.stringify(s.totals)}\nPER APP:\n${JSON.stringify(Object.fromEntries(Object.entries(s.byApp).map(([k, v]) => [k, { last24h: v.last24h, byType: v.byType }])))}\nRECENT EVENTS:\n${JSON.stringify(recent)}`,
        },
      ],
    });
    res.json({ summary: textOf(resp), at: new Date().toISOString() });
  } catch (e) {
    next(e);
  }
});

// Demo helpers: fill the dashboard with sample events, or clear it. Disable with ALLOW_DEMO_TOOLS=false.
app.post('/api/demo/seed', rateLimit({ max: 20 }), async (req, res, next) => {
  try {
    if (process.env.ALLOW_DEMO_TOOLS === 'false') return res.status(403).json({ error: 'Demo tools are turned off.' });
    await tx((c) => seedDemo(c, 40));
    return res.json({ ok: true, total: await countEvents() });
  } catch (e) {
    return next(e);
  }
});
// Clearing needs the dashboard key (x-api-key) or the owner's sign-in (OWNER_EMAILS); the demo account can't.
app.post('/api/demo/clear', async (req, res, next) => {
  try {
    if (process.env.ALLOW_DEMO_TOOLS === 'false') return res.status(403).json({ error: 'Demo tools are turned off.' });
    const byOwner = ownerAccess(req) === 'owner';
    if (KEY && req.get('x-api-key') !== KEY && !byOwner)
      return res
        .status(401)
        .json({ error: 'Clearing needs the owner sign-in or the dashboard key (x-api-key header).' });
    await query(`DELETE ${EVENTS}`);
    return res.json({ ok: true });
  } catch (e) {
    return next(e);
  }
});

app.get('/health', (req, res) => res.json({ ok: true, app: 'automation-dashboard' }));
app.use(require('./lib/pages').notFound);
app.use(errorHandler);

// On Vercel the exported app is the function. Locally, `npm start` listens on PORT.
module.exports = app;
if (!process.env.VERCEL)
  app.listen(PORT, () => console.log(`Automation dashboard running on http://localhost:${PORT}`));
