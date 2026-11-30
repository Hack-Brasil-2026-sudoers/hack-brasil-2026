import { createDemoService, PRIORITIES, CATEGORY_LABELS, categoryGroup, toolLabel } from './demo-service.js';
import { createApiService } from './api-service.js';
import { initializeLanguage, language, setLanguage, t } from './i18n.js';

initializeLanguage();

const servedByApi = location.pathname.startsWith('/app/');
const live = servedByApi && new URLSearchParams(location.search).get('demo') !== '1';
const appHome = servedByApi ? '/app/' : ['localhost', '127.0.0.1'].includes(location.hostname)
  ? `${location.protocol}//${location.hostname}:8000/app/` : '';
const demoUrl = '/app/?demo=1#repositories';
const service = live ? createApiService() : createDemoService();
const copy = (real, demo) => live ? real : demo;
const main = document.querySelector('#main');
const welcomeLoadingMarkup = main.innerHTML;
const workspaceLoadingMarkup = document.querySelector('#workspace-loading').innerHTML;
const state = { repositories: [], selectedRepository: live ? null : 101, installations: [], installation: null,
  user: null, analyses: [], category: 'all', priority: 'all', search: '', historyStatus: 'all' };
let routeEpoch = 0;
let pollTimer;
let toastTimer;
let dialogAction;
let focusedBeforeDialog;

const e = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const titleCase = value => t(({ review: t('To review'), version_match: t('Version match'), unknown: t('Not assessed'), not_applicable: t('Not applicable'), potential: t('Potential issue') })[value] ?? (value ? value[0].toUpperCase() + value.slice(1) : t('Unknown')));
const paths = {
  shield: '<path d="m12 3 8 3v6c0 5-5 8-8 10-3-2-8-5-8-10V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
  overview: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  repository: '<path d="M4 6a3 3 0 0 1 3-3h13v18H7a3 3 0 0 1-3-3Zm0 0v12a3 3 0 0 1 3-3h13"/><path d="M8 7h8M8 10h5"/>',
  analysis: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  history: '<path d="M3 11a9 9 0 1 1 2.6 7.4M3 4v7h7M12 7v5l3 2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="6" r="2"/><path d="M6 7v10M18 8a6 6 0 0 1-6 6H6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  back: '<path d="m15 5-7 7 7 7"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18"/>',
  package: '<path d="m12 3 9 5v8l-9 5-9-5V8l9-5Zm0 10v8M3 8l9 5 9-5M7.5 5.5l9 5"/>',
  key: '<circle cx="8" cy="9" r="5"/><path d="m12 13 8 8 2-2-2-2 1-1-3-3-1 1-2-2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>',
  warning: '<path d="m10.3 4-8 14a2 2 0 0 0 1.7 3h16a2 2 0 0 0 1.7-3l-8-14a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4M12 14v3"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
};
const icon = name => `<svg class="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? paths.info}</svg>`;
const status = value => `<span class="status ${e(value)}"><span class="status-dot"></span>${e(titleCase(value))}</span>`;
const priority = value => `<span class="priority-badge ${e(value)}"><span class="priority-mark" aria-hidden="true"><i></i><i></i><i></i></span>${e(titleCase(value))}</span>`;
const route = () => (location.hash.slice(1) || (live ? 'welcome' : 'overview')).split('/').map(part => { try { return decodeURIComponent(part); } catch { return ''; } });
const reportLink = id => `#report/${encodeURIComponent(id)}`;
const activeLink = analysis => ['queued', 'running'].includes(analysis.status) ? `#analyses/${encodeURIComponent(analysis.id)}` : reportLink(analysis.id);
const date = iso => new Intl.DateTimeFormat(language() === 'en' ? 'en-US' : 'pt-BR', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso));
const timestamp = iso => `${date(iso)} · ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(new Date(iso))} UTC`;
const targetName = a => a.repository || a.target_url || t('Unknown target');
function findingTitle({ title, evidence }) {
  if (evidence.package && evidence.version) return `${evidence.package} ${evidence.version}`;
  const dependencyPrefix = 'Affected dependency: ';
  return title.startsWith(dependencyPrefix)
    ? t('Affected dependency: {package}', { package: title.slice(dependencyPrefix.length) })
    : t(title);
}
const advisoryIds = f => f.evidence.advisory_ids ?? [f.evidence.advisory || f.rule_id];
const shortSha = a => a.commit_sha?.slice(0, 7) || '—';
const checkCount = a => a.checks.length || a.kind === 'web'
  ? a.checks.filter(c => c.status !== 'not_applicable').length : 3;
const repositoryName = name => { const [owner, ...parts] = String(name ?? '').split('/'); return `<span class="owner">${e(owner)} / </span>${e(parts.join('/'))}`; };
const button = (label, href, type = '', symbol = '') => `<a class="button ${type}" href="${e(href)}">${symbol ? icon(symbol) : ''}${e(label)}</a>`;
const heading = (title, subtitle, actions = '') => `<div class="page-heading"><div><h1>${e(title)}</h1><p>${e(subtitle)}</p></div>${actions ? `<div class="heading-actions">${actions}</div>` : ''}</div>`;
const notice = (title, content, variant = '') => `<div class="notice ${variant}">${icon(variant === 'warning' || variant === 'error' ? 'warning' : 'info')}<div>${title ? `<strong>${e(title)}</strong>` : ''}${e(t(content))}</div></div>`;
const empty = (title, description, action = '', symbol = 'search') => `<div class="empty-state"><div class="empty-icon">${symbol === 'shield' ? '<img class="brand-icon" src="./assets/brand/logo-icon.svg" width="242" height="298" alt="">' : icon(symbol)}</div><h2>${e(title)}</h2><p>${e(description)}</p>${action}</div>`;

function githubFileUrl(analysis, finding) {
  const revision = analysis.commit_sha;
  if (!live || analysis.kind !== 'repository' || revision?.length !== 40 || !/^[a-f0-9]+$/i.test(revision)) return '';
  const repository = /^[a-z0-9][a-z0-9-]{0,38}\/([a-z0-9_.-]{1,100})$/i.exec(analysis.repository ?? '');
  if (!repository || ['.', '..'].includes(repository[1]) || typeof finding.path !== 'string') return '';
  const path = finding.path.split('/');
  if (path.some(part => !part || part === '.' || part === '..' || /[\x00-\x1f\x7f\\]/.test(part))) return '';
  const line = Number.isSafeInteger(finding.line) && finding.line > 0 ? `#L${finding.line}` : '';
  try {
    return `https://github.com/${repository[0]}/blob/${revision}/${path.map(encodeURIComponent).join('/')}${line}`;
  } catch (error) {
    if (error instanceof URIError) return '';
    throw error;
  }
}

function languagePicker() {
  return `<div class="language-picker" role="group" aria-label="${e(t('Language'))}"><button type="button" data-language="en" lang="en" aria-pressed="${language() === 'en'}">English</button><button type="button" data-language="pt-BR" lang="pt-BR" aria-pressed="${language() === 'pt-BR'}">Português</button></div>`;
}

function updateChrome() {
  document.documentElement.lang = language();
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.dataset.i18n ||= node.textContent.trim();
    node.textContent = t(node.dataset.i18n);
  }
  for (const node of document.querySelectorAll('[data-i18n-label]')) {
    node.setAttribute('aria-label', t(node.dataset.i18nLabel));
  }
  document.querySelector('#workspace-languages').innerHTML = languagePicker();
  document.querySelector('.demo-label').textContent = t(live ? 'Your repository analyses' : 'Example workspace');
  document.querySelector('.sidebar-footer p').textContent = t(live ? 'Real reports from authorized repositories.' : 'Explore a report with simulated data.');
  document.querySelector('#reset-demo').textContent = t(live ? 'Sign out' : 'Reset example data');
  if (!live) document.querySelector('.workspace-label').textContent = t('Example workspace');
}

