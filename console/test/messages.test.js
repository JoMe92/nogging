// TASK-CMF-004: the primary phone surfaces share one German-first catalog.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LOCALE, message, statusMessage } from '../web/messages.js';

test('message lookup defaults to German, falls back to English, and interpolates values', () => {
  assert.equal(DEFAULT_LOCALE, 'de');
  assert.equal(message('nav.attention'), 'Wartet auf dich');
  assert.equal(message('chat.title', {}, 'en'), 'Conversation');
  assert.equal(message('cockpit.itemWaits', { count: 2, items: 'Einträge' }), '2 Einträge warten auf die Product Owner');
  assert.equal(message('chat.title', {}, 'missing-locale'), 'Conversation');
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
