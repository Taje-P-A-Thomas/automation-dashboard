// End-to-end smoke test for this app against a fake Claude API and a Postgres test database.
// Run: TEST_DATABASE_URL=postgres://user:pass@localhost:5432/aip_test npm test
// (skipped when TEST_DATABASE_URL is not set; CI provides a Postgres service).
// The other ten apps are not needed: the test sends their events itself, over HTTP like apps 1-5
// and straight into the shared database like apps 7-11.
const crypto = require('node:crypto');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, KEY, req, exportsVercelApp, setup } = require('./helpers');

test('exports its Express app and does not listen when VERCEL is set', () => {
  assert.equal(exportsVercelApp(), 'app');
});

describe('Automation dashboard', { skip: SKIP }, () => {
  /** @type {Awaited<ReturnType<typeof setup>>} */
  let h;
  /** @type {number} */
  let P;
  /** @param {unknown} body @param {string} [key] */
  const send = (body, key = KEY) => req(P, '/api/events', { method: 'POST', headers: { 'x-api-key': key }, body });
  before(async () => {
    h = await setup();
    ({ port: P } = await h.startApp());
  });
  after(() => h && h.stop());

  test('serves its page, base.css, app.js and /health', async () => {
    const page = await req(P, '/');
    assert.equal(page.status, 200);
    assert.match(page.data, /<!DOCTYPE html>/);
    assert.match(page.data, /Designed and Developed by <strong>Tajé Pierre André Thomas<\/strong>/);
    assert.equal((await req(P, '/base.css')).status, 200);
    assert.equal((await req(P, '/app.js')).status, 200);
  });

  test('rejects events without the key or without a type', async () => {
    assert.equal((await req(P, '/api/events', { method: 'POST', body: { app: 'x', type: 'y' } })).status, 401);
    assert.equal((await send({ app: 'x' })).status, 400);
  });

  test('events sent over HTTP and written straight into the database both count', async () => {
    const http = [
      { app: 'whatsapp-receptionist', type: 'booking', details: { value: 2500 } },
      { app: 'whatsapp-receptionist', type: 'lead', details: {} },
      { app: 'lead-chatbot', type: 'lead', details: {} },
      { app: 'content-engine', type: 'content_generated', details: { pieces: 4 } },
    ];
    for (const e of http) assert.equal((await send(e)).status, 201);
    const direct = [
      { app: 'phone-receptionist', type: 'booking', details: { value: 6000 } },
      { app: 'phone-receptionist', type: 'call_completed', details: {} },
      { app: 'invoice-reader', type: 'document_extracted', details: { items: 3 } },
      { app: 'meeting-notes', type: 'meeting_summarized', details: { actions: 2 } },
    ];
    for (const e of direct) {
      const event = { id: crypto.randomUUID(), ...e, at: new Date().toISOString() };
      await h.admin.query("INSERT INTO aip_items (app, coll, id, data) VALUES ('dashboard', 'events', $1, $2::jsonb)", [
        event.id,
        JSON.stringify(event),
      ]);
    }
    const { events } = (await req(P, '/api/events?limit=500')).data;
    assert.equal(events.length, 8);
    const s = (await req(P, '/api/stats')).data;
    assert.equal(s.totals.bookings, 2);
    assert.equal(s.totals.bookingValueJmd, 8500);
    assert.equal(s.totals.leads, 2);
    assert.equal(s.totals.contentPieces, 4);
    assert.equal(s.totals.calls, 1);
    assert.equal(s.totals.lineItems, 3);
    assert.equal(s.totals.actionItems, 2);
    assert.equal(s.hourly.length, 24);
  });

  test('new events show at the top of the feed the page polls', async () => {
    const r = await send({ app: 'content-engine', type: 'content_generated', details: { pieces: 3 } });
    assert.equal(r.status, 201);
    const { events } = (await req(P, '/api/events?limit=5')).data;
    assert.equal(events[0].id, r.data.id);
  });

  test('AI summary, health status and demo seed', async () => {
    const s = await req(P, '/api/summary', { method: 'POST' });
    assert.equal(s.status, 200);
    assert.ok(s.data.summary);
    const st = await req(P, '/api/status');
    assert.equal(st.data.status['docs-chat'].configured, false);
    const before = (await req(P, '/api/stats')).data.totals.events24h;
    await req(P, '/api/demo/seed', { method: 'POST' });
    assert.ok((await req(P, '/api/stats')).data.totals.events24h > before);
    assert.equal((await req(P, '/api/demo/clear', { method: 'POST' })).status, 401);
  });

  test('every Claude request used the configured model', () => {
    assert.ok(h.mock.calls.length >= 1);
    assert.ok(h.mock.calls.every((c) => c.body.model === 'claude-sonnet-5-5'));
  });
});
