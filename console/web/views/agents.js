// The Agents page (TASK-CON-007 fills it): routing order per role, harness and backend
// defaults, model and effort per tier, read-only.
import { registerView } from '../router.js';
import { emptyState } from '../dom.js';

registerView('agents', {
  title: 'Agents',
  render(container) {
    container.appendChild(emptyState({
      title: 'Agent routing',
      text: 'The routing view arrives in a later release of the Console. Until then, see',
      hint: 'nogg route',
    }));
  },
});
