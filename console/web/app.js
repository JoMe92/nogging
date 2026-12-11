// The shell: header with the brand and navigation, the theme switch, and the view container.
// Views and live updates register themselves from their own files (index.html loads every
// script); this file only builds the frame and starts the router, so it is loaded last.
import { el, clear } from './dom.js';
import { badge, button, emptyState, tab, tabs } from './components.js';
import { NAV, isCurrentNav, startRouter, registerView } from './router.js';
import { applyTheme, nextTheme, setTheme, storedTheme } from './theme.js';
import { attentionFeed } from './attention-feed.js';
import { actCount, countLabel, countText } from './cockpit-model.js';

const THEME_LABELS = { system: 'Theme: system', light: 'Theme: light', dark: 'Theme: dark' };

registerView('not-found', {
  title: 'Not found',
  render(container, params) {
    const state = emptyState({ title: 'Nothing here', text: `The Console has no page at ${params.path || '/'}.` });
    state.appendChild(el('p', null, el('a', { href: '#/' }, 'Back to the Cockpit')));
    container.appendChild(state);
  },
});

/** Show the number of act-now items on the Cockpit entry, and nothing at zero. */
function showCount(link, count) {
  for (const old of link.querySelectorAll('.ds-badge')) link.removeChild(old);
  if (count > 0) {
    link.appendChild(badge(countText(count)));
    link.setAttribute('aria-label', `Cockpit, ${countLabel(count)}`);
  } else {
    link.removeAttribute('aria-label');
  }
}

function boot() {
  applyTheme(storedTheme());
  const links = NAV.map((entry) => tab({ label: entry.label, href: entry.href, 'data-view': entry.view }));
  const themeButton = button({ label: THEME_LABELS[storedTheme()] });
  themeButton.addEventListener('click', () => {
    const choice = setTheme(nextTheme(storedTheme()));
    themeButton.textContent = THEME_LABELS[choice];
  });
  const header = el('header', { class: 'app-header' },
    el('a', { href: '#/', class: 'brand' },
      el('img', { src: '/images/nogging-mark.svg', alt: '', width: 28, height: 28, class: 'brand-mark brand-light' }),
      el('img', { src: '/images/nogging-mark-dark.svg', alt: '', width: 28, height: 28, class: 'brand-mark brand-dark' }),
      el('span', { class: 'brand-name' }, 'Nogging Console')),
    tabs('Main', links, { bar: true }),
    themeButton);
  const main = el('main', { id: 'view', class: 'app-main', tabindex: '-1' });
  const root = document.getElementById('app');
  clear(root);
  root.append(header, main);
  const cockpitLink = links.find((link) => link.getAttribute('data-view') === 'cockpit');
  attentionFeed.subscribe((state) => showCount(cockpitLink, actCount(state.reply)));
  startRouter(main, (route) => {
    // The count is read by the shared feed once per 30 s; the login page has nothing to read yet.
    if (route.view !== 'login') attentionFeed.start();
    for (const link of links) {
      if (isCurrentNav({ view: link.getAttribute('data-view') }, route)) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  });
}

boot();
