// Chat, Plan and Sources stay mounted while the owner switches panes, on desktop or phone.
import { el } from '../dom.js';
import { message } from '../messages.js';
import { button } from '../components.js';

export function plannerPanes(initial = 'chat', onChange = () => {}) {
  const root = el('div', { class: 'planner-workspace' });
  const tabs = el('div', { class: 'planner-tabs', role: 'tablist', 'aria-label': message('plannerPanes.label') });
  const labels = { chat: message('nav.chat'), plan: message('plannerArtifacts.plan'), sources: message('plannerSources.panel') };
  const panes = Object.fromEntries(['chat', 'plan', 'sources'].map((name) => [name,
    el('section', { class: `planner-pane${name === 'chat' ? ' planner-chat' : ''}`, id: `planner-pane-${name}`,
      role: 'tabpanel', 'aria-labelledby': `planner-tab-${name}`, 'aria-label': labels[name] })]));
  const tabButtons = {};
  const activate = (name) => {
    if (!Object.hasOwn(panes, name)) return;
    for (const [paneName, pane] of Object.entries(panes)) {
      if (paneName === name) pane.removeAttribute('hidden');
      else pane.setAttribute('hidden', '');
      tabButtons[paneName].setAttribute('aria-selected', String(paneName === name));
      tabButtons[paneName].setAttribute('tabindex', paneName === name ? '0' : '-1');
    }
    onChange(name);
  };
  for (const name of Object.keys(panes)) {
    const tab = button({ label: labels[name], role: 'tab', id: `planner-tab-${name}`,
      'aria-controls': `planner-pane-${name}`, 'aria-selected': 'false', tabindex: '-1', on: { click: () => activate(name) } });
    tabButtons[name] = tab;
    tabs.append(tab);
  }
  root.append(tabs, ...Object.values(panes));
  activate(initial);
  return { root, panes, tabs, activate };
}
