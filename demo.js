// Sample mode for the Automation Dashboard: answers in place of the Claude API when no API key is set.
// respond(body) gets the exact request the app would send to messages.create() and returns { text }:
// a short daily summary built from the real stats and recent events in the request (the same numbers
// Claude would see), so every figure in it matches the dashboard. See lib/claude.js (useDemo).

/** @type {Record<string, string>} */
const NAMES = {
  'whatsapp-receptionist': 'WhatsApp receptionist',
  'docs-chat': 'Docs chat',
  'support-copilot': 'Support copilot',
  'lead-chatbot': 'Lead chatbot',
  'content-engine': 'Content engine',
  'phone-receptionist': 'Phone receptionist',
  'invoice-reader': 'Invoice reader',
  'review-replies': 'Review replies',
  'meeting-notes': 'Meeting notes',
  'site-chatbot-builder': 'Website chatbots',
};

/**
 * Per-app numbers and recent events, as the summary prompt from server.js lists them.
 * @typedef {{ [app: string]: { last24h: number, byType: Record<string, number> } }} PerAppStats
 * @typedef {{ priority?: string, escalate?: boolean, found?: boolean, stars?: number, temperature?: string,
 *   answered?: boolean }} PromptEventDetails
 * @typedef {{ app: string, type: string, at: string, details?: PromptEventDetails }} PromptEvent
 */

/**
 * The text of the newest message in a Claude request.
 * @param {ClaudeRequest} body
 */
function userText(body) {
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  const last = msgs[msgs.length - 1];
  if (!last) return '';
  return typeof last.content === 'string'
    ? last.content
    : (last.content || []).flatMap((b) => (b?.type === 'text' ? [b.text] : [])).join('\n');
}

/**
 * The JSON written after `label` in the prompt (up to the `next` label), or null.
 * @param {string} text
 * @param {string} label
 * @param {string} [next]
 * @returns {unknown}
 */
function section(text, label, next) {
  const start = text.indexOf(`${label}\n`);
  if (start < 0) return null;
  const from = start + label.length + 1;
  const end = next ? text.indexOf(`\n${next}`, from) : -1;
  try {
    return JSON.parse(text.slice(from, end < 0 ? undefined : end).trim());
  } catch {
    return null;
  }
}

/** @param {unknown} n */
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
/** @param {unknown} n @param {string} one @param {string} [many] */
const plural = (n, one, many = `${one}s`) => `${fmt(n)} ${Number(n) === 1 ? one : many}`;
/** @param {string[]} parts */
const list = (parts) =>
  parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;

