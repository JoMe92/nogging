// TASK-CPY-003: the full-screen chat view on a phone follows the visual viewport, so the composer
// sits directly on the on-screen keyboard on iOS Safari (which ignores interactive-widget) as on
// Android Chrome. Without `visualViewport` nothing is set inline and the CSS (100dvh, then 100vh)
// holds the view.

/**
 * Size `node` to the visual viewport of `win` while it is shown; returns the function that stops it.
 * @param {{style: Record<string, string>}} node
 * @param {{visualViewport?: {height: number, offsetTop: number, addEventListener: Function, removeEventListener: Function}}} win
 */
export function followVisualViewport(node, win = globalThis.window) {
  const viewport = win?.visualViewport;
  if (!node?.style || !viewport?.addEventListener) return () => {};
  const apply = () => {
    node.style.height = Math.round(viewport.height) + 'px';
    node.style.top = Math.round(viewport.offsetTop || 0) + 'px';
  };
  viewport.addEventListener('resize', apply);
  viewport.addEventListener('scroll', apply);
  apply();
  return () => {
    viewport.removeEventListener('resize', apply);
    viewport.removeEventListener('scroll', apply);
    node.style.height = '';
    node.style.top = '';
  };
}
