import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const documentSource = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const welcomeLoading = documentSource.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)[1];
const workspaceLoading = documentSource.match(/<template id="workspace-loading">([\s\S]*?)<\/template>/)[1];

async function openApp(t, url, responses = {}, preference = 'en') {
  let finish;
  const rendered = new Promise(resolve => { finish = resolve; });
  const element = { addEventListener() {}, focus() {} };
  let loadingPage;
  const loading = [];
  const main = {
    innerHTML: welcomeLoading,
    setAttribute(name, value) {
      if (name === 'data-loading-page') loadingPage = value;
      if (name === 'aria-busy' && value === 'false') finish();
    },
    querySelector() { return null; },
    focus() {},
  };
  const classes = new Set();
  const exitDemo = { hidden: true };
  const documentElement = {};
  const clicks = [];
  const location = new URL(url, 'http://127.0.0.1:8000');
  const requests = [];
  const globals = {
    document: {
      documentElement,
      body: { classList: { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value) } },
      querySelector: selector => ({ '#main': main, '#exit-demo': exitDemo, '#workspace-loading': { innerHTML: workspaceLoading } })[selector] ?? element,
      querySelectorAll: () => [],
      addEventListener(name, listener) { if (name === 'click') clicks.push(listener); },
    },
    localStorage: { getItem: () => preference, setItem(_key, value) { preference = value; } },
    location,
    history: { replaceState(_state, _title, hash) { location.hash = hash; } },
    window: { addEventListener() {}, scrollTo() {} },
    async fetch(path) {
      requests.push(path);
      loading.push({ page: loadingPage, html: main.innerHTML });
      const [status, body] = responses[path] ?? [500, { detail: 'Unexpected request' }];
      return Response.json(body, { status });
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  await import(`../app.js?${encodeURIComponent(t.name)}`);
  await rendered;
  return {
    get html() { return main.innerHTML; }, location, classes, exitDemo, requests, documentElement, loading,
    get preference() { return preference; },
    async changeLanguage(value) {
      await clicks[0]({ target: { closest: () => ({ dataset: { language: value } }) } });
    },
  };
}

test('signed-out users see the bilingual introduction before choosing how to start', async t => {
  const page = await openApp(t, '/app/', {
    '/auth/me': [401, { detail: 'Sign in required' }],
  });
  assert.ok(page.classes.has('welcome-page'));
  assert.equal(page.loading[0].page, 'welcome');
  assert.match(page.loading[0].html, /welcome-skeleton-intro/);
  assert.doesNotMatch(page.loading[0].html, /skeleton-metrics/);
  assert.match(page.html, /Find security issues and decide what to fix first/);
  assert.match(page.html, /Python/);
  assert.match(page.html, /JavaScript &amp; TypeScript/);
  assert.match(page.html, /href="#start">Continue/);
  await page.changeLanguage('pt-BR');
  assert.equal(page.documentElement.lang, 'pt-BR');
  assert.equal(page.preference, 'pt-BR');
  assert.match(page.html, /Encontre riscos de segurança/);
  assert.match(page.html, /href="#start">Continuar/);
  await page.changeLanguage('en');
  assert.equal(page.documentElement.lang, 'en');
  assert.match(page.html, /href="#start">Continue/);
});

test('the second screen offers an example repository and GitHub in Portuguese', async t => {
  const page = await openApp(t, '/app/#start', {
    '/auth/me': [401, { detail: 'Sign in required' }],
    '/api/auth/status': [200, { github_enabled: true }],
  }, 'pt-BR');
  assert.ok(page.classes.has('welcome-page'));
  assert.equal(page.loading[0].page, 'start');
  assert.match(page.loading[0].html, /welcome-skeleton-start/);
  assert.match(page.html, /href="\/app\/\?demo=1#repositories">Escolher repositório de exemplo/);
  assert.match(page.html, /href="\/auth\/github\/start">Conectar GitHub/);
});

test('a signed-in user arriving from GitHub lands in the repository picker', async t => {
  const page = await openApp(t, '/app/', {
    '/auth/me': [200, { mode: 'github', user: { id: 1, login: 'alice' } }],
    '/api/github/installations?page=1': [200, { installations: [], total_count: 0 }],
  });
  assert.equal(page.location.hash, '#repositories');
  assert.equal(page.loading[1].page, 'repositories');
  assert.match(page.loading[1].html, /skeleton-metrics/);
  assert.match(page.html, /<h1>Repositories<\/h1>/);
  assert.match(page.html, /Manage GitHub access/);
  assert.ok(!page.classes.has('welcome-page'));
  assert.ok(!page.classes.has('demo-mode'));
});

test('demo opens the repository picker without accessing the API', async t => {
  const page = await openApp(t, '/app/?demo=1#repositories');
  assert.match(page.html, /<h1>Repositories<\/h1>/);
  assert.match(page.html, /These example repositories are fictional/);
  assert.ok(page.classes.has('demo-mode'));
  assert.deepEqual(page.exitDemo, { hidden: false, href: '/app/' });
  assert.deepEqual(page.requests, []);
});

test('the example repository picker respects the saved language', async t => {
  const page = await openApp(t, '/app/?demo=1#repositories', {}, 'pt-BR');
  assert.match(page.html, /<h1>Repositórios<\/h1>/);
  assert.match(page.html, /Iniciar análise/);
  assert.match(page.html, /Uma aplicação Python de exemplo/);
  assert.deepEqual(page.requests, []);
});

test('a Node.js TLS finding shows the observed setting and its deployment context', async t => {
  const analysis = {
    id: 'node-report', kind: 'repository', repository: 'team/example', commit_sha: 'a'.repeat(40), status: 'completed',
    created_at: '2026-11-28T12:00:00Z',
    findings: [{
      tool: 'semgrep', rule_id: 'node-tls-env-verification-disabled', category: 'insecure_configuration',
      title: 'Node.js TLS certificate verification disabled for the process', path: 'app.ts', line: 6,
      priority: 'medium', confidence: 'medium', priority_reason: 'Review production settings.',
      recommendation: 'Keep certificate verification enabled.',
      evidence: { runtime: 'Node.js', setting: 'NODE_TLS_REJECT_UNAUTHORIZED', observed: '0' },
    }],
  };
  const page = await openApp(t, '/app/#finding/node-report/0', {
    '/auth/me': [200, { mode: 'github', user: { id: 1, login: 'alice' } }],
    '/api/analyses/node-report': [200, { analysis }],
  });
  assert.match(page.html, /NODE_TLS_REJECT_UNAUTHORIZED = &quot;0&quot;/);
  assert.match(page.html, /the Node\.js process can accept untrusted server certificates/);
  assert.match(page.html, /app\.ts:6/);
  assert.ok(page.html.includes(`href="https://github.com/team/example/blob/${analysis.commit_sha}/app.ts#L6"`));
});

test('an Express finding shows a disabled cookie flag as evidence', async t => {
  const analysis = {
    id: 'express-report', kind: 'repository', repository: 'team/example', commit_sha: 'a'.repeat(40), status: 'completed',
    created_at: '2026-11-28T12:00:00Z',
    findings: [{
      tool: 'semgrep', rule_id: 'express-session-cookie-secure-disabled', category: 'insecure_configuration',
      title: 'Express session cookie can be sent over HTTP', path: 'session.ts', line: 6,
      priority: 'medium', confidence: 'medium', recommendation: 'Enable cookie.secure in production over HTTPS.',
      evidence: { framework: 'Express', setting: 'cookie.secure', observed: false },
    }],
  };
  const page = await openApp(t, '/app/#finding/express-report/0', {
    '/auth/me': [200, { mode: 'github', user: { id: 1, login: 'alice' } }],
    '/api/analyses/express-report': [200, { analysis }],
  });
  assert.match(page.html, /cookie\.secure = false/);
  assert.match(page.html, /send the Express session cookie over an unencrypted connection/);
  assert.match(page.html, /session\.ts:6/);
});

test('an Express CORS finding shows the two settings and explains the affected routes', async t => {
  const analysis = {
    id: 'cors-report', kind: 'repository', repository: 'team/example', commit_sha: 'a'.repeat(40), status: 'completed',
    created_at: '2026-11-28T12:00:00Z',
    findings: [{
      tool: 'semgrep', rule_id: 'express-cors-credentials-any-origin', category: 'insecure_configuration',
      title: 'Express CORS allows credentials from any origin', path: 'src/é app#config.js', line: 7,
      priority: 'medium', confidence: 'medium', recommendation: 'Allow only trusted browser origins.',
      evidence: { framework: 'Express', setting: 'CORS', observed: 'origin: true, credentials: true' },
    }],
  };
  const page = await openApp(t, '/app/#finding/cors-report/0', {
    '/auth/me': [200, { mode: 'github', user: { id: 1, login: 'alice' } }],
    '/api/analyses/cors-report': [200, { analysis }],
  });
  assert.match(page.html, /origin: true, credentials: true/);
  assert.match(page.html, /a route that uses browser credentials/);
  assert.match(page.html, /config\.js:7/);
  assert.ok(page.html.includes(`href="https://github.com/team/example/blob/${analysis.commit_sha}/src/%C3%A9%20app%23config.js#L7"`));
});

test('simulated findings do not link to fictional GitHub repositories', async t => {
  const page = await openApp(t, '/app/?demo=1#finding/demo-completed/0');
  assert.match(page.html, /Back to analysis report/);
  assert.doesNotMatch(page.html, /View on GitHub/);
});

const dependencyReport = {
  id: 'dependency-report', kind: 'repository', repository: 'team/example', commit_sha: 'a'.repeat(40),
  status: 'completed', created_at: '2026-11-28T12:00:00Z', checks: [],
  findings: [{
    tool: 'osv-scanner', rule_id: 'GHSA-example', category: 'vulnerable_dependency',
    path: 'requirements.txt', line: null, title: 'Affected dependency: example-package',
    priority: 'high', confidence: 'version_match', recommendation: 'Review updates.',
    evidence: {
      package: 'example-package', version: '1.0', ecosystem: 'PyPI', fixed_versions: ['1.1'],
      advisory: 'GHSA-example', advisory_ids: ['GHSA-example', 'PYSEC-example'],
    },
  }, {
    tool: 'betterleaks', rule_id: 'generic-api-key', category: 'exposed_secret',
    path: 'credentials.env', line: 2, title: 'Potentially exposed credential',
    priority: 'review', confidence: 'unknown', evidence: { secret: '[REDACTED]' },
  }],
};

test('Portuguese reports show the affected version, grouped advisory IDs and credential guidance', async t => {
  const page = await openApp(t, '/app/#report/dependency-report', {
    '/auth/me': [200, { mode: 'github', user: { id: 1, login: 'alice' } }],
    '/api/analyses/dependency-report': [200, { analysis: dependencyReport }],
  }, 'pt-BR');
  assert.match(page.html, />example-package 1\.0<\/a>/);
  assert.match(page.html, /requirements\.txt<\/span> · GHSA-example, PYSEC-example/);
  assert.match(page.html, /Versões corrigidas: 1\.1/);
  assert.match(page.html, /Verifique possíveis credenciais expostas/);
});

test('dependency details link both advisory records and place the suggested correction before the impact', async t => {
  const page = await openApp(t, '/app/#finding/dependency-report/0', {
    '/auth/me': [200, { mode: 'github', user: { id: 1, login: 'alice' } }],
    '/api/analyses/dependency-report': [200, { analysis: dependencyReport }],
  });
  assert.match(page.html, /href="https:\/\/osv\.dev\/vulnerability\/GHSA-example"/);
  assert.match(page.html, /href="https:\/\/osv\.dev\/vulnerability\/PYSEC-example"/);
  assert.match(page.html, /<h2>Evidence<\/h2>[\s\S]*<h2>Suggested correction<\/h2>[\s\S]*<h2>Potential impact<\/h2>/);
});

test('an example finding keeps its content when the language changes', async t => {
  const page = await openApp(t, '/app/?demo=1#finding/demo-completed/0', {}, 'pt-BR');
  assert.match(page.html, /<h1>Possível injeção de SQL<\/h1>/);
  assert.match(page.html, /Correção sugerida/);
  await page.changeLanguage('en');
  assert.equal(page.location.hash, '#finding/demo-completed/0');
  assert.match(page.html, /<h1>Potential SQL injection<\/h1>/);
  assert.match(page.html, /Suggested correction/);
});

test('report coverage excludes inapplicable checks from the total and explains skipped checks', async t => {
  const analysis = {
    id: 'node-coverage', kind: 'repository', repository: 'team/example', commit_sha: 'a'.repeat(40), status: 'partial',
    created_at: '2026-11-28T12:00:00Z', findings: [],
    checks: [
      { tool: 'bandit', status: 'not_applicable', note: 'This repository contains no Python source files.' },
      { tool: 'osv-scanner', status: 'completed' },
      { tool: 'betterleaks', status: 'completed' },
      { tool: 'semgrep', status: 'skipped', error: 'Configure Semgrep to check the code.' },
    ],
  };
  const page = await openApp(t, '/app/#report/node-coverage', {
    '/auth/me': [200, { mode: 'github', user: { id: 1, login: 'alice' } }],
    '/api/analyses/node-coverage': [200, { analysis }],
  });
  assert.match(page.html, /2 of 3 applicable checks completed/);
  assert.match(page.html, /Not applicable/);
  assert.match(page.html, /This repository contains no Python source files/);
  assert.match(page.html, /Configure Semgrep to check the code/);
});
