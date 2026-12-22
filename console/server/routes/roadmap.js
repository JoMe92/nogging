// GET /api/v1/roadmap: Roadmap.
import { snapshotRoute } from './snapshot-route.js';

export default snapshotRoute('roadmap',
  'the roadmap is not available',
  'nogg could not read the roadmap');
