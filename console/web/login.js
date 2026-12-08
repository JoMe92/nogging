// The login view (TASK-CON-010 fills it): read the one-time code from the fragment, post it
// once to /api/v1/login, and remove it from the address with history.replaceState.
import { registerView } from './router.js';
import { emptyState } from './dom.js';

registerView('login', {
  title: 'Log in',
  render(container) {
    container.appendChild(emptyState({
      title: 'Log in',
      text: 'The Console opens with a one-time link printed on the operator’s own terminal.',
      hint: 'nogg console login',
    }));
  },
});
