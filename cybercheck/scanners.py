import json
import os
import re
import signal
import subprocess
import sys
from collections import Counter
from pathlib import Path

from packaging.requirements import InvalidRequirement, Requirement
from packaging.utils import canonicalize_name
from packaging.version import InvalidVersion, Version

from .config import Settings


PRIORITIES = {"critical": 0, "high": 1, "medium": 2, "low": 3, "review": 4}
PYTHON_DEPENDENCY_FILES = {"uv.lock", "poetry.lock", "requirements.txt"}
NPM_LOCKFILES = {"package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock"}
BANDIT_RULES = {
    "B102": ("unsafe_execution", "Use of exec", "Avoid executing text as code; use specific operations and validate input."),
    "B201": ("insecure_configuration", "Flask debug mode enabled", "Disable debug mode in production."),
    "B301": ("unsafe_deserialization", "Potentially unsafe object deserialization",
             "Check whether serialized data can be changed by an untrusted party. Avoid pickle and object-restoring "
             "wrappers for untrusted data; prefer plain JSON with schema validation."),
    "B302": ("unsafe_deserialization", "Deserialization with marshal",
             "Do not deserialize untrusted data with marshal. Use a data-only format and validate its structure."),
    "B307": ("unsafe_execution", "Use of eval", "Use a parser for the expected format without executing arbitrary code."),
    "B324": ("insecure_configuration", "Weak hash function in a security context",
             "Choose a hash appropriate for the security purpose. Use a password-hashing function for passwords, "
             "or a modern digest such as SHA-256 for cryptographic integrity checks."),
    "B501": ("insecure_configuration", "Certificate validation disabled", "Enable certificate verification and configure a trusted certificate authority."),
    "B502": ("insecure_configuration", "SSL or TLS protocol requires review",
             "Use an SSL context with secure defaults and set the minimum protocol version to TLS 1.2 or later."),
    "B506": ("unsafe_deserialization", "Potentially unsafe YAML loading", "Use a safe loader for the library and validate the input structure."),
    "B507": ("insecure_configuration", "SSH policy accepts unknown host keys",
             "Load trusted host keys and reject unknown hosts. Verify new or rotated host keys through a trusted channel."),
    "B602": ("command_injection", "Subprocess started with a shell",
             "Replace shell command construction with an argument list and shell=False. Use a fixed executable "
             "and validate arguments, including options accepted by that executable."),
    "B603": ("command_injection", "Subprocess arguments requiring review",
             "This call does not use a shell. Review control of the executable, arguments, and executable-specific "
             "options. A fixed executable with validated arguments may be acceptable; the call alone does not prove injection."),
    "B604": ("command_injection", "Shell option on a function requiring review",
             "Inspect the called function to confirm what shell=True does. If it invokes a shell, use separate "
             "arguments without shell interpretation and validate untrusted inputs."),
    "B605": ("command_injection", "Process started through a shell",
             "Avoid passing constructed commands to shell-based APIs. Prefer an argument list without a shell, "
             "a fixed executable, and validated arguments."),
    "B606": ("command_injection", "Process execution without a shell requiring review",
             "This API does not inherently invoke a shell. Review control of the executable path and arguments; "
             "a trusted fixed executable with validated arguments may be acceptable."),
    "B607": ("command_injection", "Executable resolved through a partial path",
             "Use the trusted absolute path of the intended executable and review directory permissions. "
             "A partial path can select another executable through the process search path."),
    "B608": ("sql_injection", "Dynamically constructed SQL query",
             "Check whether untrusted values reach the constructed SQL. Bind values with database query parameters. "
             "For dynamic table or column names, use a fixed allowlist; value parameters do not bind identifiers."),
}


