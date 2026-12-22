// GET /api/v1/loops: Agents: loop definitions.
import { snapshotRoute } from './snapshot-route.js';

export default snapshotRoute('loops',
  'the list of loops is not available',
  'nogg could not read the loops');
