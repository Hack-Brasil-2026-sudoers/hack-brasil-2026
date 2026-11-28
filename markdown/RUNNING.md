# Running CyberCheck

## Run the project

The initial backend requires Python 3.11+ and Linux. The scanner installer supports Linux x86_64.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -e '.[dev]'
.venv/bin/python scripts/install_scanners.py
```

Create a local `.env` using `.env.example`, generate a random API token of at least 32 characters, and configure the GitHub App following [GITHUB.md](GITHUB.md). Set `OSV_SCANNER_BIN` and `BETTERLEAKS_BIN` to the absolute paths of the installed executables in `.tools/`.

Start the API and worker in separate terminals from the repository root:

```bash
.venv/bin/python -m cybercheck api
```

```bash
.venv/bin/python -m cybercheck worker
```

Open `http://127.0.0.1:8000/docs`, select **Authorize**, and enter the local API token. List authorized repositories with `GET /api/repositories`, then request an analysis with `POST /api/analyses`. For example, replace `123` with a returned repository ID:

```json
{
  "repository_id": 123,
  "authorization_confirmed": true,
  "dependency_lookup": false
}
```

Confirm authorization only for projects you own or have written permission to assess. Set `dependency_lookup` to `true` to authorize external dependency metadata queries. Use the returned analysis ID with `GET /api/analyses/{identity}` to check progress and retrieve the report.

