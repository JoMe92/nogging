// GET /api/v1/delivery: Cockpit: Delivery.
import { snapshotRoute } from './snapshot-route.js';

export default snapshotRoute('delivery',
  'the delivery page is not available',
  'nogg could not read the delivery state');
