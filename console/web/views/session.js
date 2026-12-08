// A session's detail view (TASK-CON-006 fills it): fields, lifecycle history, latest signal
// and recent output as plain text. It never offers input to the session.
import { registerView } from '../router.js';
import { el, emptyState } from '../dom.js';

registerView('session', {
  title: 'Session',
  render(container, params) {
    container.appendChild(el('h2', { class: 'view-title' }, params.name));
    container.appendChild(emptyState({
      title: 'Session detail',
      text: 'The detail view arrives in a later release of the Console. Until then, see',
      hint: `nogg session log ${params.name}`,
    }));
  },
});
