// GET /api/v1/usage: Cockpit: Usage.
import { snapshotRoute } from './snapshot-route.js';

export default snapshotRoute('usage',
  'the usage page is not available',
  'nogg could not read the usage');