By default, the backend uses a single-operator token. Optional [GitHub user login](GITHUB.md#enable-user-login) adds browser sessions, installation selection, user-scoped repository access, and isolated history/deletion. In that mode, Bearer operator authentication is disabled; see the [frontend contract](API.md#github-user-login) for cookies and CSRF. The frontend at `/app/` uses the API; `/app/?demo=1` and the standalone static server keep simulated mode available. See the [consolidation guide](GITHUB-INTEGRATION.md) for migration from the earlier local integration. Keep the backend local. A partial report indicates incomplete coverage; the absence of alerts does not guarantee security.

Repository code checks use Bandit for selected SQL/shell construction, `eval`/`exec`, unsafe deserialization, Flask debug mode, and disabled TLS verification. Tests execute the installed Bandit against vulnerable and corrected examples without executing those examples. Findings remain potential issues: even a fixed executable invoked without a shell can produce a command-review alert that requires context.

All 17 selected Bandit rules are exercised by real-tool tests. These include weak hashes in security contexts (B324), selected calls with SSL or TLS protocol options (B502), and Paramiko policies that accept unknown SSH host keys (B507). B502 detects legacy `ssl.wrap_socket` calls with obsolete protocol options. The same check misses `ssl.SSLContext(ssl.PROTOCOL_TLSv1)` in the tested Bandit version. Safe controls include SHA-256, MD5 explicitly marked for non-security use, and a trusted SSH host-key policy. Bandit also checks for Flask debug mode.

Repository reports record the code-analysis limits in `limitations`. These checks do not perform full data-flow analysis or determine whether input is trusted. A known missed case is `evaluate = eval; evaluate(text)`: an assignment alias can avoid the direct-call rule. Dynamic calls and application-specific vulnerabilities can also be missed. No findings and `completed` must not be presented as proof of safety.

Bandit reports `skipped` when no Python files are found within its scope, `failed` when none of the discovered files can be analyzed, and `partial` when only some files fail. An empty valid Python file is still assessed. Invalid scanner output fails that tool's check while preserving other tools' findings. Repository status also accounts for dependency and secret checks; a successful code check alone does not establish complete coverage.

### Python dependency coverage

With dependency lookup enabled, repository reports list the files read and the number of package versions checked. Python coverage is verified for resolved `uv.lock` and `poetry.lock` files and exact `==` pins in `requirements.txt`. Each dependency finding shows the source file, affected version, advisory, and fixed versions when provided. The scanner reads dependency declarations without installing packages.

An unpinned requirement, a wildcard version, or a file the scanner could not read produces an incomplete coverage note. A version inferred from a `requirements.txt` range does not produce a finding. Verified versions from the same scan still appear in the report. Requirements includes and URL dependencies are outside the exact-pin coverage check.

### npm dependency coverage

Repository reports also cover known vulnerabilities in npm packages with resolved versions in `package-lock.json`. The validated format is npm lockfile version 3. The report shows npm and PyPI counts when both are present and includes the source file, affected version, advisory, and fixed versions for each finding. The scanner reads the lockfile without installing dependencies or running project scripts.

A `package.json` with dependency declarations and no recognized lockfile produces an incomplete coverage message. The check recognizes npm workspace members recorded in a root lockfile. Findings from readable lockfiles remain available when another source is missing or unreadable. Source code analysis continues to focus on Python.

### Optional Flask configuration checks

Install the tested version of Semgrep Community Edition in a separate environment:

```bash
python3 -m venv .tools/semgrep-venv
.tools/semgrep-venv/bin/python -m pip install 'semgrep==1.187.0'
```

Set `SEMGREP_BIN` in `.env` to the absolute path of `.tools/semgrep-venv/bin/semgrep` and restart the worker. New repository reports then include a **Flask configuration** check. Two local rules flag explicit `SESSION_COOKIE_SECURE = False` and `SESSION_COOKIE_HTTPONLY = False` assignments or keyword updates on locally constructed Flask apps. Reports include the setting, file, line, and guidance. Rules run locally with metrics and version checks disabled. Confirm the effective production configuration, which may load overrides or use a different app factory. Leave `SEMGREP_BIN` empty for the standard three checks.

## Analyze an authorized website

The first web mode runs independently of GitHub credentials and the backend. Replace the example URL with a public site you own or have written permission to assess:

```bash
.venv/bin/python -m cybercheck web https://your-authorized-site.example/ --authorization-confirmed
```

The command prints a JSON report with UTC timestamps, observed responses, potential issues, evidence, and suggested actions. Exit codes are `0` for completed checks, `2` for incomplete coverage, and `1` for a failed request/analysis. Invalid input or missing authorization also returns `2`, with an argument error instead of a report. Completion and absence of findings do not guarantee security.

Coverage: certificate verification and negotiated TLS version for HTTPS, unencrypted final HTTP responses, HSTS, CSP presence and `nosniff` on HTML responses, and cookie protection attributes. Findings require context review; there is no security score. Headers are inspected without reading response bodies or retaining raw cookie values.

Only standard HTTP/HTTPS ports and URLs without credentials, queries, or fragments are accepted. Internal/special-use IPs and mixed DNS answers are blocked. Connections use a validated IP while preserving hostname verification. Up to three redirects may stay on the same hostname, with HTTPS downgrades blocked; cookies and credentials are not forwarded. Each connection has a five-second socket timeout; DNS resolution uses the operating system's timeout.

This version does not crawl, log in, submit forms, inject SQL/shell/XSS payloads, enumerate paths, or test all TLS protocols/ciphers. The API provides the same basic checks with persistent history; the operational web-analysis interface is being developed separately.

## ZAP and testssl.sh laboratory

The heavier tools currently run only against a generated local laboratory, using Linux and rootless Podman. Install the official digest-pinned images once:

```bash
.venv/bin/python scripts/install_web_tools.py
```

Then run the tools and view their normalized JSON findings directly in the terminal:

```bash
.venv/bin/python -m cybercheck web-lab --authorization-confirmed
.venv/bin/python -m cybercheck web-lab --authorization-confirmed --profile fixed
```

ZAP performs a depth/child-limited spider and passive analysis; active SQL injection/XSS testing is not enabled. testssl.sh checks TLS protocols, server/certificate defaults, and known TLS weaknesses. Scans may take several minutes; progress goes to stderr and the report to stdout. A warning/failure in tool execution is reported as incomplete coverage, rather than a clean scan.

The runner creates a private internal bridge network, verifies its isolation, and publishes no host ports. Containers have memory/CPU/process limits, no capabilities, and no inherited proxy configuration. The images are pulled beforehand; scans do not have an external network route. There is no arbitrary target URL or production private-address bypass in this command. Raw tool reports and logs exist only in temporary directories and are discarded along with the containers and network after execution.

The `vulnerable` profile deliberately uses weak TLS settings/key strength and missing response protections. `fixed` improves selected headers, cookie attributes, and TLS settings; both use a temporary self-signed certificate, so trust alerts are expected. Neither profile establishes that an application is vulnerability-free. Tool versions, image digests, and licenses are in `web-tools.lock.json`: ZAP uses Apache-2.0 and testssl.sh GPL-2.0. The tools run separately; their source is not copied into CyberCheck.

Both profiles have been exercised with the actual pinned tools. The current testssl.sh image reports an unavailable GOST engine (`engine_problem`); its check therefore remains `partial` even when the process exits with `0`. Remaining alerts, including the laboratory certificate and heuristic application findings, are not suppressed to make the example appear clean.

Tool references: [ZAP Baseline](https://www.zaproxy.org/docs/docker/baseline-scan/) and [testssl.sh](https://github.com/testssl/testssl.sh).

Arbitrary authorized website targets, an egress-enforced scanner proxy, authenticated scans, and active testing remain separate integration work. The existing `web URL` command continues to provide its lightweight public-site checks.

## Development

The standalone [frontend demo](../demo-front/README.md) runs with simulated data and does not need the backend:

```bash
python3 -m http.server 8081 --bind 127.0.0.1 --directory demo-front
```

Open `http://127.0.0.1:8081/` for simulated mode. For the API-backed workspace, use `http://127.0.0.1:8000/app/#integrations`; `/app/?demo=1` also provides simulated mode. The project presentation website is separate in `website/`.

Run tests with `.venv/bin/python -m pytest -q`. See the [developer and LLM guide](IMPLEMENTACAO.md), [workstreams](FRENTES-DE-TRABALHO.md), and [next steps](PROXIMOS-PASSOS.md). The complete proposal is in [PROJETO.md](PROJETO.md), and the presentation website is in [website/](../website/).

Run the website integration tests separately with:

```bash
.venv/bin/python -m pytest tests/test_web_integration.py -q
```

These tests start real HTTP and HTTPS servers bound only to `127.0.0.1` on temporary ports. They serve insecure and corrected pages and verify findings, redirects, cookie redaction, and TLS certificate/hostname checks. Certificates and keys are generated in pytest's temporary directory. Test fixtures alone redirect connections to these servers and trust the temporary CA; production URL validation and internal-address blocking remain unchanged. Servers are stopped automatically, and no external site is contacted. The test environment must permit loopback sockets.

To inspect the example reports, run:

```bash
.venv/bin/python -m pytest tests/test_web_integration.py -k fixed_page -s -q
```

The test prints both JSON reports (`insecure` and `corrected`) in the terminal. `-s` disables pytest's output capture; no report files are written.
