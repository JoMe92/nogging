// The Overview (TASK-CON-003 fills it): every agent grouped by Orchestrator, Planning,
// Execution and Loops, plus agents not managed by Nogging.
import { registerView } from '../router.js';
import { emptyState } from '../dom.js';

registerView('overview', {
  title: 'Overview',
  render(container) {
    container.appendChild(emptyState({
      title: 'No agents to show yet',
      text: 'The session overview arrives in a later release of the Console. Start an agent with',
      hint: 'nogg session launch',
    }));
  },
});
