// TASK-AKE-001: the chat addresses in one place. Each helper returns exactly the string its call
// site built before; the server still checks the grant, the role and the target. Imports nothing.

const encode = (value) => encodeURIComponent(String(value));

/** The transcript read of conversation `name`. */
export function chatReadPath(name) { return '/api/v1/chat/' + encode(name); }

/** The live events read of conversation `name` after `cursor`. */
export function chatEventsPath(name, cursor) { return chatReadPath(name) + '/events?cursor=' + encode(cursor); }

/** The older page of conversation `name` before `before`. */
export function chatHistoryPath(name, before) { return chatReadPath(name) + '/history?before=' + encode(before); }

/** The one message of conversation `name` ending at `cursor`, read whole (TASK-HS4-002). */
export function chatMessagePath(name, cursor) { return chatReadPath(name) + '/message?cursor=' + encode(cursor); }

/** The reply send path for `target`. */
export function chatSendPath(target) { return '/api/v1/planner/chat-send/' + encode(target); }

/** The Console page address of conversation `name`. */
export function chatPageHash(name) { return '#/chat/' + encode(name); }

/** TASK-SNC-006: the Console page address of this tab's pending start `key`. */
export function chatStartHash(key) { return '#/chat/start/' + encode(key); }