SEMGREP_FRAMEWORK_RULES = {
    "flask-session-cookie-secure-disabled": (
        "Flask", "SESSION_COOKIE_SECURE", False, "Flask session cookie can be sent over HTTP",
        "Verify the effective production configuration. Set SESSION_COOKIE_SECURE to True for sessions served over HTTPS.",
    ),
    "flask-session-cookie-httponly-disabled": (
        "Flask", "SESSION_COOKIE_HTTPONLY", False, "Flask session cookie is readable by scripts",
        "Verify the effective production configuration. Keep SESSION_COOKIE_HTTPONLY enabled to prevent scripts from reading the session cookie.",
    ),
    "express-session-cookie-secure-disabled": (
        "Express", "cookie.secure", False, "Express session cookie can be sent over HTTP",
        "Enable cookie.secure in production over HTTPS. If TLS terminates at a reverse proxy, verify that Express recognizes HTTPS through the trusted proxy.",
    ),
    "express-session-cookie-httponly-disabled": (
        "Express", "cookie.httpOnly", False, "Express session cookie is readable by scripts",
        "Keep cookie.httpOnly enabled so browser scripts cannot read the session cookie.",
    ),
    "express-cors-credentials-any-origin": (
        "Express", "CORS", "origin: true, credentials: true", "Express CORS allows credentials from any origin",
        "Allow only trusted browser origins on routes that require credentials. Enable credentials only where needed.",
    ),
    "express-error-stack-in-response": (
        "Express", "error response", "Stack trace sent in the HTTP response", "Express sends an internal error stack to clients",
        "Return a generic error message to clients and keep the stack trace in server-side logs.",
    ),
}
SEMGREP_NODE_RULES = {
    "node-tls-env-verification-disabled": (
        "NODE_TLS_REJECT_UNAUTHORIZED", "0", "Node.js TLS certificate verification disabled for the process",
        "Remove the setting that disables verification. Configure a trusted certificate authority for private services.",
    ),
    "node-https-verification-disabled": (
        "rejectUnauthorized", False, "Node.js HTTPS client certificate verification disabled",
        "Keep certificate verification enabled. Configure a trusted certificate authority for private services.",
    ),
}
SEMGREP_SOURCE_LANGUAGES = {
    ".py": "Python", ".js": "JavaScript", ".cjs": "JavaScript", ".mjs": "JavaScript", ".jsx": "JavaScript",
    ".ts": "TypeScript", ".tsx": "TypeScript",
}


class ScannerError(Exception):
    pass


def safe_path(value, source: Path):
    path = Path(value)
    if path.is_absolute():
        path = path.relative_to(source)
    if ".." in path.parts:
        raise ValueError("Finding path is outside the repository")
    return str(path)[:500]


def finding(tool, rule, category, title, path, line, severity, confidence, recommendation, evidence):
    # Omit code and match snippets: raw output may contain undetected secrets.
    priority = severity if severity in PRIORITIES and confidence != "low" else "review"
    return {"tool": tool, "rule_id": rule, "category": category, "title": title,
            "path": path, "line": line, "severity": severity, "priority": priority,
            "confidence": confidence, "status": "potential",
            "priority_reason": (f"Reported severity: {severity}; confidence: {confidence}. "
                                "Exposure in the environment has not been confirmed."),
            "recommendation": recommendation, "evidence": evidence}


def parse_bandit(data, source):
    if not isinstance(data, dict) or not isinstance(data.get("results"), list):
        raise ValueError("Invalid Bandit output format")
    results = []
    for row in data["results"]:
        rule = row["test_id"]
        if rule not in BANDIT_RULES:
            continue
        category, title, recommendation = BANDIT_RULES[rule]
        item = finding(
            "bandit", rule, category, title, safe_path(row["filename"], source),
            row.get("line_number"), row["issue_severity"].lower(), row["issue_confidence"].lower(),
            recommendation, {"rule": rule, "cwe": (row.get("issue_cwe") or {}).get("id")},
        )
        item["priority_reason"] += " This pattern-based check does not track data flow or establish input trust."
        results.append(item)
    return results


def parse_semgrep(data, source):
    if not isinstance(data, dict) or not isinstance(data.get("results"), list):
        raise ValueError("Invalid Semgrep output format")
    results = []
    for row in data["results"]:
        rule = row["check_id"]
        if rule in SEMGREP_FRAMEWORK_RULES:
            framework, setting, observed, title, recommendation = SEMGREP_FRAMEWORK_RULES[rule]
            evidence = {"framework": framework, "setting": setting, "observed": observed}
        else:
            setting, observed, title, recommendation = SEMGREP_NODE_RULES[rule]
            evidence = {"runtime": "Node.js", "setting": setting, "observed": observed}
        path = Path(row["path"])
        line = row["start"]["line"]
        if not path.is_absolute() or type(line) is not int or line < 1:
            raise ValueError("Invalid Semgrep finding location")
        results.append(finding(
            "semgrep", rule, "insecure_configuration", title, safe_path(path, source.resolve()),
            line, "medium", "medium", recommendation, evidence,
        ))
    return results


