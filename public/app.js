/**
 * Looks up an element of this page by id (every id used here is in the page).
 * @param {string} id
 * @returns {HTMLElement}
 */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
/** The same for a <button>. @param {string} id */
const $button = (id) => /** @type {HTMLButtonElement} */ ($(id));
/** @param {unknown} s */
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) =>
      /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  );
/**
 * What the dashboard API sends back (server.js).
 * @typedef {{ id: string, app: string, type: string, at: string, details?: Record<string, unknown> }} FeedEvent
 * @typedef {{ total: number, last24h: number, byType: Record<string, number>, lastAt: string | null }} AppStats
 * @typedef {{ name: string, icon: string }} AppMeta
 * @typedef {{ hour: string, count: number }} HourBucket
 * @typedef {{ totals: Record<string, number>, byApp: Record<string, AppStats>, hourly: HourBucket[],
 *   apps: Record<string, AppMeta> }} Stats
 * @typedef {{ configured: boolean, up?: boolean, ms?: number, url?: string }} AppHealth
 */

/** @param {string} iso */
const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1
    ? 'just now'
    : m < 60
      ? `${m}m ago`
      : m < 1440
        ? `${Math.round(m / 60)}h ago`
        : `${Math.round(m / 1440)}d ago`;
};
/** @type {Record<string, AppMeta>} */
let APPS = {};

/** @type {Record<string, string>} */
const LABELS = {
  chat: 'New conversation',
  booking: 'Appointment booked',
  cancellation: 'Booking cancelled',
  lead: 'New lead captured',
  handoff: 'Handed to a human',
  doc_question: 'Document question answered',
  doc_uploaded: 'Document uploaded',
  ticket_analyzed: 'Ticket triaged and drafted',
  reply_refined: 'Reply refined',
  lead_won: 'Lead marked won',
  content_generated: 'Content pack written',
  calendar_generated: '7-day calendar planned',
  content_rewritten: 'Post rewritten',
  call: 'Phone call started',
  call_completed: 'Phone call handled',
  message: 'Message taken for the owner',
  document_extracted: 'Invoice or receipt read',
  review_reply: 'Review reply drafted',
  review_posted: 'Review reply posted',
  meeting_summarized: 'Meeting summarized',
  bot_built: 'Website chatbot built',
  bot_chat: 'Website visitor answered',
};
/** @param {FeedEvent} e */
function describe(e) {
  const d = e.details || {};
  /** @type {unknown[]} */
  const extra = [];
  if (d.service) extra.push(d.service);
  if (d.value) extra.push(`JMD ${Number(d.value).toLocaleString()}`);
  if (d.temperature) extra.push(`${d.temperature} lead`);
  if (d.priority) extra.push(`${d.priority} priority`);
  if (d.category) extra.push(String(d.category).replace(/_/g, ' '));
  if (d.escalate) extra.push('escalated');
  if (d.pieces) extra.push(`${d.pieces} pieces`);
  if (d.interest) extra.push(d.interest);
  if (d.outcome) extra.push(String(d.outcome).replace(/_/g, ' '));
  if (d.vendor) extra.push(d.vendor);
  if (d.total && d.currency) extra.push(`${d.currency} ${Number(d.total).toLocaleString()}`);
  if (d.stars) extra.push(`${d.stars}★ review`);
  if (d.title) extra.push(d.title);
  if (d.actions) extra.push(`${d.actions} action items`);
  if (d.name) extra.push(d.name);
  if (d.bot && !d.name) extra.push(d.bot);
  return `${LABELS[e.type] || e.type.replace(/_/g, ' ')}${extra.length ? ` · ${extra.join(' · ')}` : ''}`;
}