function welcome(page = 'welcome', githubEnabled = false) {
  state.user = null; state.repositories = []; state.analyses = []; state.installations = [];
  state.installation = null; state.selectedRepository = null;
  document.querySelector('.workspace-label').textContent = t('Your workspace');
  document.querySelector('#reset-demo').hidden = true;
  document.body.classList.add('welcome-page');
  const choosing = page === 'start';
  const title = t(choosing ? 'Choose how to start' : 'Find security issues and decide what to fix first');
  document.title = `${title} · CyberCheck`;
  const content = choosing ? `<p>${e(t("Explore a report with simulated data or connect GitHub to analyze an authorized repository."))}</p>
    <div class="welcome-options">
      <section class="panel welcome-option">
        <span class="repo-mark">${icon('analysis')}</span>
        <h2>${e(t("Example repository"))}</h2>
        <p>${e(t("Run a simulated analysis and explore the report. No account needed."))}</p>
        ${button(t('Choose an example repository'), demoUrl, 'secondary')}
      </section>
      <section class="panel welcome-option welcome-option-primary">
        <span class="repo-mark">${icon('repository')}</span>
        <h2>${e(t("Use your own repositories"))}</h2>
        <p>${e(t("Sign in with GitHub and choose which repositories CyberCheck can read."))}</p>
        ${button(t('Connect GitHub'), githubEnabled ? service.loginUrl : '#integrations')}
      </section>
    </div><div class="welcome-actions">${button(t('Back to introduction'), '#welcome', 'ghost', 'back')}</div>`
    : `<p>${e(t("CyberCheck helps independent developers and small teams review their code, dependencies, and exposed credentials."))}</p>
      <dl class="welcome-scope">
        <div><dt>Python</dt><dd>${e(t("Code checks and known dependency vulnerabilities."))}</dd></div>
        <div><dt>JavaScript &amp; TypeScript</dt><dd>${e(t("npm dependency checks and selected Node.js code checks."))}</dd></div>
      </dl><div class="welcome-actions">${button(t('Continue'), '#start')}</div>`;
  main.innerHTML = `<div class="welcome"><div class="welcome-header">
    <img class="brand-logo" src="./assets/brand/logo-horizontal.svg" width="1478" height="298" alt="CyberCheck">
    ${languagePicker()}</div><h1>${e(title)}</h1>${content}</div>`;
}

if (!live) {
  document.body.classList.add('demo-mode');
  if (appHome) {
    const exitDemo = document.querySelector('#exit-demo');
    exitDemo.href = appHome;
    exitDemo.hidden = false;
  }
}

function showToast(message) {
  clearTimeout(toastTimer);
  const element = document.querySelector('#toast');
  element.textContent = t(message); element.hidden = false;
  toastTimer = setTimeout(() => { element.hidden = true; }, 5000);
}

function navigation(active) {
  const links = [['overview', t('Overview'), 'overview'], ['repositories', t('Repositories'), 'repository'], ['analyses', t('Analyses'), 'analysis'], ['history', t('History'), 'history'], ['integrations', t('Integrations'), 'lock']];
  document.querySelector('#navigation').innerHTML = links.map(([path, label, symbol]) => `<a class="nav-link" href="#${path}"${path === active ? ' aria-current="page"' : ''}>${icon(symbol)}<span>${label}</span></a>`).join('');
  const name = links.find(([path]) => path === active)?.[1] ?? t('Workspace');
  document.querySelector('#breadcrumb').innerHTML = `${e(t("Workspace"))} <span>/</span> ${name}`;
}

function priorityStrip(findings) {
  return `<div class="priority-strip" aria-label="${e(t("Finding counts by priority"))}">${PRIORITIES.map(p => `<div class="priority-stat"><span>${e(titleCase(p))}</span><strong class="${p}">${findings.filter(f => f.priority === p).length}</strong></div>`).join('')}</div>`;
}

function repositorySummary(a, action = false) {
  return `<div class="repository-summary"><div class="repository-identity"><span class="repo-mark">${icon('repository')}</span><div><div class="repo-name">${a.kind === 'web' ? e(a.target_url) : repositoryName(targetName(a))}</div><div class="repo-meta"><span>${icon('branch')}${e(a.requested_ref || (a.kind === 'web' ? t('Website') : t('Default reference')))}</span><span class="mono">${e(shortSha(a))}</span><span>${icon('clock')}${e(timestamp(a.created_at))}</span></div></div></div><div class="summary-meta">${status(a.status)}${action ? button(t('View report'), activeLink(a), 'secondary') : ''}</div></div>`;
}

