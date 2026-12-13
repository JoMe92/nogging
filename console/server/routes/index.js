// Every route, in matching order. A route file is the one place a later task fills in.
import login from './login.js';
import sessions from './sessions.js';
import events from './events.js';
import session from './session.js';
import routing from './routing.js';
import loops from './loops.js';
import capabilities from './capabilities.js';
import csrf from './csrf.js';
import actions from './actions.js';
import tickets from './tickets.js';
import roadmap from './roadmap.js';
import attention from './attention.js';
import usage from './usage.js';
import graph from './graph.js';
import delivery from './delivery.js';
import discoveries from './discoveries.js';
import health from './health.js';
import release from './release.js';
import ticket from './ticket.js';
import evidence from './evidence.js';
import build from './build.js';
import planner from './planner.js';
import plannerInterview from './planner-interview.js';
import plannerArtifacts from './planner-artifacts.js';
import plannerTransfer from './planner-transfer.js';
import staticFiles from './static.js';

export const ROUTES = Object.freeze([login, sessions, events, session, routing, loops, capabilities, csrf, actions, tickets, roadmap, attention, delivery, discoveries, usage, graph, release, health, ticket, evidence, build, planner, plannerInterview, plannerArtifacts, plannerTransfer, staticFiles]);
