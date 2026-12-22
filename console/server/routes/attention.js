// GET /api/v1/attention: Cockpit: Needs you.
import { snapshotRoute } from './snapshot-route.js';

export default snapshotRoute('attention',
  'the list of what needs you is not available',
  'nogg could not read what needs you');
