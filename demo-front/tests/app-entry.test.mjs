import assert from 'node:assert/strict';
import test from 'node:test';

async function openApp(t, url, responses = {}) {
  let finish;
  const rendered = new Promise(resolve => { finish = resolve; });
  const element = { addEventListener() {} };
  const main = {
    innerHTML: '',
    setAttribute(name, value) { if (name === 'aria-busy' && value === 'false') finish(); },
    querySelector() { return null; },
    focus() {},
  };
  const classes = new Set();
  const exitDemo = { hidden: true };
  const location = new URL(url, 'http://127.0.0.1:8000');
  const requests = [];
  const globals = {
    document: {
      body: { classList: { add: value => classes.add(value), remove: value => classes.delete(value) } },
      querySelector: selector => ({ '#main': main, '#exit-demo': exitDemo })[selector] ?? element,
      addEventListener() {},
    },
    location,
    history: { replaceState(_state, _title, hash) { location.hash = hash; } },
    window: { addEventListener() {}, scrollTo() {} },
    async fetch(path) {
      requests.push(path);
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
  return { html: main.innerHTML, location, classes, exitDemo, requests };
}

test('signed-out users get distinct demo and GitHub actions', async t => {
  const page = await openApp(t, '/app/', {
    '/auth/me': [401, { detail: 'Sign in required' }],
    '/api/auth/status': [200, { github_enabled: true }],
  });
  assert.ok(page.classes.has('welcome-page'));
  assert.match(page.html, /href="\/app\/\?demo=1#repositories">Open demo/);
  assert.match(page.html, /href="\/auth\/github\/start">Connect GitHub/);
});

test('a signed-in user arriving from GitHub lands in the repository picker', async t => {
  const page = await openApp(t, '/app/', {
    '/auth/me': [200, { mode: 'github', user: { id: 1, login: 'alice' } }],
    '/api/github/installations?page=1': [200, { installations: [], total_count: 0 }],
  });
  assert.equal(page.location.hash, '#repositories');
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
