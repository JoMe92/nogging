// TASK-CMF-004: the primary phone surfaces share one German-first catalog.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LOCALE, message, statusMessage } from '../web/messages.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONSOLE_DIR } from './helpers/root.js';

test('message lookup defaults to German, falls back to English, and interpolates values', () => {
  assert.equal(DEFAULT_LOCALE, 'de');
  assert.equal(message('nav.attention'), 'Wartet auf dich');
  assert.equal(message('chat.title', {}, 'en'), 'Conversation');
  assert.equal(message('cockpit.itemWaits', { count: 2, items: 'Einträge' }), '2 Einträge warten auf die Product Owner');
  assert.equal(message('chat.title', {}, 'missing-locale'), 'Conversation');
  assert.match(message('chat.noOrchestrator'), /Kein Gespräch des Orchestration Agent/);
  assert.match(message('chat.noOrchestrator', {}, 'en'), /No Orchestration Agent conversation is recorded/);
});

test('Work record hints describe automatic reads without a Refresh control', () => {
  for (const locale of ['de', 'en']) {
    for (const key of ['record.partial', 'record.tokenBusy', 'record.failedHint']) {
      const hint = message(key, {}, locale);
      assert.doesNotMatch(hint, /Refresh|Aktualisieren/i, `${locale}: ${key}`);
      assert.match(hint, locale === 'de' ? /von selbst/ : /automatically/);
    }
  }
});

test('dynamic status codes resolve to plain localized words', () => {
  assert.equal(statusMessage('blocked'), 'Blockiert');
  assert.equal(statusMessage('needs_input'), 'Eingabe nötig');
  assert.equal(statusMessage('blocked', 'en'), 'Blocked');
  assert.equal(statusMessage('new_status'), 'new_status');
});

test('Planner, device, and Settings messages default to German and retain English fallback', () => {
  assert.equal(message('planner.pairThis'), 'Dieses Gerät koppeln');
  assert.equal(message('planner.pairThis', {}, 'en'), 'Pair this device');
  assert.equal(message('settings.modelsTier'), 'Modelle pro Stufe');
  assert.equal(message('settings.modelsTier', {}, 'en'), 'Models per tier');
});

test('Work routes share German status, route, freshness, and empty-state messages', () => {
  assert.equal(message('work.board'), 'Funktionen');
  assert.equal(message('work.roadmap'), 'Roadmap');
  assert.equal(message('work.deferred'), 'Zurückgestellt');
  assert.equal(message('work.loading'), 'Wird geladen …');
  assert.equal(message('work.updated', { age: 'vor 2 min' }), 'Aktualisiert: vor 2 min');
  assert.equal(message('work.unavailable', { what: 'Graph' }), 'Graph ist nicht verfügbar');
  assert.equal(message('work.loading', {}, 'en'), 'Loading…');
  assert.equal(message('board.action.top'), 'Nach oben');
  assert.equal(message('ticket.noSummary'), 'Noch keine Zusammenfassung.');
  assert.equal(message('queue.groupEligible'), 'Startbereit');
  assert.equal(message('roadmap.order'), 'Arbeitsreihenfolge');
  assert.equal(message('work.openOnly'), 'Nur offene');
  assert.equal(message('agents.planning'), 'Planung');
});

test('remaining Console sections share German messages and keep English fallback', () => {
  assert.equal(message('inbox.group.decision'), 'Entscheidungen');
  assert.equal(message('inbox.group.decision', {}, 'en'), 'Owner decisions');
  assert.equal(message('inbox.risk.high'), 'Hohes Risiko');
  assert.equal(message('inbox.defer'), 'Zurückstellen');
  assert.equal(message('discoveries.group.blocked'), 'Blockierend');
  assert.equal(message('discoveries.group.blocked', {}, 'en'), 'Blocking');
  assert.equal(message('release.level.ok'), 'Bestanden');
  assert.equal(message('release.level.ok', {}, 'en'), 'Passes');
  assert.equal(message('dashboard.byDay'), 'Nach Tag');
  assert.equal(message('dashboard.byDay', {}, 'en'), 'By day');
  assert.equal(message('delivery.openPulls'), 'Offene Pull Requests');
  assert.equal(message('delivery.openPulls', {}, 'en'), 'Open pull requests');
  assert.equal(message('usage.quota'), 'Kontingentfenster');
  assert.equal(message('usage.quota', {}, 'en'), 'Quota windows');
  assert.equal(message('health.level.watch'), 'Beobachten');
  assert.equal(message('health.unavailable', {}, 'en'), 'Could not be read; the Console tries again shortly.');
  assert.equal(message('design.title'), 'Designsystem');
  assert.equal(message('design.title', {}, 'en'), 'Design system');
  assert.equal(statusMessage('deferred'), 'Zurückgestellt');
});