/** @param {string} text */
function summarise(text) {
  const t = /** @type {Record<string, number>} */ (section(text, 'STATS (last 24h):', 'PER APP:') || {});
  const perApp = /** @type {PerAppStats} */ (section(text, 'PER APP:', 'RECENT EVENTS:') || {});
  const recent = /** @type {PromptEvent[]} */ (section(text, 'RECENT EVENTS:') || []);
  const total = Number(t.events24h) || 0;
  const active = Object.entries(perApp)
    .filter(([, v]) => v && v.last24h > 0)
    .sort((a, b) => b[1].last24h - a[1].last24h);
  const bullets = [];

  if (!total) {
    bullets.push('• It has been quiet: no activity from any of the ten automations in the last 24 hours.');
    bullets.push('• Nothing needs your attention right now: no bookings, leads, tickets or handoffs waiting.');
    bullets.push(
      '• Suggestion: send a quick WhatsApp broadcast or post from the content engine to bring in some conversations today.',
    );
    return bullets.join('\n');
  }

  // 1. The headline.
  const top = active.slice(0, 2).map(([id, v]) => `${NAMES[id] || id} (${fmt(v.last24h)})`);
  bullets.push(
    `• ${plural(total, 'event')} across ${plural(active.length, 'automation')} in the last 24 hours${top.length ? `, busiest: ${list(top)}` : ''}.`,
  );

  // 2. Money and customers.
  const money = [];
  if (t.bookings)
    money.push(
      `${plural(t.bookings, 'booking')}${t.bookingValueJmd ? ` worth JMD ${fmt(Math.round(t.bookingValueJmd))}` : ''}`,
    );
  if (t.leads) money.push(`${plural(t.leads, 'new lead')}`);
  if (t.calls)
    money.push(
      `${plural(t.calls, 'phone call')} handled${t.messagesTaken ? ` (${plural(t.messagesTaken, 'message')} taken for you)` : ''}`,
    );
  if (money.length) bullets.push(`• Customers: ${list(money)}.`);

  // 3. The work done for you.
  const work = [];
  if (t.ticketsAnalyzed) work.push(`${plural(t.ticketsAnalyzed, 'support ticket')} triaged and drafted`);
  if (t.docQuestions) work.push(`${plural(t.docQuestions, 'document question')} answered`);
  if (t.botAnswers) work.push(`${plural(t.botAnswers, 'website visitor')} answered by your chatbots`);
  if (t.documentsRead)
    work.push(
      `${plural(t.documentsRead, 'invoice or receipt', 'invoices and receipts')} read${t.lineItems ? ` (${plural(t.lineItems, 'line item')})` : ''}`,
    );
  if (t.reviewReplies)
    work.push(
      `${plural(t.reviewReplies, 'review reply', 'review replies')} drafted${t.reviewsPosted ? `, ${fmt(t.reviewsPosted)} posted` : ''}`,
    );
  if (t.meetings)
    work.push(
      `${plural(t.meetings, 'meeting')} summarised${t.actionItems ? ` with ${plural(t.actionItems, 'action item')}` : ''}`,
    );
  if (t.contentPieces) work.push(`${plural(t.contentPieces, 'content piece')} written`);
  // Keep the bullet readable: the four biggest numbers.
  const topWork = work
    .map((w) => ({ w, n: Number(String(w).replace(/,/g, '').match(/\d+/)) }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 4)
    .map((x) => x.w);
  if (topWork.length)
    bullets.push(
      `• Done for you: ${list(topWork)}${work.length > 4 ? `, plus ${plural(work.length - 4, 'other task')}` : ''}.`,
    );

  // 4. What stands out (from the recent events' details).
  const flags = [];
  const escalated = recent.filter((e) => e.app === 'support-copilot' && e.details?.escalate).length;
  const urgent = recent.filter(
    (e) => e.app === 'support-copilot' && ['urgent', 'high'].includes(e.details?.priority ?? ''),
  ).length;
  const unanswered = recent.filter((e) => e.type === 'doc_question' && e.details?.found === false).length;
  const lowReviews = recent.filter((e) => e.type === 'review_reply' && Number(e.details?.stars) <= 2).length;
  const hot = recent.filter((e) => e.type === 'lead' && e.details?.temperature === 'hot').length;
  const botMisses = recent.filter((e) => e.type === 'bot_chat' && e.details?.answered === false).length;
  if (t.handoffs) flags.push(`${plural(t.handoffs, 'WhatsApp chat')} handed to a human`);
  if (escalated) flags.push(`${plural(escalated, 'support ticket')} flagged for a supervisor`);
  else if (urgent) flags.push(`${plural(urgent, 'high-priority ticket')}`);
  if (lowReviews) flags.push(`${plural(lowReviews, 'review')} of 2 stars or less`);
  if (unanswered) flags.push(`${plural(unanswered, 'document question')} the docs couldn't answer`);
  if (botMisses) flags.push(`${plural(botMisses, 'website question')} your chatbot couldn't answer`);
  if (hot) flags.push(`${plural(hot, 'hot lead')}`);
  if (flags.length) bullets.push(`• Needs a look: ${list(flags.slice(0, 3))}.`);

  // 5. One practical suggestion.
  let tip;
  if (t.handoffs)
    tip =
      t.handoffs === 1
        ? "reply to the WhatsApp chat that was handed to you before anything else, so that customer isn't left waiting."
        : `reply to the ${fmt(t.handoffs)} WhatsApp chats that were handed to you before anything else, so those customers aren't left waiting.`;
  else if (escalated)
    tip = `review the ${escalated === 1 ? 'escalated ticket' : `${fmt(escalated)} escalated tickets`} first; they need a supervisor's decision.`;
  else if (hot)
    tip = `call or message the ${hot === 1 ? 'hot lead' : `${fmt(hot)} hot leads`} today while they're still interested.`;
  else if (lowReviews)
    tip = 'post the replies to the low-star reviews quickly; a calm public response matters more than the rating.';
  else if (unanswered)
    tip = 'add the missing information to your documents so the docs chat can answer those questions next time.';
  else if (t.leads && t.bookings < t.leads)
    tip = `follow up the ${plural(t.leads, 'lead')} today; only ${plural(t.bookings, 'booking')} came in, so there's room to convert more.`;
  else if (t.contentPieces && !t.bookings)
    tip = 'schedule the new content pieces for this evening, when your audience is most active, to bring in bookings.';
  else if (t.actionItems)
    tip = `assign owners and due dates to the ${plural(t.actionItems, 'action item')} from today's meetings.`;
  else tip = "keep the momentum going: share one of the content engine's posts on WhatsApp status tonight.";
  bullets.push(`• Suggestion: ${tip}`);

  return bullets.slice(0, 5).join('\n');
}

module.exports = {
  /** @param {ClaudeRequest} body */
  respond(body) {
    return { text: summarise(userText(body)) };
  },
};