def parse_betterleaks(data, source):
    if data is None:
        data = []
    if not isinstance(data, list):
        raise ValueError("Invalid Betterleaks 1.x output format")
    results = []
    for row in data:
        # Never store Secret, Match, captures, source lines, or scanner messages.
        rule = row["RuleID"]
        if not re.fullmatch(r"[\w.-]{1,150}", rule):
            raise ValueError("Invalid rule identifier")
        results.append(finding(
            "betterleaks", rule, "exposed_secret", "Potentially exposed credential",
            safe_path(row["File"], source), row.get("StartLine"), "unknown", "unknown",
            "Confirm exposure. If this is a real credential, revoke or rotate it and remove it from the code. "
            "The credential was not tested against its provider.",
            {"rule": rule, "secret": "[REDACTED]", "validated": False},
        ))
    return results


def osv_severity(advisory):
    severity = str((advisory.get("database_specific") or {}).get("severity", "unknown")).lower()
    return severity if severity in PRIORITIES else "unknown"


def parse_osv(data, source):
    if not isinstance(data, dict) or not isinstance(data.get("results"), list):
        raise ValueError("Invalid OSV-Scanner output format")
    results = []
    for group in data["results"]:
        path = safe_path(group["source"]["path"], source)
        for package in group.get("packages", []):
            info = package["package"]
            remaining = {advisory["id"]: advisory for advisory in package.get("vulnerabilities", [])}
            advisory_groups = []
            # OSV identifies equivalent advisories for this exact package and version.
            for equivalent in package.get("groups") or []:
                matches = [remaining.pop(identity) for identity in equivalent["ids"] if identity in remaining]
                if matches:
                    advisory_groups.append(matches)
            advisory_groups.extend([advisory] for advisory in remaining.values())
            for advisories in advisory_groups:
                primary = min(advisories, key=lambda advisory: (
                    PRIORITIES.get(osv_severity(advisory), len(PRIORITIES)), advisory["id"],
                ))
                fixed = sorted({event["fixed"] for advisory in advisories for affected in advisory.get("affected", [])
                                if affected.get("package", info).get("name") == info["name"]
                                and affected.get("package", info).get("ecosystem") == info["ecosystem"]
                                for span in affected.get("ranges", []) for event in span.get("events", [])
                                if "fixed" in event})
                identity = primary["id"]
                evidence = {"package": info["name"], "version": info["version"], "ecosystem": info["ecosystem"],
                            "advisory": identity, "fixed_versions": fixed,
                            "url": "https://osv.dev/vulnerability/" + identity}
                if len(advisories) > 1:
                    evidence["advisory_ids"] = sorted(advisory["id"] for advisory in advisories)
                results.append(finding(
                    "osv-scanner", identity, "vulnerable_dependency", f"Affected dependency: {info['name']}",
                    path, None, osv_severity(primary), "version_match",
                    "Evaluate a compatible fixed version, update the lockfile, and test the project. "
                    "A version match does not establish exploitability.",
                    evidence,
                ))
    return results


def pinned_requirements(path):
    """Read exact PyPI pins without resolving, installing, or following includes."""
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    pinned = set()
    incomplete = False
    for line in re.sub(r"\\\r?\n", "", text).splitlines():
        line = re.split(r"\s+#|\s+--hash(?:=|\s)", line.strip(), maxsplit=1)[0].strip()
        if not line or line.startswith("#"):
            continue
        try:
            requirement = Requirement(line)
            specifiers = list(requirement.specifier)
            if requirement.url or len(specifiers) != 1 or specifiers[0].operator != "==":
                incomplete = True
                continue
            pinned.add((canonicalize_name(requirement.name), Version(specifiers[0].version)))
        except (InvalidRequirement, InvalidVersion):
            incomplete = True
    return pinned, incomplete