// TASK-CAX-009: the Console page is German, and the default catalog speaks for it.
test('the page declares German', async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { CONSOLE_DIR } = await import('./helpers/root.js');
  const html = readFileSync(join(CONSOLE_DIR, 'web', 'index.html'), 'utf8');
  assert.match(html, /<html lang="de">/);
  assert.doesNotMatch(html, /lang="en"/);
  assert.equal(DEFAULT_LOCALE, 'de');
  const { CATALOGS } = await import('../web/messages.js');
  const missing = Object.keys(CATALOGS.en).filter((key) => !Object.hasOwn(CATALOGS.de, key));
  assert.deepEqual(missing, [], 'every English entry has a German one');
});

// TASK-CAX-009: what the Console itself says on a route comes from the German table; only the
// data of an answer (names, titles, ids, server text) may be anything else.
test("every route's loaded, empty, stale and error fixtures render no Console-owned text outside the message table", async () => {
  const { walk } = await import('./helpers/fake-dom.js');
  const { CATALOGS } = await import('../web/messages.js');
  const { agentsNodes } = await import('../web/views/agents.js');
  const { developmentNodes, eligibleNodes, resultNodes } = await import('../web/views/cockpit-overview.js');
  const { automationModel } = await import('../web/automation-model.js');
  const { automationNodes } = await import('../web/views/automation.js');
  const { guideNodes, starterNodes } = await import('../web/onboarding.js');
  const { plannerClient } = await import('../web/planner-client.js');
  const NOW = Date.parse('2026-12-11T12:00:00Z');
  const AT = '2026-12-11T11:59:00Z';

  // The fixtures: every string in them is answer data, never Console copy.
  const session = { name: 'lead-a', role: 'lead', bead_id: 'SPEC-a', harness: 'claude', backend: 'tmux', state: 'idle', status: 'limit',
    limit_reset_at: null, status_source: 'event', lifecycle_state: 'running', started_at: '2026-12-11T11:00:00Z' };
  const groups = (execution) => ({ groups: { orchestrator: [], planning: [], loop: [], execution }, unmanaged: [] });
  const agents = {
    loaded: { fetched_at: AT, stale: false, live: false, data: groups([session]), error: null },
    empty: { fetched_at: AT, stale: false, live: false, data: groups([]), error: null },
    stale: { fetched_at: '2026-12-11T11:40:00Z', stale: true, live: false, data: groups([session]), error: null },
    error: { fetched_at: null, stale: false, data: null, error: { code: 'network', message: 'The Console did not answer' } },
  };
  const task = (id, extra = {}) => ({ id, done: false, text: `Task ${id}.`, size: 600, bead_id: `SPEC-${id.toLowerCase()}`,
    bead_status: 'open', ready: true, blockers: [], ...extra });
  const roadmap = { changes: [{ name: 'alpha', summary: 'About alpha.', state: 'open', tasks_done: 1, tasks_total: 3, in_work: 1,
    tasks: [task('A1', { done: true, bead_status: 'closed' }), task('A2', { bead_status: 'in_progress', ready: false }), task('A3')] }],
  flow: { closed_7d: 4 } };
  const read = (data, failure = null) => ({ reply: data ? { fetched_at: AT, stale: false, data } : null, failure, loaded: true });
  const delivery = { sections: { merged: { state: 'ok', items: [] } } };
  const check = (name) => ({ check: name, ok: name !== 'enabled', reason: `${name} reason`, action: name === 'enabled' ? 'enable it' : null });
  const automation = { version: 1, state: 'enabled', policy: { enabled: false }, errors: [], paused: null,
    checks: ['enabled', 'configured', 'not_paused', 'setup', 'window', 'budget', 'quota', 'capacity'].map(check),
    enrolments: [], withdrawn: [], candidates: [], next: null, explanation: 'No automatic start.', merges: 'Never merges.', audit: [] };
  const refused = await plannerClient(async () => ({ status: 409, json: async () => ({ error: { code: 'turn_running', message: 'busy' } }) }))
    .context('a'.repeat(32));

  const { commitsBlock, tokensBlock } = await import('../web/ticket-work-record.js');
  const { pendingSection } = await import('../web/views/settings.js');
  const usage = (events) => tokensBlock({ state: 'fresh', usage: 'known', events, tokens: { input: 10 }, unknown: false });
  const renders = {
    'ticket usage': [usage(1), usage(3)],
    'ticket partial': commitsBlock({ state: 'partial', counted: 1, total: 2 }),
    'ticket stale': tokensBlock({ state: 'stale' }),
    'settings pending': pendingSection([{ id: session.bead_id }]),
    'agents loaded': agentsNodes(agents.loaded, NOW), 'agents empty': agentsNodes(agents.empty, NOW),
    'agents stale': agentsNodes(agents.stale, NOW), 'agents error': agentsNodes(agents.error, NOW),
    'development loaded': developmentNodes(read(roadmap), NOW), 'development empty': developmentNodes(read({ changes: [] }), NOW),
    'development error': developmentNodes(read(null, 'The Console did not answer.'), NOW),
    'next loaded': eligibleNodes(read(roadmap), NOW), 'next empty': eligibleNodes(read({ changes: [] }), NOW),
    'next stale': eligibleNodes({ ...read(roadmap), failure: 'The Console did not answer.' }, NOW),
    'results loaded': resultNodes(read(delivery), { reply: { data: roadmap } }, NOW), 'results error': resultNodes(read(null, 'down'), null, NOW),
    'automation loaded': automationNodes(automationModel(automation), { onEnrol: () => {} }), 'automation unavailable': automationNodes(null),
    guide: guideNodes({ onHide: () => {} }), starters: starterNodes({ onPick: () => {} }),
    'planner refusal': [document.createTextNode(refused.text)],
  };

  // Product and agent names are names, not copy.
  const data = new Set(['Claude Code', 'tmux', 'claude', 'codex', 'pi', 'antigravity']);
  const collect = (value) => {
    if (typeof value === 'string') data.add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  collect([agents, roadmap, delivery, automation]);
  const dataStrings = [...data].filter((value) => value.length > 1).sort((a, b) => b.length - a.length);
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const PLACEHOLDER = /\{[a-zA-Z][a-zA-Z0-9_]*\}/;
  const templates = Object.values(CATALOGS.de).map((value) => String(value).trim())
    .filter((value) => /[A-Za-zÄÖÜäöüß]{3,}/.test(value.split(PLACEHOLDER).join('')))
    .map((value) => new RegExp(`^${value.split(PLACEHOLDER).map((piece) => escape(piece.trim())).join('[\\s\\S]*?')}$`));
  const german = new Set(Object.values(CATALOGS.de));
  const englishOnly = Object.values(CATALOGS.en).filter((value) => !PLACEHOLDER.test(value) && value.length >= 16
    && value.includes(' ') && !german.has(value));
  const dataPatterns = dataStrings.map((value) => new RegExp(`(?<![\\p{L}\\d])${escape(value)}(?![\\p{L}\\d])`, 'gu'));
  // A command name stays a command (`nogg api roadmap`); a label may end in a colon.
  const owned = (raw) => {
    const part = raw.replace(/:$/, '').trim();
    return /^[\s\d.,:;·()\-–—/+%#?!…|→✓✗]*$/.test(part) || /^(\.\/scripts\/)?nogg [a-z -]+$/.test(part)
      || german.has(part) || templates.some((template) => template.test(part));
  };

  const strays = [];
  for (const [route, nodes] of Object.entries(renders)) {
    for (const root of [nodes].flat()) {
      walk(root, (node) => {
        if (node.tag !== '#text' || !node.text) return;
        if (route.startsWith('ticket ') && ['input', 'fresh', 'partial', 'stale'].includes(node.text)) return; // Work record data
        let rest = node.text;
        for (const pattern of dataPatterns) rest = rest.replace(pattern, ' ');
        for (const english of englishOnly) if (rest.includes(english)) strays.push(`${route}: English "${english}"`);
        for (const part of rest.split(' · ').map((piece) => piece.replace(/\s+/g, ' ').trim())) {
          if (!owned(part)) strays.push(`${route}: "${part}"`);
        }
      });
    }
  }
  assert.deepEqual(strays, []);
});

test('the English catalog holds no German copy, and plan tabs and push texts come from the table', async () => {
  const { CATALOGS } = await import('../web/messages.js');
  const german = /[äöüÄÖÜß„]|\b(Ideen|Neue|Wartet|Arbeit|Mit dem|Direkt als|Neuigkeiten)\b/;
  assert.deepEqual(Object.entries(CATALOGS.en).filter(([, v]) => german.test(v)).map(([k]) => k), []);
  const { PLAN_TABS } = await import('../web/plan-reader.js');
  assert.deepEqual(PLAN_TABS.map((tab) => tab.label), ['proposal', 'design', 'tasks', 'specs'].map((id) => message(`plan.tab.${id}`)));
  const { readFileSync } = await import('node:fs');
  const { CONSOLE_DIR } = await import('./helpers/root.js');
  const sw = readFileSync(`${CONSOLE_DIR}/web/sw.js`, 'utf8');
  assert.ok(sw.includes(`'${message('notify.push.generic')}'`), 'the worker\'s generic text is the table\'s');
  assert.ok(sw.includes(`\`${message('notify.push.count', { count: '${count}' })}\``), 'the worker\'s count text is the table\'s');
});

// TASK-AIC-005: a key written twice in one catalog silently keeps only its last text.
test('each message key is written once per catalog, and both catalogs hold the same keys', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../web/messages.js', import.meta.url), 'utf8');
  for (const name of ['EN', 'DE']) {
    const start = source.indexOf(`const ${name} = Object.freeze({`);
    const body = source.slice(start, source.indexOf('\n});', start));
    const keys = [...body.matchAll(/['"]([\w.-]+)['"]\s*:\s*['"`]/g)].map((m) => m[1]);
    const twice = keys.filter((key, i) => keys.indexOf(key) !== i);
    assert.deepEqual(twice, [], `${name} writes these keys more than once`);
  }
  const { CATALOGS } = await import('../web/messages.js');
  assert.deepEqual(Object.keys(CATALOGS.de).sort(), Object.keys(CATALOGS.en).sort());
  assert.equal(message('settings.refreshNote', {}, 'en'), 'Refresh reads the evidence once, now. It never changes a worker.');
  assert.equal(message('settings.refreshNote'), 'Aktualisieren liest jetzt einmal den Stand. Ein Agent wird dadurch nicht verändert.');
  assert.equal(message('review.criteria.failed'), 'fehlgeschlagen');
  assert.equal(message('roadmap.tasksClosed', { count: 3 }, 'en'), '3 tasks closed');
});

test('TASK-AIG-003: "Nothing was sent" is in the German and English catalogs', () => {
  assert.match(message('reply.nothingSent', {}, 'en'), /^Nothing was sent/);
  assert.match(message('reply.nothingSent', {}, 'de'), /^Nichts wurde gesendet/);
});

test('TASK-CPX-002: the latest control names the unread count in German and English', () => {
  const args = (locale, count) => ({ count, messages: message(count === 1 ? 'chat.newMessage' : 'chat.newMessages', {}, locale) });
  assert.equal(message('chat.jumpLatestCount', args('de', 2), 'de'), 'Zur neuesten Nachricht, 2 neue Nachrichten darunter');
  assert.equal(message('chat.jumpLatestCount', args('en', 1), 'en'), 'Jump to latest, 1 new message below');
});

test('TASK-CPX-003: the system row labels are in the German and English catalogs', () => {
  for (const locale of ['de', 'en']) {
    assert.equal(message('chat.system', {}, locale), 'System');
    assert.equal(message('chat.systemNogging', {}, locale), 'Nogging');
  }
});

test('TASK-CPX-004: the short status words and the empty text are in the German and English catalogs', async () => {
  for (const key of ['chat.state.loading', 'chat.state.connected', 'chat.state.offline', 'chat.state.login', 'chat.more', 'chat.emptyReply', 'chat.noMessages']) {
    for (const locale of ['de', 'en']) {
      const text = message(key, {}, locale);
      assert.ok(text && text !== key, `${key} in ${locale}`);
      if (key.startsWith('chat.state.')) assert.ok(text.length <= 12, `${key} is a short word in ${locale}`);
    }
  }
});

test('TASK-CPX-006: the day words and the beginning marker exist in German and English', () => {
  assert.equal(message('chat.today', {}, 'de'), 'Heute');
  assert.equal(message('chat.yesterday', {}, 'de'), 'Gestern');
  assert.equal(message('chat.historyStart', {}, 'de'), 'Beginn des Gesprächs');
  assert.equal(message('chat.today', {}, 'en'), 'Today');
  assert.equal(message('chat.yesterday', {}, 'en'), 'Yesterday');
  assert.equal(message('chat.historyStart', {}, 'en'), 'Beginning of the conversation');
  // TASK-CX4-002: the first-message row.
  assert.equal(message('chat.firstMessage', {}, 'de'), 'Erste Nachricht');
  assert.equal(message('chat.firstMessage', {}, 'en'), 'First message');
  assert.equal(message('chat.firstMessageLabel', {}, 'de'), 'Erste Nachricht des Gesprächs');
  assert.equal(message('chat.firstMessageLabel', {}, 'en'), 'First message of the conversation');
});

test('TASK-CPX-007: the pending and unconfirmed words exist in German and English', () => {
  assert.equal(message('chat.pending', {}, 'de'), 'Wird gesendet');
  assert.equal(message('chat.unconfirmed', {}, 'de'), 'Unbestätigt');
  assert.equal(message('chat.pending', {}, 'en'), 'Sending');
  assert.equal(message('chat.unconfirmed', {}, 'en'), 'Unconfirmed');
});

test('TASK-CPY-003: the back control, the agent name and the dot name are in German and English', () => {
  assert.equal(message('chat.backLabel', {}, 'de'), 'Zurück');
  assert.equal(message('chat.backLabel', {}, 'en'), 'Back');
  for (const locale of ['de', 'en']) {
    assert.equal(message('chat.agentLabel', { role: 'Orchestrator', agent: 'Claude' }, locale), 'Orchestrator · Claude');
    assert.match(message('chat.stateLabel', { state: 'Live' }, locale), /Live$/);
  }
});

test('TASK-CX3-003: the catalogs hold the question texts', () => {
  for (const key of ['chat.question', 'chat.questionOpen', 'chat.questionOpenLink']) {
    assert.notEqual(message(key), key);
    assert.notEqual(message(key, {}, 'en'), key);
    assert.notEqual(message(key), message(key, {}, 'en'));
  }
  assert.match(message('chat.questionOpen'), /Terminal/);
  assert.match(message('chat.questionOpen', {}, 'en'), /terminal/);
});

test('TASK-CX3-004: the catalogs hold the unread mark and count texts', () => {
  for (const key of ['chat.unreadMark', 'chat.unreadOne', 'chat.unreadMany']) {
    assert.notEqual(message(key), key);
    assert.notEqual(message(key, {}, 'en'), key);
    assert.notEqual(message(key), message(key, {}, 'en'));
  }
  assert.match(message('chat.unreadMany', { count: 3 }), /^3 Unterhaltungen/);
  assert.match(message('chat.unreadMany', { count: 3 }, 'en'), /^3 conversations/);
});

test('TASK-CX4-003: the catalogs hold the ended-conversations group label', () => {
  assert.equal(message('chat.endedGroup'), 'Beendet');
  assert.equal(message('chat.endedGroup', {}, 'en'), 'Ended');
});

test('TASK-CX5-002: the catalogs hold the runtime notice, usage limit and terminal wait texts', () => {
  assert.equal(message('chat.runtime', { runtime: 'Claude' }), 'Claude-Laufzeit');
  assert.equal(message('chat.runtime', { runtime: 'Claude' }, 'en'), 'Claude runtime');
  assert.equal(message('chat.limit', { agent: 'Orchestrator' }), 'Orchestrator hat ein Nutzungslimit erreicht');
  assert.equal(message('chat.limit', { agent: 'Orchestrator' }, 'en'), 'Orchestrator has reached a usage limit');
  assert.equal(message('chat.terminalWait', { agent: 'Orchestrator' }), 'Orchestrator wartet am Terminal auf eine Bestätigung');
  assert.equal(message('chat.terminalWait', { agent: 'Orchestrator' }, 'en'), 'Orchestrator waits for a confirmation at the terminal');
});

test('TASK-CX5-004: the catalogs hold the image count and the cut note', () => {
  assert.equal(message('chat.imageOne'), '1 Bild');
  assert.equal(message('chat.imageMany', { count: 3 }), '3 Bilder');
  assert.equal(message('chat.cut'), 'gekürzt');
  assert.equal(message('chat.imageOne', {}, 'en'), '1 image');
  assert.equal(message('chat.imageMany', { count: 3 }, 'en'), '3 images');
  assert.equal(message('chat.cut', {}, 'en'), 'shortened');
});

// console-chat-first-stage-1 TASK-CFS-001 Decision 4: one name per concept, no command in visible text.
test('no German message value names a nogg command outside the terminal detail, and the navigation labels are unique', async () => {
  const { CATALOGS, message } = await import('../web/messages.js');
  const naming = Object.entries(CATALOGS.de).filter(([, value]) => /\bnogg /.test(value)).map(([key]) => key);
  assert.deepEqual(naming, [], 'a host command belongs in the collapsed "Im Terminal" detail');
  for (const key of ['chat.loginText', 'session.loginEnded', 'ticket.loginEnded', 'refusal.login_required', 'bld.loginNext']) {
    assert.match(message(key), /auf dem Host einen neuen Anmeldelink/, key);
  }
  const { SECTION_MESSAGES, BAR_MESSAGES, SEGMENT_MESSAGES } = await import('../web/shell.js');
  for (const table of [SECTION_MESSAGES, BAR_MESSAGES, SEGMENT_MESSAGES]) {
    const labels = Object.values(table).map((key) => message(key));
    assert.equal(new Set(labels).size, labels.length, labels.join(', '));
  }
  assert.deepEqual(Object.values(SECTION_MESSAGES).map((key) => message(key)), ['Chat', 'Wartet auf dich', 'Arbeit', 'Mehr']);
  assert.deepEqual(Object.values(BAR_MESSAGES).map((key) => message(key)), ['Chat', 'Wartet', 'Arbeit', 'Mehr']);
  assert.deepEqual(Object.values(SEGMENT_MESSAGES).map((key) => message(key)), ['Aufgaben', 'Agenten']);
  const { MORE_GROUPS } = await import('../web/views/more.js');
  const navigation = [...Object.values(SECTION_MESSAGES), ...Object.values(SEGMENT_MESSAGES), ...MORE_GROUPS.map((group) => group.title)].map((key) => message(key));
  assert.equal(new Set(navigation).size, navigation.length, navigation.join(', '));
  for (const old of ['Cockpit', 'Overview', 'Übersicht', 'Features', 'Funktionen', 'Dashboard', 'Queue and Roadmap', 'Warteschlange und Roadmap']) {
    assert.ok(!navigation.includes(old), old);
  }
  // Every key the four destinations, the segment row and Mehr show has a German value of its own.
  for (const group of MORE_GROUPS) for (const key of [group.title, ...group.links.map((link) => link.label)]) assert.ok(Object.hasOwn(CATALOGS.de, key), key);
  for (const key of ['more.help', 'more.device', 'nav.workSegments', 'nav.install']) assert.ok(Object.hasOwn(CATALOGS.de, key), key);
  assert.equal(message('more.delivery.history'), 'Verlauf', 'History reads Verlauf');
});

test('the not-found link reads Zum Chat', async () => {
  const { message } = await import('../web/messages.js');
  assert.equal(message('error.backChat'), 'Zum Chat');
  const app = readFileSync(join(CONSOLE_DIR, 'web', 'app.js'), 'utf8');
  assert.match(app, /el\('a', \{ href: '#\/' \}, message\('error\.backChat'\)\)/, 'the not-found page links to #/ with that text');
});

test('TASK-CS2-005: every action outcome line and the ticket page fallbacks exist in German and English', async () => {
  const { CATALOGS } = await import('../web/messages.js');
  const keys = ['ticket.noTitle', 'ticket.leadHolds', 'outcome.accept.done', 'outcome.reject.done', 'outcome.move.refused',
    'outcome.move.failed', 'outcome.move.error'];
  for (const kind of ['review', 'sendBack', 'release', 'plan', 'create']) {
    for (const state of ['done', 'refused', 'failed', 'error']) keys.push(`outcome.${kind}.${state}`);
  }
  for (const key of keys) {
    assert.ok(Object.hasOwn(CATALOGS.en, key), `English fallback ${key}`);
    assert.ok(Object.hasOwn(CATALOGS.de, key), `German ${key}`);
  }
  assert.equal(message('ticket.noTitle'), '(ohne Titel)');
  const de = Object.values(CATALOGS.de).join('\n');
  assert.doesNotMatch(de, /--full-access|Beads ohne Lead|„accepted“/);
});

test('TASK-CS2-005: the ticket page and the Board hold no hardcoded English fallback', () => {
  for (const file of ['views/ticket.js', 'views/ticket-plan-results.js', 'views/ticket-release-review.js', 'views/board.js']) {
    const source = readFileSync(join(CONSOLE_DIR, 'web', file), 'utf8');
    assert.doesNotMatch(source, /'\(no title\)'|', a Lead holds it'/, file);
  }
});

test('The error way-out and the fallbacks are German and name no command (TASK-CS2-014)', () => {
  assert.equal(message('agents.unknownDirectory'), '(Verzeichnis unbekannt)');
  assert.equal(message('delivery.noTicket'), 'keins');
  for (const key of ['state.loginTitle', 'state.loginText']) {
    assert.doesNotMatch(message(key), /nogg|erneut/i, key);
  }
});

test('TASK-CS2-016: enrolling a device is "registrieren" everywhere and "Anmelden" means only the login', async () => {
  const { CATALOGS } = await import('../web/messages.js');
  // Ticket enrolment for automatic starts (automation.*, tkrel.*) is a different act and keeps its own word.
  const device = Object.keys(CATALOGS.en).filter((key) => /enrol/i.test(CATALOGS.en[key]) && !/^(automation|tkrel)\./.test(key));
  assert.ok(device.length > 10);
  for (const key of device) {
    if (!/log(ged)?[- ]in/i.test(CATALOGS.en[key])) assert.doesNotMatch(CATALOGS.de[key], /anmeld|angemeldet|Anmeldung/i, key);
    assert.match(CATALOGS.de[key], /registr/i, key);
  }
  for (const table of ['en', 'de']) {
    assert.match(CATALOGS[table]['planner.pairHint'], table === 'de' ? /Geräte/ : /Devices/, 'the hint names the page with the button');
    assert.doesNotMatch(CATALOGS[table]['planner.pairHint'], /Plan/);
  }
});
