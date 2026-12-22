// GET /api/v1/graph: Beads graph and layout.
import { snapshotRoute } from './snapshot-route.js';

export default snapshotRoute('graph',
  'the graph is not available',
  'nogg could not read the graph');
