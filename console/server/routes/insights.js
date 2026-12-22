// GET /api/v1/insights: Dashboard: Work history.
import { snapshotRoute } from './snapshot-route.js';

export default snapshotRoute('insights',
  'the Dashboard is not available',
  'nogg could not read the Dashboard');
