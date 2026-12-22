// GET /api/v1/capabilities: Default Lead permissions by agent.
import { snapshotRoute } from './snapshot-route.js';

export default snapshotRoute('capabilities',
  'the agent capabilities are not available',
  'nogg could not read the agent capabilities');