def dependency_sources(source):
    files = {path.relative_to(source) for path in source.rglob("*")
             if path.name in PYTHON_DEPENDENCY_FILES | NPM_LOCKFILES | {"package.json"} and path.is_file()}
    lockfiles = {path for path in files if path.name in NPM_LOCKFILES}
    locked_projects = {path.parent for path in lockfiles}

    def read_manifest(path):
        try:
            data = json.loads((source / path).read_text(encoding="utf-8-sig"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError, RecursionError):
            return {}

    for lockfile in sorted(lockfiles):
        if lockfile.name not in {"package-lock.json", "npm-shrinkwrap.json"}:
            continue
        entries = read_manifest(lockfile).get("packages")
        if isinstance(entries, dict):
            # npm workspaces are recorded under relative package paths in the root lockfile.
            locked_projects.update(lockfile.parent / entry for entry in map(Path, entries)
                                   if not entry.is_absolute() and not {"..", "node_modules"}.intersection(entry.parts))

    fields = ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies")
    missing_locks = set()
    for path in files:
        if path.name != "package.json" or path.parent in locked_projects or "node_modules" in path.parts:
            continue
        manifest = read_manifest(path)
        if any(manifest.get(field) for field in fields):
            missing_locks.add(path)
    manifests = {path for path in files if path.name in PYTHON_DEPENDENCY_FILES | {"package-lock.json"}}
    return manifests, missing_locks


def osv_coverage(data, source, manifests, missing_locks):
    """Describe coverage and exclude guessed Python versions from findings."""
    if not isinstance(data, dict) or not isinstance(data.get("results"), list):
        raise ValueError("Invalid OSV-Scanner output format")
    inspected = set()
    incomplete = set(manifests)
    counts = Counter()
    for group in data["results"]:
        path = Path(group["source"]["path"])
        path = path.relative_to(source.resolve()) if path.is_absolute() else path
        if ".." in path.parts:
            raise ValueError("OSV source path is outside the repository")
        packages = group["packages"]
        if not isinstance(packages, list):
            raise ValueError("Invalid OSV package inventory")
        if path in manifests and path.name in PYTHON_DEPENDENCY_FILES:
            incomplete.discard(path)
            pinned = None
            if path.name == "requirements.txt":
                pinned, unresolved = pinned_requirements(source / path)
                if unresolved:
                    incomplete.add(path)
            confirmed, matched = [], set()
            for package in packages:
                info = package["package"]
                try:
                    version = Version(info.get("version") or "")
                except InvalidVersion:
                    incomplete.add(path)
                    continue
                identity = (canonicalize_name(info["name"]), version)
                if info.get("ecosystem") == "PyPI" and (pinned is None or identity in pinned):
                    confirmed.append(package)
                    matched.add(identity)
                else:
                    incomplete.add(path)
            if not confirmed or (pinned is not None and pinned - matched):
                incomplete.add(path)
            group["packages"] = packages = confirmed
        if path.name == "package-lock.json" and path in manifests:
            confirmed = [item for item in packages if item["package"].get("ecosystem") == "npm"
                         and item["package"].get("version")]
            if confirmed and len(confirmed) == len(packages):
                incomplete.discard(path)
            group["packages"] = packages = confirmed
        if path in missing_locks:
            group["packages"] = packages = [item for item in packages if item["package"].get("ecosystem") != "npm"]
        if packages:
            inspected.add(path)
            counts.update(item["package"].get("ecosystem") for item in packages)

    def examples(paths):
        names = [str(path)[:160] for path in sorted(paths)[:4]]
        return ", ".join(names) + (f" and {len(paths) - 4} more" if len(paths) > 4 else "")

    check = {}
    if inspected:
        check["note"] = f"Package versions checked: {counts.total()}. Files read: {examples(inspected)}."
        if counts["npm"]:
            check["note"] += f" npm versions checked: {counts['npm']}."
            if counts["PyPI"]:
                check["note"] += f" PyPI versions checked: {counts['PyPI']}."
    messages = []
    if incomplete:
        messages.append(f"Coverage incomplete for: {examples(incomplete)}. Supply a readable lockfile or exact package versions.")
    if missing_locks:
        messages.append(f"Missing a dependency lockfile for: {examples(missing_locks)}. Commit a lockfile such as package-lock.json.")
    if messages:
        check.update(status="partial" if inspected else "skipped", error=" ".join(messages))
    return check


def child_limits():
    import resource
    resource.setrlimit(resource.RLIMIT_FSIZE, (16 * 1024 * 1024,) * 2)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def run_command(command, working: Path, timeout):
    env = {"PATH": os.defpath, "HOME": str(working), "TMPDIR": str(working),
           "LANG": "C.UTF-8", "NO_COLOR": "1", "GOMAXPROCS": "2"}
    # Scanners do not inherit tokens, PYTHONPATH, or provider configuration.
    with (working / "stdout").open("wb") as out, (working / "stderr").open("wb") as err:
        try:
            process = subprocess.Popen(command, cwd=working, env=env, stdin=subprocess.DEVNULL,
                                       stdout=out, stderr=err, start_new_session=True,
                                       preexec_fn=child_limits if sys.platform == "linux" else None)
        except FileNotFoundError as exc:
            raise ScannerError("Executable is not installed or its path is incorrect.") from exc
        try:
            code = process.wait(timeout=timeout)
        except subprocess.TimeoutExpired as exc:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
            raise ScannerError("Time limit exceeded; check incomplete.") from exc
    return code, (working / "stdout").read_bytes()


def run_scanners(source: Path, working: Path, settings: Settings, dependency_lookup: bool):
    import shutil
    ini = working / "bandit.ini"
    ini.write_text("[bandit]\n")
    empty = working / "empty-ignore"
    empty.write_text("")
    osv_config = working / "osv-scanner.toml"
    osv_config.write_text("")
    def executable(name):
        located = shutil.which(name)
        return str(Path(located).resolve()) if located else name
    bandit_command = [sys.executable, "-m", "bandit", "-r", str(source), "--ini", str(ini),
                      "--ignore-nosec", "-t", ",".join(BANDIT_RULES), "-f", "json", "-q"]
    commands = [
        ("bandit", bandit_command, [sys.executable, "-m", "bandit", "--version"], parse_bandit, {0, 1}),
        ("osv-scanner", [executable(settings.osv_bin), "scan", "source", "-r", str(source),
                         "--format", "json", "--config", str(osv_config), "--no-resolve", "--no-ignore",
                         "--all-packages",
                         "--no-call-analysis=go", "--no-call-analysis=rust"],
         [executable(settings.osv_bin), "--version"], parse_osv, {0, 1}),
        ("betterleaks", [executable(settings.betterleaks_bin), "dir",
                         str(source), "--report-format", "json", "--report-path", str(working / "secrets.json"),
                         "--redact", "--no-banner", "--gitleaks-ignore-path", str(empty),
                         "--ignore-gitleaks-allow", "--max-archive-depth", "0", "--max-decode-depth", "0",
                         "--validation=false"],
         [executable(settings.betterleaks_bin), "version"],
         parse_betterleaks, {0, 1}),
    ]
    code_targets = [path for path in source.rglob("*") if path.suffix in SEMGREP_SOURCE_LANGUAGES and path.is_file()]
    has_python = any(path.suffix == ".py" for path in code_targets)
    if settings.semgrep_bin:
        semgrep = executable(settings.semgrep_bin)
        rules = Path(__file__).resolve().parent / "rules"
        # Keep registry rules and other YAML files outside the shipped rule set.
        rule_configs = [f"--config={rules / name}" for name in (
            "flask-session-cookie.yaml", "node-tls-verification.yaml",
            "express-session-cookie.yaml", "express-http-configuration.yaml",
        )]
        # Explicit targets keep repository ignore files out of the scan configuration.
        semgrep_targets = sorted(str(path.resolve()) for path in code_targets)
        offline = ["--metrics=off", "--disable-version-check"]
        commands.append(("semgrep", [semgrep, "scan", *offline, "--oss-only", "--jobs=1", "--json",
                                      "--no-rewrite-rule-ids", "--no-git-ignore", "--disable-nosem",
                                      *rule_configs, *semgrep_targets],
                         [semgrep, "scan", *offline, "--version"], parse_semgrep, {0}))
    findings, checks = [], []
    for tool, command, version_command, parser, accepted in commands:
        check = {"tool": tool, "status": "failed", "version": None, "error": None}
        if tool == "bandit" and not has_python:
            check.update(status="not_applicable", note="This repository contains no Python source files.")
            checks.append(check)
            continue
        if tool == "osv-scanner" and not dependency_lookup:
            check.update(status="skipped", error="External dependency lookup was not authorized.")
            checks.append(check)
            continue
        if tool == "semgrep" and not semgrep_targets:
            check.update(status="not_applicable", note="This repository contains no supported Python, JavaScript, or TypeScript files.")
            checks.append(check)
            continue
        try:
            if tool == "osv-scanner":
                manifests, missing_locks = dependency_sources(source)
            code, version = run_command(version_command, working, 15)
            if code != 0:
                raise ScannerError("Could not identify the tool version.")
            text = version.decode(errors="replace")
            match = re.search(r"\b(?:v)?(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)", text)
            if not match:
                raise ScannerError("Tool version was not recognized.")
            check["version"] = match[1]
            if tool == "betterleaks" and not match[1].startswith("1."):
                raise ScannerError("This adapter requires Betterleaks 1.x.")
            code, raw = run_command(command, working, settings.scanner_timeout)
            if tool == "osv-scanner" and code == 128:
                diagnostic = (working / "stderr").read_text(errors="replace")
                if "No package sources found" in diagnostic:
                    check.update(status="skipped", error="No supported dependency file was found. "
                                 "Provide a lockfile or requirements.txt with resolved versions; "
                                 "dependencies were not assessed.")
                    if manifests or missing_locks:
                        check.update(osv_coverage({"results": []}, source, manifests, missing_locks))
                    checks.append(check)
                    continue
            if code not in accepted:
                raise ScannerError("The tool exited with an error; check incomplete.")
            if tool == "betterleaks":
                report = working / "secrets.json"
                raw = report.read_bytes()
            data = json.loads(raw)
            coverage = {}
            if tool == "osv-scanner":
                coverage = osv_coverage(data, source, manifests, missing_locks)
            parsed = parser(data, source)
            check.update(status="completed")
            check.update(coverage)
            if tool == "bandit":
                metrics, errors = data["metrics"], data["errors"]
                if not isinstance(metrics, dict) or not isinstance(errors, list):
                    raise ValueError("Invalid Bandit coverage metadata")
                analyzed = set(metrics) - {"_totals"} - {row["filename"] for row in errors}
                if errors:
                    check.update(status="partial" if analyzed else "failed",
                                 error="Some Python files could not be analyzed." if analyzed else
                                 "No Python files could be analyzed.")
                elif not analyzed:
                    check.update(status="skipped", error="Python source files were present, but Bandit did not assess any of them.")
            if tool == "semgrep":
                scanned, errors = data["paths"]["scanned"], data["errors"]
                if not isinstance(scanned, list) or not isinstance(errors, list):
                    raise ValueError("Invalid Semgrep coverage metadata")
                targets = set(semgrep_targets)
                covered = targets.intersection(scanned)
                selected_counts = Counter(SEMGREP_SOURCE_LANGUAGES[Path(path).suffix] for path in targets)
                covered_counts = Counter(SEMGREP_SOURCE_LANGUAGES[Path(path).suffix] for path in covered)
                coverage = ", ".join(f"{language} {covered_counts[language]}/{selected_counts[language]}"
                                     for language in ("Python", "JavaScript", "TypeScript") if selected_counts[language])
                check["note"] = f"Files read by language: {coverage}."
                if errors or covered != targets:
                    check.update(status="partial" if covered else "failed",
                                 error="Semgrep could not fully assess the selected source files.")
            findings.extend(parsed)
        except ScannerError as exc:
            check["error"] = str(exc)
        except (ValueError, TypeError, KeyError, AttributeError, OSError):
            check["status"] = "failed"
            check["error"] = "Invalid or incomplete output; this tool did not provide a complete assessment."
        checks.append(check)
    if not settings.semgrep_bin and any(path.suffix != ".py" for path in code_targets):
        checks.append({"tool": "semgrep", "status": "skipped", "version": None,
                       "error": "JavaScript or TypeScript files are present. Configure Semgrep to check their code."})
    findings.sort(key=lambda item: (PRIORITIES[item["priority"]], item["category"], item["path"] or ""))
    return findings, checks