function findingTable(a, rows, { compact = false } = {}) {
  if (!rows.length) return empty(t('No matching findings'), t('Try another category, priority, or search term.'), `<button class="text-button" type="button" data-action="clear-filters">${e(t("Clear filters"))}</button>`);
  return `<div class="table-scroll"><table class="finding-table"><caption class="sr-only">${e(t("Security findings"))}</caption><thead><tr><th scope="col">${e(t("Finding"))}</th><th scope="col">${e(t("Priority"))}</th>${compact ? '' : `<th class="category-column" scope="col">${e(t("Category"))}</th><th class="confidence-column" scope="col">${e(t("Confidence"))}</th>`}<th class="table-action" scope="col"><span class="sr-only">${e(t("Details"))}</span></th></tr></thead><tbody>${rows.map(f => {
    const index = a.findings.indexOf(f);
    const href = `#finding/${encodeURIComponent(a.id)}/${index}`;
    const dependency = f.category === 'vulnerable_dependency';
    const fixed = f.evidence.fixed_versions?.join(', ');
    const dependencyNextStep = fixed ? t('Patched versions: {versions}', { versions: fixed }) : t('Check the advisory for a fix');
    const location = `<span class="mono">${e(f.path || f.evidence.url || t('Not provided'))}</span>${f.line ? ` · ${e(t('Line {line}', { line: f.line }))}` : ''}`;
    const source = dependency ? `${location} · ${e(advisoryIds(f).join(', '))}` : `${location} · ${e(toolLabel(f.tool))}`;
    return `<tr><td><div class="finding-title"><a href="${href}">${e(findingTitle(f))}</a></div><div class="finding-meta">${source}</div>${dependency ? `<div class="finding-action">${e(dependencyNextStep)}</div>` : ''}<div class="finding-confidence${compact ? '' : ' responsive-confidence'}">${e(t('Confidence'))}: ${e(titleCase(f.confidence))}</div></td><td>${priority(f.priority)}</td>${compact ? '' : `<td class="category-column muted">${e(t(CATEGORY_LABELS[categoryGroup(f.category)]))}</td><td class="confidence-column muted">${e(titleCase(f.confidence))}</td>`}<td class="table-action"><a class="icon-button" href="${href}" aria-label="${e(t('View {title}', { title: findingTitle(f) }))}">${icon('chevron')}</a></td></tr>`;
  }).join('')}</tbody></table></div>`;
}

function credentialNotice(findings) {
  return findings.some(f => f.category === 'exposed_secret')
    ? notice(t('Verify possible exposed credentials'), t('Check these alerts promptly. Revoke or rotate credentials that are active.'), 'warning')
    : '';
}

function overview() {
  const a = state.analyses.find(a => ['completed', 'partial'].includes(a.status));
  const intro = heading(t('Security overview'), t('Review the latest revision and decide what to fix next.'), button(t('New analysis'), '#repositories', '', 'plus'));
  if (!a) return intro + `<div class="panel">${empty(t('No analyses yet'), t('Choose a repository to start an analysis.'), button(t('Choose a repository'), '#repositories'), 'repository')}</div>`;
  const urgent = a.findings.filter(f => ['critical', 'high'].includes(f.priority));
  const selected = urgent.length ? urgent : a.findings.slice(0, 4);
  const completed = a.checks.filter(c => c.status === 'completed').length;
  return intro + `<div class="stack overview-stack">
    <section class="revision-surface" aria-label="${e(t("Latest repository analysis"))}">${repositorySummary(a, true)}</section>
    ${a.status === 'partial' ? notice(t('Incomplete coverage'), t('{completed} of {total} applicable checks completed. Open the report to see which checks need attention.', { completed, total: checkCount(a) }), 'warning') : ''}
    ${credentialNotice(a.findings)}
    ${priorityStrip(a.findings)}
    <div class="investigation-layout">
      <section class="findings-surface">
        <div class="investigation-heading"><div><h2>${e(t("What to fix first"))}</h2><p>${urgent.length ? e(t('{count} critical and high-priority findings. Review the evidence before making changes.', { count: urgent.length })) : t('Review the findings alongside the scope of the completed checks.')}</p></div></div>
        ${selected.length ? findingTable(a, selected, { compact: true }) : empty(t('No findings reported'), t('No alerts were returned. Review coverage before drawing a security conclusion.'), '', 'shield')}
        <div class="list-footer"><a class="section-link" href="${reportLink(a.id)}">${e(t('View all {count} findings', { count: a.findings.length }))}</a></div>
      </section>
      <aside class="analysis-sidebar">
        <section><h2>${e(t("Analysis coverage"))}<span class="section-count">${completed}/${checkCount(a)}</span></h2><ul class="coverage-summary">${a.checks.map(c => `<li><span>${e(toolLabel(c.tool || c.check || t('Website check')))}</span>${status(c.status)}</li>`).join('')}</ul></section>
        <section><h2>${e(t("By category"))}<span class="section-count">${e(t('{count} total', { count: a.findings.length }))}</span></h2><dl class="category-counts">${Object.entries(CATEGORY_LABELS).map(([key,label]) => `<div><dt>${e(t(label))}</dt><dd>${a.findings.filter(f => categoryGroup(f.category) === key).length}</dd></div>`).join('')}</dl></section>
        <p class="subtle-note">${e(t("This report describes the revision above. It does not establish the repository’s current security."))}</p>
      </aside>
    </div>
  </div>`;
}

function repoOptions() {
  const list = state.repositories.filter(repo => repo.full_name.toLowerCase().includes(state.search.toLowerCase()));
  return list.length ? list.map(repo => `<button class="repo-option" type="button" data-repository="${repo.id}" aria-pressed="${state.selectedRepository === repo.id}"><span class="repo-mark">${icon(repo.private ? 'lock' : 'repository')}</span><div class="repo-option-content"><div class="repo-name">${repositoryName(repo.full_name)}</div><div class="repo-meta"><span>${icon('branch')}${e(repo.default_branch)}</span><span class="visibility-label">${repo.private ? t('Private') : t('Public')}</span></div><p class="repo-description">${e(live ? repo.description : t(repo.description))}</p></div><span class="selection-mark" aria-hidden="true"></span></button>`).join('') : empty(t('No repositories match'), t('Try another repository name or clear your search.'));
}

function repositoriesView() {
  const selected = state.repositories.find(r => r.id === state.selectedRepository) ?? state.repositories[0];
  const installationPicker = live ? `<label class="field" for="installation">${e(t("GitHub account or organization"))}<select id="installation"><option value="">${e(t("Select an installation"))}</option>${state.installations.map(item => `<option value="${item.id}"${state.installation === item.id ? ' selected' : ''}${item.suspended ? ' disabled' : ''}>${e(item.account)}${item.suspended ? ' (suspended)' : ''}</option>`).join('')}</select></label>` : '';
  if (!selected) {
    const refresh = `<button class="button secondary" type="button" data-action="retry">${e(t("Refresh access"))}</button>`;
    const actions = live ? `<div class="form-actions">${button(t('Manage GitHub access'), '#integrations')}${refresh}</div>` : refresh;
    return heading(t('Repositories'), t('Choose a repository and configure your next analysis.')) + installationPicker
      + `<section class="panel">${empty(t('No repositories available'), copy(t('Select a GitHub account with repository access, or manage your access in Integrations.'), t('Refresh to load the example repositories.')), actions, 'repository')}</section>`;
  }
  state.selectedRepository = selected.id;
  return heading(t('Repositories'), t('Choose a repository and configure your next analysis.')) + installationPicker + `<div class="stack"><div class="repo-layout"><section><div class="toolbar"><label class="search-field">${icon('search')}<input id="repository-search" type="search" placeholder="${e(t("Search repositories…"))}" aria-label="${e(t("Search repositories"))}" value="${e(state.search)}"></label></div><div class="panel"><div class="panel-header"><div><h2>${e(t("Available repositories"))}<span class="section-count">${state.repositories.length}</span></h2><p>${copy(t("Authorized GitHub installation \u00b7 Read-only access"), t("Example GitHub installation \u00b7 Read-only access"))}</p></div>${icon('repository')}</div><div id="repository-options">${repoOptions()}</div></div></section><section class="panel"><div class="panel-header"><h2>${e(t("Configure analysis"))}</h2></div><form class="panel-body analysis-form" id="analysis-form"><label class="field">${e(t("Selected repository"))}<span class="selected-repo-field" id="selected-repository">${icon('repository')}${e(selected.full_name)}</span></label><label class="field" for="reference">${e(t("Reference"))} <span class="muted">${e(t("(optional)"))}</span><input id="reference" name="reference" maxlength="200" autocomplete="off" spellcheck="false" placeholder="${e(selected.default_branch)}"><small>${e(t("A branch, tag, or full commit SHA. Defaults to the selected repository’s default branch."))}</small></label><label class="checkbox-field"><input type="checkbox" id="authorization" name="authorization" required><span>${e(t("I own this project or have written authorization."))}<small>${e(t("Analyses are limited to repositories you are allowed to assess."))}</small></span></label><label class="checkbox-field"><input type="checkbox" id="dependency-lookup" name="dependency_lookup"><span>${e(t("Allow external dependency metadata lookup."))}<small>${copy(t("When enabled, dependency names and versions may be sent to vulnerability databases. Project source is not sent for this lookup."), t("In a real analysis, dependency names and versions may be sent to vulnerability databases. Example analysis uses simulated data."))}</small></span></label><p id="form-error" class="form-error" role="alert"></p><div class="form-actions"><button class="button" id="start-analysis" type="submit" disabled>${icon('analysis')}${e(t("Start analysis"))}</button><a class="button ghost" href="#overview">${e(t("Cancel"))}</a></div><p class="subtle-note">${copy(t("The worker downloads the selected revision temporarily and removes source files after execution."), t("No repository is downloaded and no scanner runs. This preview demonstrates the intended workflow."))}</p></form></section></div>${notice(copy(t('Authorized access'), 'A controlled workspace'), copy(t('Repository access is checked again when the worker downloads the commit.'), t('These example repositories are fictional. No GitHub account is accessed.')))}</div>`;
}

const toolDescriptions = { bandit: ['Python code analysis', 'Python source security', 'code'], 'osv-scanner': ['Dependency analysis', 'Known dependency vulnerabilities', 'package'], betterleaks: ['Secrets & configuration', 'Potentially exposed credentials', 'key'], semgrep: ['Framework and runtime configuration', 'Flask, Express, and Node.js checks', 'shield'] };
function checks(a) {
  if (a.kind === 'web') return `<ul class="checks-list">${a.checks.map(c => `<li class="check-row"><span class="check-icon">${icon('info')}</span><div class="check-copy"><strong>${e(titleCase(c.check || c.tool || t('Website check')))}</strong><p>${e(c.error || c.note || c.url || '')}</p></div>${status(c.status)}</li>`).join('')}</ul>`;
  const tools = Object.entries(toolDescriptions).filter(([tool]) => tool !== 'semgrep' || a.checks.some(c => c.tool === tool));
  return `<ul class="checks-list">${tools.map(([tool, [title, description, symbol]]) => {
    const c = a.checks.find(c => c.tool === tool) ?? { tool, status: ['queued', 'running'].includes(a.status) ? 'queued' : 'skipped', version: null, error: ['queued', 'running'].includes(a.status) ? null : t('This check was not reported by the worker.') };
    const context = [c.error, c.note].filter(Boolean).map(message => t(message)).join(' ') || t(description);
    const marker = { completed: 'check', skipped: 'pause', not_applicable: 'info' }[c.status] ?? symbol;
    return `<li class="check-row"><span class="check-icon ${e(c.status)}">${icon(marker)}</span><div class="check-copy"><strong>${e(t(title))}</strong><p>${e(toolLabel(tool))}${c.version ? ` ${e(c.version)}` : ''} · ${e(context)}</p></div>${status(c.status)}</li>`;
  }).join('')}</ul>`;
}

function progressView(a) {
  const completed = a.checks.filter(c => c.status === 'completed').length;
  return heading(a.status === 'queued' ? t('Analysis queued') : t('Analysis in progress'), t('Follow the checks for the selected repository.'), button(t('View history'), '#history', 'secondary')) + `<div class="stack"><section class="panel"><div class="progress-intro"><div><div class="repo-name">${a.kind === 'web' ? e(a.target_url) : repositoryName(targetName(a))}</div><div class="repo-meta"><span>${icon('branch')}${e(a.requested_ref || (a.kind === 'web' ? t('Website') : t('Default reference')))}</span><span class="mono">${e(shortSha(a))}</span><span>${e(t("Recorded revision"))}</span></div></div>${status(a.status)}</div><div class="panel-header"><h2>${e(t("Configured checks"))}</h2><div class="progress-summary"><div class="progress-track" aria-hidden="true">${Array.from({ length: checkCount(a) }, (_, i) => i).map((_, i) => `<span class="${i < completed ? 'done' : ''}"></span>`).join('')}</div><span>${e(t('{completed} of {total} finished', { completed, total: checkCount(a) }))}</span></div></div>${checks(a)}</section>${notice(copy(t('Worker execution'), t('A simulated run')), copy(t('A stopped worker leaves requests queued. Per-tool results appear after the worker saves the report; no live percentage is inferred.'), t('This sequence takes about nine seconds. No repository is accessed. The example report opens when the sequence finishes.')))}${notice(t('Coverage matters'), t('Skipped or failed checks remain visible in the report. An analysis with incomplete coverage is marked partial.'))}</div>`;
}

function analysisIndex() {
  const active = state.analyses.filter(a => ['queued', 'running'].includes(a.status));
  return heading(t('Analyses'), t('Follow active runs or inspect stored reports.'), button(t('New analysis'), '#repositories', '', 'plus')) + `<div class="stack">${active.length ? `<section class="panel"><div class="panel-header"><h2>${e(t("Active analyses"))}</h2></div>${active.map(a => repositorySummary(a, true)).join('')}</section>` : `<section class="panel">${empty(t('No analyses running'), t('Choose a repository to see the queue, checks, and report flow.'), button(t('Start an analysis'), '#repositories'), 'analysis')}</section>`}<section class="panel"><div class="panel-header"><div><h2>${e(t("Recent reports"))}</h2><p>${e(t("See how complete, partial, and failed analyses are presented."))}</p></div></div>${state.analyses.filter(a => !['queued', 'running'].includes(a.status)).slice(0, 4).map(a => repositorySummary(a, true)).join('') || empty(t('No reports yet'), t('Start an analysis to create a report.'))}</section></div>`;
}

function revision(a) {
  const showCoverage = a.status !== 'completed' || a.checks.some(c => c.status === 'not_applicable');
  return `<section class="panel" aria-label="${e(t("Analysis revision"))}">${repositorySummary(a)}<div class="revision-details"><div class="metadata-item"><span>${e(t("Full commit SHA · Recorded revision"))}</span><div class="commit-line"><code>${e(a.commit_sha || a.target_url)}</code><button class="icon-button" type="button" data-copy="${e(a.commit_sha || a.target_url)}" aria-label="${e(t("Copy full commit SHA"))}">${icon('copy')}</button></div></div><div class="metadata-item"><span>${e(t("Finished at"))}</span><span class="text-primary">${a.finished_at ? e(timestamp(a.finished_at)) : t('Not finished')}</span></div></div><details class="coverage-details"${showCoverage ? ' open' : ''}><summary>${e(t('Check coverage'))} · ${e(t('{completed} of {total} applicable checks completed', { completed: a.checks.filter(c => c.status === 'completed').length, total: checkCount(a) }))}</summary>${checks(a)}</details></section>`;
}

function filteredFindings(a) {
  return a.findings.filter(f => (state.category === 'all' || categoryGroup(f.category) === state.category) && (state.priority === 'all' || (state.priority === 'urgent' ? ['critical', 'high'].includes(f.priority) : f.priority === state.priority)) && `${findingTitle(f)} ${f.title} ${f.path} ${advisoryIds(f).join(' ')}`.toLowerCase().includes(state.search.toLowerCase()));
}
function reportResults(a) {
  const list = filteredFindings(a);
  return `<div class="results-heading"><span>${e(t('{shown} of {total} findings', { shown: list.length, total: a.findings.length }))}</span><span>${e(t("Ordered by priority"))}</span></div>${findingTable(a, list)}`;
}
function reportView(a) {
  const failed = a.status === 'failed';
  return heading(t('Analysis report'), t('Findings and coverage for the exact revision analyzed.'), button(t('New analysis'), '#repositories', '', 'plus')) + `<div class="stack">${revision(a)}${a.status === 'partial' ? notice(t('Partial analysis'), t('One or more checks were skipped or incomplete. Unassessed categories must not be interpreted as having no vulnerabilities.'), 'warning') : failed ? notice(t('Analysis could not finish'), a.error || t('The analysis failed. Review coverage and request a new analysis.'), 'error') : notice('', t('All applicable checks finished. This does not guarantee security or confirm that any finding is exploitable.'))}${failed ? '' : credentialNotice(a.findings)}${failed ? `<div class="panel">${empty(t('No results are available'), t('Review the error and available coverage. Request another analysis after resolving the failure.'), button(t('Choose a repository'), '#repositories'), 'warning')}</div>` : `${priorityStrip(a.findings)}<section class="panel"><div class="report-toolbar"><h2>${e(t("All findings"))}<span class="section-count">${a.findings.length}</span></h2><div class="filter-group"><label class="filter-label" for="category-filter">${e(t("Category"))}<select id="category-filter"><option value="all">${e(t("All categories"))}</option>${Object.entries(CATEGORY_LABELS).map(([v, label]) => `<option value="${v}"${state.category === v ? ' selected' : ''}>${e(t(label))}</option>`).join('')}</select></label><label class="filter-label" for="priority-filter">${e(t("Priority"))}<select id="priority-filter"><option value="all">${e(t("All priorities"))}</option><option value="urgent"${state.priority === 'urgent' ? ' selected' : ''}>${e(t("Critical & high"))}</option>${PRIORITIES.map(v => `<option value="${v}"${state.priority === v ? ' selected' : ''}>${titleCase(v)}</option>`).join('')}</select></label></div></div>${a.findings.length ? `<div class="panel-search"><label class="search-field">${icon('search')}<input id="finding-search" type="search" value="${e(state.search)}" placeholder="${e(t("Search findings, files, or rules…"))}" aria-label="${e(t("Search findings"))}"></label></div><div id="report-results" aria-live="polite">${reportResults(a)}</div>` : empty(t('No findings reported'), t('The configured checks returned no alerts for this revision. Review skipped checks and scope; no findings does not establish safety.'), '', 'shield')}</section>`}<p class="subtle-note">${copy(t("Reports describe the recorded commit and require context review. No security score is assigned."), t("Demonstration only. Package names and advisory identifiers are fictional; priorities and explanations are illustrative."))}</p></div>`;
}

function priorityGuidance(f) {
  if (!live) return t('Illustrative priority for an example. Review the evidence and deployment context.');
  if (f.category === 'exposed_secret') return t('The scanner found a value that resembles a credential. Check promptly whether it is active and what it can access.');
  if (f.category === 'vulnerable_dependency') return t('The recorded version matches a published advisory. Use the reported severity and how the package is used to decide when to update.');
  if (f.tool === 'semgrep') return t('The rule matched a setting in the source. Its priority depends on where that setting takes effect.');
  if (f.tool === 'bandit') return t('The priority reflects the scanner’s severity and confidence. Review the surrounding code and how data reaches it.');
  return t(f.priority_reason);
}

function findingView(a, index) {
  const f = a.findings[index];
  if (!f) throw new Error(t('This finding does not exist. Return to the analysis report.'));
  const githubUrl = githubFileUrl(a, f);
  const sourceLink = githubUrl ? `<a class="button secondary" href="${e(githubUrl)}" target="_blank" rel="noopener noreferrer" aria-label="${e(t("View on GitHub (opens in a new tab)"))}">${e(t("View on GitHub"))}</a>` : '';
  const isSql = f.category === 'sql_injection';
  const details = {
    sql_injection: [t('User input may be inserted directly into a database query.'), t('An attacker could potentially change the query’s meaning and access or modify information. Whether this is possible depends on the input source and query context.')],
    command_injection: [t('A command execution pattern needs review for user-controlled arguments.'), t('If untrusted data reaches a shell, an attacker may be able to run unintended commands. The pattern alone does not confirm exploitability.')],
    vulnerable_dependency: [t('The dependency {package} {version} matches an advisory record.', f.evidence), t('Review the advisory and how the affected functionality is used. Affected versions do not prove exploitation.')],
    exposed_secret: [t('A credential-like value was reported. Its value is redacted.'), t('An exposed credential could allow unauthorized access. Review whether it is real and reachable. It has not been tested against its provider.')],
    insecure_configuration: [t('A configuration pattern needs review. Check the reported rule and deployment context.'), t('Debugging features intended for development may expose information when enabled in production. A test or development setting alone does not establish exposure.')],
    unsafe_deserialization: [t('A data-loading pattern may be unsafe for untrusted input.'), t('Some deserialization functions can create objects or execute behavior while loading data. Review the input source and accepted format before assessing exposure.')],
    unsafe_execution: [t('A pattern that evaluates text as executable code was reported.'), t('If the evaluated text can be influenced by an untrusted source, unexpected operations may run. Review the actual data flow.')],
  };
  const setting = f.tool === 'semgrep' ? f.evidence.setting : null;
  const settingsImpact = {
    SESSION_COOKIE_SECURE: 'If this setting is active in production, a browser may send the session cookie over an unencrypted connection.',
    SESSION_COOKIE_HTTPONLY: 'If this setting is active in production, scripts running on the page can read the session cookie.',
    'cookie.secure': 'If this setting is active in production, the browser may send the Express session cookie over an unencrypted connection.',
    'cookie.httpOnly': 'If this setting is active in production, scripts running on the page can read the Express session cookie.',
    NODE_TLS_REJECT_UNAUTHORIZED: 'If this setting runs in production, the Node.js process can accept untrusted server certificates on outgoing TLS connections.',
    rejectUnauthorized: 'If this option is used in production, the HTTPS client can accept an untrusted server certificate for the affected connections.',
  };
  const observed = f.evidence.framework === 'Flask' ? 'False' : JSON.stringify(f.evidence.observed);
  const expressDetails = {
    'express-cors-credentials-any-origin': ['The middleware allows credentials and accepts the origin sent by any site.', 'If these settings apply to a route that uses browser credentials, other sites may be able to read responses that contain account data.'],
    'express-error-stack-in-response': ['The error handler sends the internal stack trace to the client.', 'If this handler runs in production, an error response can reveal file paths and implementation details.'],
  };
  const expressContext = f.tool === 'semgrep' && expressDetails[f.rule_id];
  const [problem, impact] = expressContext || (setting && settingsImpact[setting]
    ? [t('This file sets {setting} to {value}. Check the effective production configuration.', { setting, value: observed }), settingsImpact[setting]]
    : details[f.category] ?? [t('A potentially unsafe pattern was reported.'), t('Investigate the evidence and deployment context before deciding the impact.')]);
  const relatedAdvisories = f.category === 'vulnerable_dependency' ? advisoryIds(f) : [];
  const advisoryLinks = live ? relatedAdvisories.map(id => `<a href="https://osv.dev/vulnerability/${e(encodeURIComponent(id))}" target="_blank" rel="noopener noreferrer">${e(id)}</a>`).join('') : '';
  const evidence = expressContext ? t(f.evidence.observed) : setting ? `${setting} = ${observed}` : a.kind === 'web' ? JSON.stringify(f.evidence, null, 2) : f.evidence.secret
    ? t('Credential value: [REDACTED]. It has not been validated against a provider.')
    : f.evidence.package
      ? t(live ? 'Package: {package} {version}{ecosystem}. Fixed versions: {fixed}.' : 'Package: {package} {version}{ecosystem}. Advisory: {advisory}. Fixed versions: {fixed}.', { ...f.evidence, ecosystem: f.evidence.ecosystem ? ` (${f.evidence.ecosystem})` : '', advisory: relatedAdvisories.join(', '), fixed: f.evidence.fixed_versions?.join(', ') || t('none provided') })
      : `${t('Rule')} ${f.rule_id}${f.evidence.cwe ? ` · CWE-${f.evidence.cwe}` : ''}`;
  const recommendation = live && f.category === 'vulnerable_dependency' && f.evidence.fixed_versions?.length
    ? t('Choose a compatible patched version, update the dependency files, and run the project tests.')
    : t(f.recommendation);
  return `<a class="back-link" href="${reportLink(a.id)}">${icon('back')}${e(t("Back to analysis report"))}</a>`
    + heading(findingTitle(f), `${t(CATEGORY_LABELS[categoryGroup(f.category)])} · ${t('Potential issue')}`, sourceLink)
    + `<div class="detail-layout">
      <section class="panel detail-content trace-detail">
        <div class="detail-status"><span>${e(t('Priority'))}</span>${priority(f.priority)}</div>
        <dl class="trace-context">
          <div><dt>${e(t("Source"))}</dt><dd class="mono">${e(f.path || f.evidence.url || t('Not provided'))}${f.line ? `:${f.line}` : ''}</dd></div>
          <div><dt>${e(t("Rule"))}</dt><dd class="mono">${e(toolLabel(f.tool))} · ${e(f.rule_id)}</dd></div>
          <div><dt>${e(t("Confidence"))}</dt><dd>${e(titleCase(f.confidence))}</dd></div>
        </dl>
        <section class="trace-evidence"><header><h2>${e(t("Evidence"))}</h2><span>${e(t("Exposure not confirmed"))}</span></header><p>${e(evidence)}</p>${advisoryLinks ? `<div class="advisory-links">${advisoryLinks}</div>` : ''}</section>
        <section class="detail-section trace-next-step"><h2>${e(t("Suggested correction"))}</h2><p>${e(recommendation)}</p></section>
        <div class="trace-explanation">
          <section class="detail-section"><h2>${e(t("What is the problem?"))}</h2><p>${e(problem)}</p></section>
          <section class="detail-section"><h2>${e(t("Potential impact"))}</h2><p>${e(impact)}</p></section>
        </div>
        ${isSql ? `<details class="trace-correction"><summary class="button">${e(t("Compare correction"))}</summary><div class="code-example"><header>${e(t("Illustrative correction · Python"))}</header><pre><code><span class="code-comment"># Keep user input separate from SQL</span>\ncursor.execute(\n    <span class="code-string">"SELECT * FROM users WHERE id = ?"</span>,\n    (user_id,),\n)</code></pre></div></details>` : ''}
        <section class="detail-section trace-priority"><h2>${e(t("Why this priority?"))}</h2><p>${e(priorityGuidance(f))}</p></section>
      </section>
      <aside class="detail-aside stack-small"><section class="panel panel-body"><h2>${e(t("Finding context"))}</h2><dl class="evidence-list"><div><dt>${e(t("Repository"))}</dt><dd>${e(targetName(a))}</dd></div><div><dt>${e(t("Commit SHA"))}</dt><dd class="mono">${e(a.commit_sha)}</dd></div><div><dt>${e(t("Analyzed at"))}</dt><dd>${e(timestamp(a.created_at))}</dd></div></dl>${button(t('View full report'), reportLink(a.id), 'secondary')}</section>${notice(copy(t('Rule-based guidance'), t('Simulated finding')), copy(t('Review scanner evidence and context. No exploit has been confirmed. No external AI service is used.'), t('This explanation is illustrative. No exploit has been confirmed, and no external AI service is connected.')))}</aside>
    </div>`;
}

function historyRows() {
  const rows = state.analyses.filter(a => (state.historyStatus === 'all' || a.status === state.historyStatus) && targetName(a).toLowerCase().includes(state.search.toLowerCase()));
  if (!rows.length) return empty(t('No analyses to show'), state.analyses.length ? t('Try a different status or repository search.') : t('Start a simulated run or reset example data to restore sample reports.'), button(t('New analysis'), '#repositories'), 'history');
  return `<div class="table-scroll"><table class="history-table"><caption class="sr-only">${e(t("Analysis history"))}</caption><thead><tr><th scope="col">${e(t("Repository"))}</th><th scope="col" class="hide-compact">${e(t("Revision"))}</th><th scope="col">${e(t("Status"))}</th><th scope="col" class="hide-mobile">${e(t("Findings"))}</th><th scope="col" class="hide-mobile">${e(t("Created at · UTC"))}</th><th scope="col" class="table-action">${e(t("Actions"))}</th></tr></thead><tbody>${rows.map(a => `<tr><td><div class="repository-identity"><span class="repo-mark">${icon('repository')}</span><div><a class="repo-name" href="${activeLink(a)}">${a.kind === 'web' ? e(a.target_url) : repositoryName(targetName(a))}</a><div class="repo-meta">${icon('branch')}${e(a.requested_ref || (a.kind === 'web' ? t('Website') : t('Default reference')))}</div></div></div></td><td class="hide-compact mono muted">${e(shortSha(a))}</td><td>${status(a.status)}</td><td class="hide-mobile muted">${['queued', 'running', 'failed'].includes(a.status) ? '—' : a.findings.length}</td><td class="history-date hide-mobile muted">${e(timestamp(a.created_at))}</td><td><div class="row-actions"><a class="section-link" href="${activeLink(a)}">${['queued', 'running'].includes(a.status) ? t('View run') : t('View report')}</a><button class="icon-button destructive" type="button" data-delete="${e(a.id)}" aria-label="${e(t('Delete analysis for {target} from {date}', { target: targetName(a), date: timestamp(a.created_at) }))}"${['queued', 'running'].includes(a.status) ? ' disabled title="Wait for the running analysis to finish"' : ''}>${icon('trash')}</button></div></td></tr>`).join('')}</tbody></table></div>`;
}
function historyView() {
  return heading(t('Analysis history'), t('Revisit the evidence. Every report belongs to a specific revision.'), button(t('New analysis'), '#repositories', '', 'plus')) + `<div class="stack"><section class="panel"><div class="panel-header"><div><h2>${e(t("Past analyses"))}<span class="section-count">${state.analyses.length}</span></h2><p>${copy(t("Reports stay in your history until you delete them."), t("Example reports stay in memory until deleted or the page is reloaded."))}</p></div>${live ? '' : `<button class="button secondary" type="button" data-action="reset">${e(t("Reset examples"))}</button>`}</div><div class="report-toolbar"><label class="search-field">${icon('search')}<input id="history-search" type="search" value="${e(state.search)}" placeholder="${e(t("Search repositories…"))}" aria-label="${e(t("Search analysis history"))}"></label><label class="filter-label" for="status-filter">${e(t("Status"))}<select id="status-filter"><option value="all">${e(t("All statuses"))}</option>${['completed', 'partial', 'failed', 'queued', 'running'].map(s => `<option value="${s}"${state.historyStatus === s ? ' selected' : ''}>${titleCase(s)}</option>`).join('')}</select></label></div><div id="history-results" aria-live="polite">${historyRows()}</div></section>${notice(t('Partial is not complete'), t('A partial report contains findings from the checks that finished. Review skipped and failed checks before interpreting the results.'), 'warning')}</div>`;
}

function showLoading(page) {
  const welcoming = live && !state.user && (page === 'welcome' || page === 'start');
  if (welcoming) document.body.classList.add('welcome-page');
  else document.body.classList.remove('welcome-page');
  main.setAttribute('aria-busy', 'true');
  main.setAttribute('data-loading-page', page);
  main.innerHTML = welcoming ? welcomeLoadingMarkup : workspaceLoadingMarkup;
  const status = main.querySelector('[role="status"]');
  if (status) status.textContent = t('Loading…');
}

async function render({ focus = true } = {}) {
  const epoch = ++routeEpoch;
  clearTimeout(pollTimer);
  let [page, id, detail] = route();
  const integrationPage = ['integrations', 'connection'].includes(page);
  updateChrome();
  showLoading(page);
  try {
    if (live) {
      let session;
      try { session = await service.session(); } catch (error) {
        if (error.status !== 401) throw error;
        state.user = null;
      }
      if (epoch !== routeEpoch) return;
      if (session) {
        if (state.user?.id !== session.user.id) {
          state.installation = null; state.selectedRepository = null;
          state.repositories = []; state.analyses = [];
        }
        state.user = session.user;
        document.querySelector('.workspace-label').textContent = session.user.login;
        document.querySelector('#reset-demo').hidden = false;
        if (page === 'welcome' || page === 'start') {
          page = 'repositories';
          history.replaceState(null, '', '#repositories');
          showLoading(page);
        }
      } else if (!integrationPage) {
        const configuration = page === 'start' ? await service.configuration() : null;
        if (epoch === routeEpoch) welcome(page, configuration?.github_enabled);
        return;
      }
    }
    document.body.classList.remove('welcome-page');
    navigation(['report', 'finding'].includes(page) ? 'analyses' : integrationPage ? 'integrations' : page);
    let html;
    let analysis;
    if (integrationPage) {
      let configuration = { github_enabled: false }, integrationError = '';
      if (live) {
        configuration = await service.configuration(); if (epoch !== routeEpoch) return;
        if (state.user) {
          try { ({ installations: state.installations } = await service.installations()); }
          catch (error) { integrationError = error.message; state.installations = []; }
          if (epoch !== routeEpoch) return;
        }
      }
      html = integrationsView(configuration, integrationError);
    } else if (page === 'repositories') {
      if (live) {
        const result = await service.installations(); if (epoch !== routeEpoch) return;
        state.installations = result.installations;
        if (!state.installations.some(item => item.id === state.installation && !item.suspended)) {
          state.installation = state.installations.find(item => !item.suspended)?.id ?? null;
        }
        service.selectInstallation(state.installation);
      }
      const result = await service.repositories(); if (epoch !== routeEpoch) return;
      state.repositories = result.repositories;
      if (!state.repositories.some(r => r.id === state.selectedRepository)) state.selectedRepository = state.repositories[0]?.id ?? null;
      html = repositoriesView();
    } else if (['report', 'finding', 'analyses'].includes(page) && id) {
      ({ analysis } = await service.report(id)); if (epoch !== routeEpoch) return;

      if (page === 'finding') html = findingView(analysis, Number(detail));
      else if (['queued', 'running'].includes(analysis.status)) html = progressView(analysis);
      else html = reportView(analysis);
    } else if (['overview', 'history', 'analyses'].includes(page)) {
      const result = await service.history(); if (epoch !== routeEpoch) return;
      state.analyses = result.analyses;

      html = page === 'overview' ? overview() : page === 'history' ? historyView() : analysisIndex();
    } else html = heading(t('Page not found'), t('This view is unavailable.')) + `<div class="panel">${empty(t('Let’s get you back'), t('Open the overview to continue.'), button(t('Open overview'), '#overview'))}</div>`;
    if (epoch !== routeEpoch) return;
    if (live && analysis?.limitations?.length) html += notice(t('Analysis limits'), analysis.limitations.join(' '));
    main.innerHTML = `<div class="${focus ? 'view-enter' : ''}">${html}</div>`;
    document.title = `${main.querySelector('h1')?.textContent || t('Workspace')} · CyberCheck${live ? '' : ` · ${t('Example workspace')}`}`;
    bindView(analysis);
    if (analysis && ['queued', 'running'].includes(analysis.status)) schedulePoll(analysis.id, epoch);
    if (page === 'analyses' && !id && state.analyses.some(a => ['queued', 'running'].includes(a.status))) pollTimer = setTimeout(() => render({ focus: false }), 1500);
    if (page === 'history' && state.analyses.some(a => ['queued', 'running'].includes(a.status))) pollTimer = setTimeout(() => render({ focus: false }), 2000);
  } catch (error) {
    if (epoch !== routeEpoch) return;
    if (live) {
      if (error.status === 401) welcome();
      else main.innerHTML = heading(t('Could not load this page'), t('Your stored reports have not been changed.'))
        + notice(t('Request failed'), error.message, 'error') + `<button class="button secondary" data-action="retry" type="button">${e(t("Try again"))}</button>`;
    } else main.innerHTML = heading(t('This example is unavailable'), t('Your example workspace can be restored at any time.')) + notice(t('Could not load the view'), error.message, 'error') + `<div class="error-actions">${button(t('Open history'), '#history', 'secondary')}<button class="button" data-action="reset" type="button">${e(t("Reset example data"))}</button></div>`;
  } finally {
    if (epoch === routeEpoch) { main.setAttribute('aria-busy', 'false'); if (focus) { main.focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: 'instant' }); } }
  }
}

function schedulePoll(id, epoch) {
  pollTimer = setTimeout(async () => {
    try {
      const { analysis } = await service.report(id);
      if (epoch !== routeEpoch) return;
      if (!['queued', 'running'].includes(analysis.status)) {
        showToast(t('Analysis finished. Review the status, findings, and coverage.'));
        if (location.hash === reportLink(id)) await render({ focus: false });
        else location.hash = reportLink(id);
        return;
      }
      // Keep keyboard focus stable while the status and checks update.
      const wrapper = document.createElement('div'); wrapper.innerHTML = progressView(analysis);
      const oldPanel = main.querySelector('.stack');
      oldPanel.replaceWith(wrapper.querySelector('.stack'));
      main.querySelector('h1').textContent = analysis.status === 'queued' ? t('Analysis queued') : t('Analysis in progress');
      schedulePoll(id, epoch);
    } catch (error) { if (epoch === routeEpoch) { showToast(error.message); render({ focus: false }); } }
  }, 1100);
}

function bindView(analysis) {
  document.querySelector('#installation')?.addEventListener('change', async event => {
    state.installation = Number(event.target.value) || null; state.selectedRepository = null;
    service.selectInstallation(state.installation);
    await render({ focus: false });
  });
  const refreshResults = () => { const el = document.querySelector('#report-results'); if (el) el.innerHTML = reportResults(analysis); };
  document.querySelector('#repository-search')?.addEventListener('input', event => { state.search = event.target.value; document.querySelector('#repository-options').innerHTML = repoOptions(); });
  document.querySelector('#authorization')?.addEventListener('change', event => { document.querySelector('#start-analysis').disabled = !event.target.checked || !state.selectedRepository; });
  document.querySelector('#analysis-form')?.addEventListener('submit', async event => {
    event.preventDefault(); const form = event.currentTarget; if (!form.reportValidity() || document.querySelector('#start-analysis').disabled) return;
    const start = document.querySelector('#start-analysis'); const error = document.querySelector('#form-error');
    start.disabled = true; start.textContent = t('Queuing analysis…'); error.textContent = '';
    const epoch = routeEpoch;
    try {
      const result = await service.start({ repository_id: state.selectedRepository, reference: form.elements.reference.value.trim() || undefined, authorization_confirmed: form.elements.authorization.checked, dependency_lookup: form.elements.dependency_lookup.checked });
      if (epoch !== routeEpoch) return;
      if (!result.created) showToast(t('An analysis for this revision is already queued or running.'));
      location.hash = `#analyses/${result.analysis.id}`;
    } catch (exception) { if (epoch === routeEpoch) { error.textContent = t(exception.message); start.disabled = false; start.innerHTML = `${icon('analysis')}${e(t("Start analysis"))}`; } }
  });
  document.querySelector('#category-filter')?.addEventListener('change', event => { state.category = event.target.value; refreshResults(); });
  document.querySelector('#priority-filter')?.addEventListener('change', event => { state.priority = event.target.value; refreshResults(); });
  document.querySelector('#finding-search')?.addEventListener('input', event => { state.search = event.target.value; refreshResults(); });
  document.querySelector('#status-filter')?.addEventListener('change', event => { state.historyStatus = event.target.value; document.querySelector('#history-results').innerHTML = historyRows(); });
  document.querySelector('#history-search')?.addEventListener('input', event => { state.search = event.target.value; document.querySelector('#history-results').innerHTML = historyRows(); });
}

