// TASK-AJX-001: the conversation-choice rules of the chat hub (which sessions offer a conversation, the
// selector order, the chat route and who may reply). Pure: imports only chat-routes.js and touches no DOM.

import { chatPageHash } from './chat-routes.js';

const CHAT_HARNESSES = new Set(['claude', 'codex', 'pi']);
const CHAT_ROLES = new Set(['orchestrator', 'planning', 'lead']);

/** Whether a recorded session may offer a conversation link: a supervised Orchestrator, Planning,
 * Lead or specialist session of a supported runtime. The server still decides (a Pi transcript is
 * read only when its identity matches exactly); this only avoids links that cannot work. */
export function chatEligible(session) {
  const role = typeof session?.role === 'string' ? session.role : 'lead';
  return typeof session?.name === 'string' && CHAT_HARNESSES.has(session?.harness ?? 'claude')
    && (CHAT_ROLES.has(role) || role.startsWith('specialist'));
}

const SWITCH_ORDER = ['orchestrator', 'planning', 'lead'];

/** The conversations the Chat selector offers (TASK-CCU-003): recorded Orchestrator, Planning and
 * Lead sessions of a supported runtime, read from the session list's `groups`. Specialists and any
 * other role are left out. Conversations that have not ended come first, ended ones after them
 * (TASK-CX4-003); within each part Orchestrators, then Planners, then Leads, newest first within a role. Each entry is `{name, role, agent, ended}`. Building the list reads nothing else. */
export function chatChoices(groups) {
  const seen = new Set();
  const choices = [];
  for (const key of ['orchestrator', 'planning', 'execution']) {
    const list = Array.isArray(groups?.[key]) ? groups[key] : [];
    for (const session of list) {
      const role = typeof session?.role === 'string' ? session.role : '';
      if (!SWITCH_ORDER.includes(role) || !chatEligible(session) || seen.has(session.name)) continue;
      seen.add(session.name);
      choices.push({ name: session.name, role, agent: session.harness ?? 'claude', ended: session.state === 'ended',
        started: Date.parse(session.started_at ?? '') || 0 });
    }
  }
  return choices.sort((a, b) => Number(a.ended) - Number(b.ended) || SWITCH_ORDER.indexOf(a.role) - SWITCH_ORDER.indexOf(b.role) || b.started - a.started)
    .map(({ started, ...choice }) => choice);
}

export function chatHref(name) {
  return chatPageHash(name);
}

/** The confirmed reply flow reaches a Claude or Codex Orchestrator and (TASK-CAG-002) a recorded Claude,
 * Codex or Pi Planner or Lead. Specialists, Researcher and any other role only read. The server and
 * `nogg ticket chat-send` check the recorded role and readiness again before delivery. */
export function replyAllowed(identity) {
  const role = identity?.role ?? 'orchestrator';
  const agent = identity?.agent;
  const runtime = role === 'orchestrator' ? agent === 'claude' || agent === 'codex'
    : (role === 'planning' || role === 'lead') && (agent === 'claude' || agent === 'codex' || agent === 'pi');
  return runtime && typeof identity?.conversation === 'string' && identity.conversation !== '';
}
