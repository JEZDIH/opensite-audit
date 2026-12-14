import { useEffect, useState } from 'react';

export type Route =
  | { name: 'home' }
  | { name: 'audit'; id: string }
  | { name: 'history' }
  | { name: 'rules' }
  | { name: 'not-found' };

export function parseRoute(pathname: string): Route {
  if (pathname === '/' || pathname === '') return { name: 'home' };
  if (pathname === '/history') return { name: 'history' };
  if (pathname === '/rules') return { name: 'rules' };
  const m = /^\/audits\/([0-9a-f-]{36})$/i.exec(pathname);
  if (m) return { name: 'audit', id: m[1]! };
  return { name: 'not-found' };
}

export function navigate(path: string): void {
  if (path === window.location.pathname + window.location.search) return;
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.pathname));
  useEffect(() => {
    const onPop = () => setRoute(parseRoute(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return route;
}

/** Click handler for in-app links: lets modified clicks open new tabs normally. */
export function linkHandler(path: string) {
  return (event: React.MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(path);
  };
}
