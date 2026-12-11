// The shell: header with the brand and navigation, the theme switch, and the view container.
// Views and live updates register themselves from their own files (index.html loads every
// script); this file only builds the frame and starts the router, so it is loaded last.
import { el, clear } from './dom.js';
import { NAV, isCurrentNav, startRouter, registerView } from './router.js';
import { applyTheme, nextTheme, setTheme, storedTheme } from './theme.js';

const THEME_LABELS = { system: 'Theme: system', light: 'Theme: light', dark: 'Theme: dark' };

registerView('not-found', {
  title: 'Not found',
  render(container, params) {
    container.appendChild(el('section', { class: 'empty-state' },
      el('h2', null, 'Nothing here'),
      el('p', null, 'The Console has no page at ', el('code', null, params.path || '/'), '.'),
      el('p', null, el('a', { href: '#/' }, 'Back to the overview'))));
  },
});

function boot() {
  applyTheme(storedTheme());
  const links = NAV.map((entry) => el('a', { href: entry.href, class: 'nav-link', 'data-view': entry.view }, entry.label));
  const themeButton = el('button', { type: 'button', class: 'theme-toggle' }, THEME_LABELS[storedTheme()]);
  themeButton.addEventListener('click', () => {
    const choice = setTheme(nextTheme(storedTheme()));
    themeButton.textContent = THEME_LABELS[choice];
  });
  const header = el('header', { class: 'app-header' },
    el('a', { href: '#/', class: 'brand' },
      el('img', { src: '/images/nogging-mark.svg', alt: '', width: 28, height: 28, class: 'brand-mark brand-light' }),
      el('img', { src: '/images/nogging-mark-dark.svg', alt: '', width: 28, height: 28, class: 'brand-mark brand-dark' }),
      el('span', { class: 'brand-name' }, 'Nogging Console')),
    el('nav', { class: 'app-nav', 'aria-label': 'Main' }, links),
    themeButton);
  const main = el('main', { id: 'view', class: 'app-main', tabindex: '-1' });
  const root = document.getElementById('app');
  clear(root);
  root.append(header, main);
  startRouter(main, (route) => {
    for (const link of links) {
      if (isCurrentNav({ view: link.getAttribute('data-view') }, route)) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  });
}

boot();
