// GET /api/v1/tickets: Ticket board.
import { snapshotRoute } from './snapshot-route.js';

export default snapshotRoute('tickets',
  'the board is not available',
  'nogg could not read the board');
