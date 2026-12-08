// GET /api/v1/session/<name> and /api/v1/session/<name>/output: one session's detail and its
// recent output as text (TASK-CON-006).
import { notBuilt } from './not-built.js';

const PATTERN = /^\/api\/v1\/session\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})(\/output)?$/;

export default {
  name: 'session',
  auth: true,
  methods: ['GET', 'HEAD'],
  match(pathname) {
    const found = PATTERN.exec(pathname);
    return found ? { name: found[1], output: Boolean(found[2]) } : null;
  },
  handle: notBuilt,
};
