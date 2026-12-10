// Every route, in matching order. A route file is the one place a later task fills in.
import login from './login.js';
import sessions from './sessions.js';
import events from './events.js';
import session from './session.js';
import routing from './routing.js';
import tickets from './tickets.js';
import roadmap from './roadmap.js';
import ticket from './ticket.js';
import staticFiles from './static.js';

export const ROUTES = Object.freeze([login, sessions, events, session, routing, tickets, roadmap, ticket, staticFiles]);
