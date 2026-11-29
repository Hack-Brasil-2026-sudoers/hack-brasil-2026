# Third-party notices

The [MIT license](LICENSE) covers the CyberCheck prototype's original code. The components below retain their upstream licenses.

Davi Braz provided the CyberCheck logo and confirmed its use in this project. See the [logo kit](demo-front/assets/brand/LEIA-ME.txt).

## Repository analysis

| Component | License and notices |
| --- | --- |
| Bandit | Apache-2.0. Installed as a Python dependency. [Upstream license](https://github.com/PyCQA/bandit/blob/main/LICENSE) |
| OSV-Scanner 2.7.1 | Apache-2.0. The installer keeps the [upstream license](https://github.com/google/osv-scanner/blob/v2.7.1/LICENSE) [alongside the binary](licenses/osv-scanner-2.7.1.txt). |
| Betterleaks 1.10.1 | MIT. The installer keeps the [upstream license and copyright notice](https://github.com/betterleaks/betterleaks/blob/v1.10.1/LICENSE) [alongside the binary](licenses/betterleaks-1.10.1.txt). |
| Semgrep Community Edition 1.187.0 | LGPL-2.1-or-later. Install the [upstream engine](https://github.com/semgrep/semgrep/blob/v1.187.0/LICENSE) separately. CyberCheck invokes it with four explicitly selected [local rule files](cybercheck/rules/) under MIT. The [Semgrep Rules License](https://semgrep.dev/legal/rules-license/) applies separately to the vendor's catalog rules. |

The project history records the introduction of the local [Flask rules](https://github.com/Hack-Brasil-2026-sudoers/hack-brasil-2026/commit/4f65c22) and [Node.js and Express rules](https://github.com/Hack-Brasil-2026-sudoers/hack-brasil-2026/commit/aa4a8e0).

The dependency scanner reports package versions and advisory IDs with links to OSV. Advisory data is governed by the licenses of its [original sources](https://google.github.io/osv.dev/data/).

## Runtime and laboratory

- Python is distributed under [the PSF license and bundled notices](https://docs.python.org/3/license.html). SQLite is [in the public domain](https://sqlite.org/copyright.html).
- Direct Python dependencies are listed in [pyproject.toml](pyproject.toml). FastAPI and PyJWT use MIT. Uvicorn, HTTPX, and python-dotenv use BSD-3-Clause. Cryptography is Apache-2.0 or BSD-3-Clause. Packaging is Apache-2.0 or BSD-2-Clause. The dependency chain also includes certifi under [MPL-2.0](https://github.com/certifi/python-certifi/blob/master/LICENSE).
- The lab pulls upstream images for [ZAP](https://github.com/zaproxy/zaproxy/blob/v2.17.0/LICENSE), [testssl.sh](https://github.com/testssl/testssl.sh/blob/v3.2.5/LICENSE), and [Python on Alpine](https://hub.docker.com/_/python), using [Podman](https://github.com/podman-container-tools/podman/blob/main/LICENSE). See [web-tools.lock.json](web-tools.lock.json) for versions and digests. Each image also contains components governed by its own notices. Review the exact files and source-offer obligations before redistributing any Docker or OCI image that includes these tools.

## Fonts and development tools

- Inter and JetBrains Mono are distributed under SIL OFL 1.1 with their original copyright notices. [Inter in the app](demo-front/assets/fonts/Inter-LICENSE.txt) · [Inter on the presentation site](website/assets/fonts/Inter-LICENSE.txt) · [JetBrains Mono in the app](demo-front/assets/fonts/JetBrainsMono-OFL.txt).
- The GitHub Actions from `actions/*` and the [CodeQL Action](https://github.com/github/codeql-action/blob/main/LICENSE) use MIT. [OpenSSF Scorecard Action](https://github.com/ossf/scorecard-action/blob/fa7117db83c52d787ae5a89f350999701505d78e/LICENSE) and [pip-audit](https://github.com/pypa/pip-audit/blob/main/LICENSE) use Apache-2.0. The CodeQL CLI bundle follows [GitHub's CodeQL usage terms](https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/scan-from-the-command-line/set-up-codeql-cli).
- [pytest](https://github.com/pytest-dev/pytest/blob/main/LICENSE), [pip](https://github.com/pypa/pip/blob/main/LICENSE.txt), and [setuptools](https://github.com/pypa/setuptools/blob/main/LICENSE) use MIT. The optional [Impeccable](https://github.com/pbakaus/impeccable/blob/main/LICENSE) design tooling uses Apache-2.0.

GitHub and Railway are hosted services governed by their own terms. [GitHub](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service) · [Railway](https://railway.com/legal/terms).