/** @param {Record<string, number>} t */
function renderKpis(t) {
  // Every tile counts the last 24 hours.
  const tiles = [
    ['Events (24h)', t.events24h, 'across all automations'],
    ['Bookings (24h)', t.bookings, 'WhatsApp + phone'],
    ['Leads (24h)', t.leads, 'chatbot + WhatsApp'],
    ['Tickets drafted (24h)', t.ticketsAnalyzed, 'support copilot'],
    ['Doc answers (24h)', t.docQuestions, 'docs chat'],
    ['Content pieces (24h)', t.contentPieces, 'content engine'],
    ['Calls answered (24h)', t.calls ?? 0, `${t.messagesTaken ?? 0} messages taken`],
    ['Invoices read (24h)', t.documentsRead ?? 0, `${t.lineItems ?? 0} line items`],
    ['Review replies (24h)', t.reviewReplies ?? 0, `${t.reviewsPosted ?? 0} posted`],
    ['Meetings summarized (24h)', t.meetings ?? 0, `${t.actionItems ?? 0} action items`],
    ['Website bot answers (24h)', t.botAnswers ?? 0, `${t.botsBuilt ?? 0} bots built`],
    ['Booking value (24h)', Math.round(t.bookingValueJmd), 'JMD, WhatsApp + phone'],
  ];
  $('kpis').innerHTML = tiles
    .map(
      ([label, n, sub]) =>
        `<div class="card kpi"><div class="label">${label}</div><b>${Number(n).toLocaleString()}</b><div class="sub">${sub}</div></div>`,
    )
    .join('');
}

/** @param {HourBucket[]} hourly */
function renderChart(hourly) {
  const svg = $('chart');
  const max = Math.max(1, ...hourly.map((h) => h.count));
  const w = 720 / hourly.length;
  svg.innerHTML = hourly
    .map((h, i) => {
      const bh = Math.max(h.count ? 3 : 0, (h.count / max) * 186);
      const label = `${new Date(`${h.hour}:00:00Z`).toLocaleTimeString([], { hour: 'numeric' })}: ${h.count} events`;
      return `<rect x="${i * w + 3}" y="${200 - bh}" width="${w - 6}" height="${bh}" rx="3"><title>${esc(label)}</title></rect>`;
    })
    .join('');
  $('chartTotal').textContent = `${hourly.reduce((s, h) => s + h.count, 0)} events`;
}

/** @type {Record<string, AppHealth>} */
let status = {};
/** False until the first health check answers, so tiles say "Checking…" rather than "not set up". */
let statusChecked = false;
/** True when the last health check couldn't reach the server. */
let statusFailed = false;
/** @param {Record<string, AppStats>} byApp */
function renderApps(byApp) {
  $('apps').innerHTML = Object.entries(APPS)
    .map(([id, meta]) => {
      const a = byApp[id] || { total: 0, last24h: 0, byType: {}, lastAt: null };
      const st = status[id];
      const dot = !statusChecked ? 'checking' : st?.configured ? (st.up ? 'up' : 'down') : '';
      const title = !statusChecked
        ? 'Checking…'
        : statusFailed && !st
          ? "Couldn't check just now"
          : st?.configured
            ? st.up
              ? `Online (${st.ms} ms)`
              : 'Not responding'
            : 'Health check not set up (APP_URLS)';
      return `<div class="app">
      <div class="app-head"><strong>${meta.icon} ${esc(meta.name)}</strong><span class="dot ${dot}" role="img" aria-label="${esc(title)}" title="${esc(title)}"></span></div>
      <div><b>${a.last24h}</b> <span class="muted small">in the last 24 hours · ${a.total} all time</span></div>
      <div class="types">${
        Object.entries(a.byType)
          .map(([t, n]) => `<span class="pill">${esc(LABELS[t] || t)}: ${n}</span>`)
          .join('') ||
        `<span class="muted small">${a.total ? 'No activity in the last 24 hours' : 'No activity yet'}</span>`
      }</div>
      <div class="muted small">${a.lastAt ? `Last activity ${ago(a.lastAt)}` : ''}</div>
    </div>`;
    })
    .join('');
}

/**
 * @param {FeedEvent} e
 * @param {boolean} isNew
 */
function feedItem(e, isNew) {
  const meta = APPS[e.app] || { icon: '•', name: e.app };
  return `<li class="${isNew ? 'new' : ''}"><span class="icon">${meta.icon}</span><div><strong>${esc(meta.name)}</strong><div>${esc(describe(e))}</div></div><span class="when" data-at="${esc(e.at)}">${ago(e.at)}</span></li>`;
}