function confirmAction(title, description, action, label = t('Delete analysis')) {
  const dialog = document.querySelector('#confirmation');
  focusedBeforeDialog = document.activeElement;
  document.querySelector('#confirmation-title').textContent = title;
  document.querySelector('#confirmation-description').textContent = description;
  document.querySelector('#confirm-action').textContent = label;
  document.querySelector('#confirmation-icon').innerHTML = icon(label === t('Reset example') ? 'history' : 'trash');
  dialogAction = action; dialog.returnValue = 'cancel'; dialog.showModal();
}
document.querySelector('#confirmation').addEventListener('close', async event => {
  const action = dialogAction; dialogAction = null;
  if (event.target.returnValue === 'confirm' && action) {
    try { await action(); } catch (error) { showToast(error.message); }
  } else if (focusedBeforeDialog?.isConnected) focusedBeforeDialog.focus();
});

function resetDemo() {
  confirmAction(t('Reset example workspace?'), t('This restores the original sample reports and clears simulated runs and deletions in this browser tab.'), async () => {
    clearTimeout(pollTimer); service.reset(); state.search = ''; state.category = 'all'; state.priority = 'all'; state.historyStatus = 'all'; state.selectedRepository = 101;
    if (location.hash === '#overview') await render(); else location.hash = '#overview';
    showToast(t('Example workspace restored. All data is simulated.'));
  }, t('Reset example'));
}
document.querySelector('#reset-demo').addEventListener('click', async () => {
  if (!live) return resetDemo();
  clearTimeout(pollTimer);
  try { await service.logout(); } catch (error) { if (error.status !== 401) { showToast(error.message); return; } }
  location.replace('/app/');
});
document.querySelector('.skip-link').addEventListener('click', event => { event.preventDefault(); main.focus(); });
document.addEventListener('click', async event => {
  const target = event.target.closest('button'); if (!target) return;
  if (target.dataset.language && target.dataset.language !== language()) {
    const form = document.querySelector('#analysis-form');
    const draft = form?.elements && [form.elements.reference.value, form.elements.authorization.checked, form.elements.dependency_lookup.checked];
    setLanguage(target.dataset.language);
    await render();
    const updatedForm = document.querySelector('#analysis-form');
    if (draft && updatedForm?.elements) {
      updatedForm.elements.reference.value = draft[0];
      updatedForm.elements.authorization.checked = draft[1];
      updatedForm.elements.dependency_lookup.checked = draft[2];
      document.querySelector('#start-analysis').disabled = !draft[1] || !state.selectedRepository;
    }
    const picker = document.body.classList.contains('welcome-page') ? '.welcome-header' : '#workspace-languages';
    document.querySelector(`${picker} [data-language="${language()}"]`)?.focus();
    return;
  }
  if (target.dataset.repository) {
    state.selectedRepository = Number(target.dataset.repository);
    const selected = state.repositories.find(r => r.id === state.selectedRepository);
    document.querySelectorAll('[data-repository]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.repository) === selected.id)));
    document.querySelector('#selected-repository').innerHTML = `${icon('repository')}${e(selected.full_name)}`;
    document.querySelector('#reference').placeholder = selected.default_branch;
  }
  if (target.dataset.delete) {
    const a = state.analyses.find(a => a.id === target.dataset.delete); if (!a) return;
    confirmAction(copy(t('Delete this analysis?'), t('Delete this example analysis?')), t(copy('Permanently remove the report for {target} ({date}) and its associated evidence from your history?', 'Remove the sample report for {target} ({date}) and its evidence? This affects example data in this tab only.'), { target: targetName(a), date: timestamp(a.created_at) }), async () => { await service.delete(a.id); await render(); showToast(copy(t('Analysis deleted.'), t('Example analysis deleted. Reset example data to restore it.'))); });
  }
  if (target.dataset.copy) {
    try { await navigator.clipboard.writeText(target.dataset.copy); showToast(t('Commit SHA copied.')); }
    catch { showToast(t('Clipboard access is unavailable. Select and copy the full SHA shown in the report.')); }
  }
  if (target.dataset.action === 'reset') resetDemo();
  if (target.dataset.action === 'retry') render();
  if (target.dataset.action === 'clear-filters') {
    state.category = 'all'; state.priority = 'all'; state.search = '';
    let analysis;
    try { ({ analysis } = await service.report(route()[1])); } catch (error) { showToast(error.message); return; }
    if (route()[0] !== 'report' || route()[1] !== analysis.id) return;
    document.querySelector('#category-filter').value = 'all'; document.querySelector('#priority-filter').value = 'all'; document.querySelector('#finding-search').value = '';
    document.querySelector('#report-results').innerHTML = reportResults(analysis); document.querySelector('#finding-search').focus();
  }
});
window.addEventListener('hashchange', () => {
  state.search = ''; state.category = 'all'; state.priority = route()[2] === 'urgent' ? 'urgent' : 'all'; state.historyStatus = 'all';
  render();
});
window.addEventListener('pagehide', () => { clearTimeout(pollTimer); clearTimeout(toastTimer); });
function integrationsView(configuration, error = '') {
  const authorized = state.installations.filter(item => !item.suspended);
  const installUrl = configuration.installation_url;
  return heading(t('Integrations'), t('Connect GitHub and choose authorized repositories to analyze.'))
    + `<section class="panel connection-panel"><div class="panel-body analysis-form"><h2>GitHub</h2>
      ${error ? notice(t('Unable to verify repository access'), error, 'error') : ''}
      ${!live ? `<p>${e(t("You are using an example repository. Return to the start page to connect GitHub."))}</p>${appHome ? button(t('Exit example'), appHome) : ''}`
        : state.user ? `<p>${e(t("Account connected:"))} <strong>${e(state.user.login)}</strong></p>
          ${authorized.length ? `<form id="integration-selection" class="analysis-form"><label class="field" for="integration-installation">${e(t("Account or organization"))}<select id="integration-installation" name="installation_id">${authorized.map(item => `<option value="${item.id}"${item.id === state.installation ? ' selected' : ''}>${e(item.account)}</option>`).join('')}</select></label><button class="button" type="submit">${e(t("Choose a repository to analyze"))}</button></form>` : notice(t('No installations available'), t('Authorize the app on GitHub and select the repositories you want to analyze. Organizations may require administrator approval.'))}
          <div class="form-actions">${installUrl ? button(t('Authorize repositories'), installUrl, 'secondary') : ''}<a class="button secondary" href="${service.loginUrl}">${e(t("Reconnect GitHub"))}</a><button class="button secondary" type="button" id="disconnect-github">${e(t("Disconnect"))}</button></div>
          <p class="subtle-note">${e(t("Disconnecting ends this CyberCheck session and keeps your history. Revoke installation access in GitHub settings."))}</p>`
        : configuration.github_enabled ? `<p>${e(t("Sign in and authorize only the repositories you want to analyze."))}</p>${button(t('Connect GitHub'), service.loginUrl)}`
        : notice(t('Server configuration required'), t('The CyberCheck administrator needs to configure GitHub access.'))}
      ${live ? `<div class="form-actions"><button class="text-button" type="button" data-action="retry">${e(t("Refresh connection"))}</button>${button(t('Use an example repository'), demoUrl, 'secondary')}</div>` : ''}
      <p id="integration-action-error" class="form-error" role="alert"></p>
    </div></section>`;
}
document.addEventListener('submit', event => {
  if (event.target.id !== 'integration-selection') return;
  event.preventDefault();
  state.installation = Number(event.target.elements.installation_id.value);
  service.selectInstallation(state.installation);
  state.selectedRepository = null;
  location.hash = '#repositories';
});
document.addEventListener('click', async event => {
  const target = event.target.closest('#disconnect-github');
  if (!target || target.disabled) return;
  target.disabled = true;
  try { await service.logout(); location.replace('/app/'); }
  catch (error) { const node = document.querySelector('#integration-action-error'); if (node) node.textContent = t(error.message); }
  finally { target.disabled = false; }
});
state.priority = route()[2] === 'urgent' ? 'urgent' : 'all';
render();
