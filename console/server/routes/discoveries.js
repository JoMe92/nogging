// GET /api/v1/discoveries: Cockpit: Discoveries.
import { snapshotRoute } from './snapshot-route.js';

export default snapshotRoute('discoveries',
  'the list of discoveries is not available',
  'nogg could not read the discoveries');
