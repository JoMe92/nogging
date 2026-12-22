// GET /api/v1/release: Cockpit: Release checklist.
import { snapshotRoute } from './snapshot-route.js';

export default snapshotRoute('release',
  'the release checklist is not available',
  'nogg could not read the release checklist');
