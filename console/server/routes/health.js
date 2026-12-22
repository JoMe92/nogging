// GET /api/v1/health: Today: health panel.
import { snapshotRoute } from './snapshot-route.js';

export default snapshotRoute('health',
  'the health panel is not available',
  'nogg could not read the health');