/** @type {Stats | null} */
let lastStats = null;
async function loadStats() {
  /** @type {Stats} */
  const s = await (await fetch('/api/stats')).json();
  APPS = s.apps;
  lastStats = s;
  renderKpis(s.totals);
  renderChart(s.hourly);
  renderApps(s.byApp);
}
/** @type {Set<string>} */
const shown = new Set();
async function loadFeed() {
  /** @type {{ events: FeedEvent[] }} */
  const { events } = await (await fetch('/api/events?limit=40')).json();
  shown.clear();
  events.forEach((e) => shown.add(e.id));
  $('feed').innerHTML =
    events.map((e) => feedItem(e, false)).join('') ||
    '<li class="muted">No events yet. Use the other apps, or click “Add demo data”.</li>';
}
async function loadStatus() {
  try {
    status = (await (await fetch('/api/status')).json()).status;
    statusFailed = false;
  } catch {
    // Unreachable for now: say so on the tiles rather than "Checking…" forever.
    statusFailed = true;
  }
  statusChecked = true;
  if (lastStats) renderApps(lastStats.byApp);
}

// Live updates: ask for the newest events every few seconds and add any we haven't shown yet.
/** @type {ReturnType<typeof setTimeout> | undefined} */
let refreshTimer;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(loadStats, 800);
}
async function poll() {
  try {
    const res = await fetch('/api/events?limit=20');
    if (!res.ok) throw new Error();
    /** @type {{ events: FeedEvent[] }} */
    const { events } = await res.json();
    $('live').classList.add('on');
    const fresh = events.filter((e) => !shown.has(e.id)).reverse(); // oldest first, so the newest ends on top
    if (!fresh.length) return;
    const feed = $('feed');
    if (feed.querySelector('.muted')) feed.innerHTML = '';
    for (const e of fresh) {
      shown.add(e.id);
      feed.insertAdjacentHTML('afterbegin', feedItem(e, true));
    }
    while (feed.lastElementChild && feed.children.length > 60) feed.lastElementChild.remove();
    scheduleRefresh();
  } catch {
    $('live').classList.remove('on');
  }
}
function connect() {
  setInterval(() => {
    if (!document.hidden) poll();
  }, 5000);
  poll();
}

$button('sumBtn').addEventListener('click', async () => {
  const btn = $button('sumBtn');
  btn.disabled = true;
  $('summary').className = 'summary muted';
  $('summary').innerHTML = '<span class="spinner dark"></span> Reading today\'s activity...';
  try {
    const res = await fetch('/api/summary', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    $('summary').className = 'summary ready';
    $('summary').textContent = data.summary;
  } catch (e) {
    $('summary').innerHTML = `<div class="error-banner">⚠️ ${esc(/** @type {Error} */ (e).message)}</div>`;
  } finally {
    btn.disabled = false;
  }
});

$button('seedBtn').addEventListener('click', async () => {
  const res = await fetch('/api/demo/seed', { method: 'POST' });
  if (res.ok) {
    await loadStats();
    await loadFeed();
  }
});

// The owner (signed in with an OWNER_EMAILS address) can clear the feed; nobody else sees the button.
const clearBtn = $button('clearBtn');
window.aipAccount?.ready.then((a) => {
  clearBtn.hidden = a?.role !== 'owner';
});
clearBtn.addEventListener('click', async () => {
  if (!confirm('Remove every event from the dashboard? This can’t be undone.')) return;
  clearBtn.disabled = true;
  try {
    const res = await fetch('/api/demo/clear', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not clear the events.');
    window.uiToast('All events cleared.', 'ok');
    await loadStats();
    await loadFeed();
  } catch (e) {
    window.uiToast(/** @type {Error} */ (e).message, 'bad');
  } finally {
    clearBtn.disabled = false;
  }
});

setInterval(
  () =>
    document.querySelectorAll('[data-at]').forEach((el) => {
      el.textContent = ago(String(/** @type {HTMLElement} */ (el).dataset.at));
    }),
  30000,
);
setInterval(loadStats, 60000);
setInterval(loadStatus, 60000);

(async () => {
  await loadStats();
  await loadFeed();
  loadStatus();
  connect();
})();
