import test from 'node:test';
import assert from 'node:assert/strict';
import { hasClass, textOf } from './helpers/fake-dom.js';
import { settingsNodes } from '../web/views/settings.js';
import { formatFreshness } from '../web/format.js';

const now = Date.parse('2026-01-01T12:00:00Z');
const read = (seconds) => ({ fetched_at: new Date(now - seconds * 1000).toISOString() });

const keys = {
  updated: 'settings.updated', notRead: 'settings.notRead', stale: 'settings.stale',
};

for (const [reply, text] of [
  [read(40), 'Aktualisiert: vor 40 s'],
  [read(90), 'Aktualisiert: vor 1 min'],
  [read(0), 'Aktualisiert: gerade eben'],
  [{}, 'Noch nicht gelesen'],
]) {
  test(`freshness: ${text}`, () => {
    assert.deepEqual(formatFreshness(reply, now, keys), { text, stale: false, parts: [text] });
  });
}

for (const source of ['stale reply', 'failed read']) {
  test(`${source} keeps the last good age and marks it stale`, () => {
    const reply = { ...read(300), stale: source === 'stale reply' };
    const failure = source === 'failed read' ? 'offline' : null;
    assert.deepEqual(formatFreshness(reply, now, { ...keys, failure }), {
      text: 'Aktualisiert: vor 5 min · Die letzte Aktualisierung ist fehlgeschlagen; der letzte gültige Stand wird angezeigt',
      stale: true,
      parts: ['Aktualisiert: vor 5 min', 'Die letzte Aktualisierung ist fehlgeschlagen; der letzte gültige Stand wird angezeigt'],
    });
  });
}

test('Settings keeps a separator inside a translated stale note in one item', () => {
  const reply = { data: {}, stale: true, ...read(300) };
  const [status] = settingsNodes('models', reply, now, null, null, { ...keys, stale: 'design.staleBeads' });
  assert.equal(status.children.length, 3);
  assert.equal(textOf(status.children[1]), 'Veraltet · Beads');
});

test('Settings reports a relative age, not a bare duration', () => {
  const [status] = settingsNodes('models', { data: {}, ...read(300) }, now);
  assert.match(textOf(status), /^Aktualisiert: vor 5 min/);
});

test('Settings keeps the stale warning separate from the age and polling interval', () => {
  const [status] = settingsNodes('models', { data: {}, stale: true, ...read(300) }, now);
  assert.ok(hasClass(status, 'ds-status-row-stale'));
  assert.equal(status.children.length, 3);
  assert.equal(textOf(status.children[0]), 'Aktualisiert: vor 5 min');
  assert.match(textOf(status.children[1]), /^Die letzte Aktualisierung/);
});
