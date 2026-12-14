import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError, getToken, setToken } from './api';
import type { ServerConfig } from './api';
import { linkHandler, useRoute } from './router';
import { Github, Logo, Moon, Sun } from './components/Icons';
import { ErrorState, Loading } from './components/States';
import { AuditView } from './pages/AuditView';
import { History } from './pages/History';
import { NewAudit } from './pages/NewAudit';
import { Rules } from './pages/Rules';

type Theme = 'light' | 'dark';

function currentTheme(): Theme {
  const explicit = document.documentElement.dataset.theme;
  if (explicit === 'light' || explicit === 'dark') return explicit;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(currentTheme);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className="btn btn-ghost icon-btn"
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      onClick={() => {
        document.documentElement.dataset.theme = next;
        localStorage.setItem('osa-theme', next);
        setTheme(next);
      }}
    >
      {theme === 'dark' ? <Sun /> : <Moon />}
    </button>
  );
}

function TokenGate({ onDone, invalid }: { onDone: () => void; invalid: boolean }) {
  const [value, setValue] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setToken(value.trim() || null);
    onDone();
  };
  return (
    <form className="panel panel-pad stack" style={{ maxWidth: 460, margin: '48px auto' }} onSubmit={submit}>
      <h1>API token required</h1>
      <p className="muted">This server is protected with an API token (OSA_API_TOKEN). The token is kept in this browser tab only.</p>
      <label className="field">
        Token
        <input className="input" type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} required aria-invalid={invalid || undefined} />
      </label>
      {invalid && (
        <p role="alert" style={{ color: 'var(--poor)' }}>
          That token was rejected.
        </p>
      )}
      <button className="btn btn-primary" type="submit">
        Continue
      </button>
    </form>
  );
}

export function App() {
  const route = useRoute();
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [auth, setAuth] = useState<'unknown' | 'ok' | 'needed' | 'invalid'>('unknown');

  const checkAuth = async (cfg: ServerConfig) => {
    if (!cfg.authRequired) return setAuth('ok');
    if (!getToken()) return setAuth('needed');
    try {
      await api.list({ limit: 1 });
      setAuth('ok');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setToken(null);
        setAuth('invalid');
      } else setAuth('ok');
    }
  };

  useEffect(() => {
    api
      .config()
      .then((cfg) => {
        setConfig(cfg);
        return checkAuth(cfg);
      })
      .catch((e) => setConfigError(e instanceof ApiError ? e.message : 'Cannot reach the server.'));
  }, []);

  useEffect(() => {
    const titles: Record<string, string> = { home: 'New audit', history: 'History', rules: 'Rules', audit: 'Audit report', 'not-found': 'Not found' };
    document.title = `${titles[route.name]} · OpenSite Audit`;
  }, [route]);

  const navLink = (path: string, label: string, active: boolean) => (
    <a href={path} onClick={linkHandler(path)} aria-current={active ? 'page' : undefined}>
      {label}
    </a>
  );

  let content;
  if (configError) content = <ErrorState title="Server unavailable" message={configError} action={<button className="btn" type="button" onClick={() => window.location.reload()}>Retry</button>} />;
  else if (!config || auth === 'unknown') content = <Loading label="Connecting…" />;
  else if (auth === 'needed' || auth === 'invalid') content = <TokenGate invalid={auth === 'invalid'} onDone={() => void checkAuth(config)} />;
  else if (route.name === 'home') content = <NewAudit config={config} />;
  else if (route.name === 'audit') content = <AuditView key={route.id} id={route.id} config={config} />;
  else if (route.name === 'history') content = <History />;
  else if (route.name === 'rules') content = <Rules />;
  else content = <ErrorState title="Page not found" message="This page does not exist." action={<a className="btn" href="/" onClick={linkHandler('/')}>Go home</a>} />;

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="/" onClick={linkHandler('/')} aria-label="OpenSite Audit home">
            <Logo style={{ color: 'var(--text)' }} />
            <span>OpenSite Audit</span>
          </a>
          <nav className="nav" aria-label="Main">
            {navLink('/', 'Audit', route.name === 'home' || route.name === 'audit')}
            {navLink('/history', 'History', route.name === 'history')}
            {navLink('/rules', 'Rules', route.name === 'rules')}
          </nav>
          <div className="topbar-actions">
            <ThemeToggle />
            <a className="btn btn-ghost icon-btn" href="https://github.com/JEZDIH/opensite-audit" target="_blank" rel="noopener noreferrer" aria-label="Source code on GitHub" title="Source code on GitHub">
              <Github />
            </a>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        {content}
      </main>
      <footer className="site">
        <span>OpenSite Audit {config ? `v${config.version}` : ''} · MIT licensed</span>
        <span>Passive checks only. Audit sites you own or are authorised to test.</span>
      </footer>
    </>
  );
}
