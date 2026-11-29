import json
import socket
import sys
import zipfile
from pathlib import Path

import pytest

from cybercheck.config import Settings
from cybercheck.scanners import run_command
from cybercheck.schemas import AnalysisReport
from cybercheck.store import Store
from cybercheck.worker import process, run


def test_worker_restart_fails_interrupted_job_and_processes_queued_job(tmp_path, monkeypatch):
    settings = Settings(api_token="x" * 40, data_dir=tmp_path)
    store = Store(tmp_path)
    interrupted, _ = store.create(123, "team/project", "a" * 40, "main", False)
    assert store.claim()["id"] == interrupted["id"]
    queued, _ = store.create_web("https://example.com/")

    stale_directory = tmp_path / "analysis-interrupted"
    stale_directory.mkdir()
    (stale_directory / "stdout").write_text("synthetic scanner output")

    def analyze(url, *, authorization_confirmed):
        assert url == queued["target_url"]
        assert authorization_confirmed
        assert not stale_directory.exists()
        return {"status": "completed", "findings": [], "checks": [], "requests": [], "limitations": []}

    monkeypatch.setattr("cybercheck.worker.analyze_web", analyze)
    run(settings, once=True)

    report = store.get(interrupted["id"])
    assert report["status"] == "failed"
    assert report["finished_at"]
    assert report["error"] == "Worker interrupted. Request a new analysis."
    assert store.get(queued["id"])["status"] == "completed"
    assert not stale_directory.exists()


def test_worker_revalidates_web_destination_without_github_access(tmp_path, monkeypatch):
    settings = Settings(api_token="x" * 40, data_dir=tmp_path)
    store = Store(tmp_path)
    job, _ = store.create_web("https://example.com/")
    monkeypatch.setattr("cybercheck.web.socket.getaddrinfo", lambda *a, **kw: [
        (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("127.0.0.1", 443))])

    def no_connection(*args, **kwargs):
        raise AssertionError("Blocked destinations must not be contacted")
    monkeypatch.setattr("cybercheck.web.socket.create_connection", no_connection)
    run(settings, once=True)
    report = store.get(job["id"])
    assert report["status"] == "failed"
    assert "destinations are blocked" in report["error"]
    assert report["checks"][0]["status"] == "failed"
    assert report["requests"] == [] and report["limitations"]
    assert report["started_at"] and report["finished_at"]


def test_unexpected_web_failure_does_not_leak_exception_or_stop_next_job(tmp_path, monkeypatch):
    settings = Settings(api_token="x" * 40, data_dir=tmp_path)
    store = Store(tmp_path)
    first, _ = store.create_web("https://example.com/first")
    second, _ = store.create_web("https://example.com/second")

    def analyze(url, **kwargs):
        if url.endswith("first"):
            raise RuntimeError("synthetic-sensitive-exception")
        return {"status": "completed", "findings": [], "checks": [], "requests": [], "limitations": []}
    monkeypatch.setattr("cybercheck.worker.analyze_web", analyze)
    process(store.claim(), store, None, settings)
    assert "synthetic-sensitive" not in store.get(first["id"])["error"]
    assert store.get(first["id"])["status"] == "failed"
    process(store.claim(), store, None, settings)
    assert store.get(second["id"])["status"] == "completed"


@pytest.mark.parametrize("failure, expected_error", [
    ("invalid_output", "Invalid or incomplete output; this tool did not provide a complete assessment."),
    ("timeout", "Time limit exceeded; check incomplete."),
])
def test_repository_worker_preserves_other_checks_when_dependency_scan_fails(
    tmp_path, monkeypatch, failure, expected_error,
):
    class Repository:
        def download(self, analysis, destination):
            assert analysis["commit_sha"] == "a" * 40
            with zipfile.ZipFile(destination, "w") as archive:
                archive.writestr("project/app.py", 'eval("synthetic-private-source")  # nosec\n')

    def command(args, cwd, timeout):
        if "bandit" in args:
            return run_command(args, cwd, timeout)
        tool = Path(args[0]).name
        if "--version" in args or "version" in args:
            return 0, b"2.7.1" if tool == "osv-scanner" else b"1.10.1"
        if tool == "betterleaks":
            (cwd / "secrets.json").write_text("[]")
            return 0, b""
        assert tool == "osv-scanner"
        if failure == "timeout":
            return run_command([sys.executable, "-c", "import time; time.sleep(30)"], cwd, 0.05)
        return 0, b'{"results": [null]}'

    monkeypatch.setattr("cybercheck.scanners.run_command", command)
    settings = Settings(api_token="x" * 40, data_dir=tmp_path)
    store = Store(tmp_path)
    job, _ = store.create(123, "team/project", "a" * 40, "main", True)
    process(store.claim(), store, Repository(), settings)
    report = store.get(job["id"])
    assert report["status"] == "partial"
    assert report["commit_sha"] == "a" * 40
    assert report["started_at"] and report["finished_at"]
    assert any(item["rule_id"] == "B307" for item in report["findings"])
    assert {check["tool"]: check["status"] for check in report["checks"]} == {
        "bandit": "completed", "osv-scanner": "failed", "betterleaks": "completed",
    }
    dependency_check = next(check for check in report["checks"] if check["tool"] == "osv-scanner")
    assert dependency_check["error"] == expected_error
    assert "synthetic-private-source" not in json.dumps(report)
    assert any("without full data-flow analysis" in item for item in report["limitations"])
    assert any("Assignment aliases" in item for item in report["limitations"])
    assert any("SSLContext protocol settings" in item for item in report["limitations"])
    assert not list(tmp_path.glob("analysis-*"))


@pytest.mark.parametrize("missing_file", [False, True])
def test_repository_report_includes_flask_and_node_findings_and_coverage(tmp_path, monkeypatch, missing_file):
    class Repository:
        def download(self, analysis, destination):
            with zipfile.ZipFile(destination, "w") as archive:
                archive.writestr("project/app.py", "from flask import Flask\n")
                archive.writestr("project/client.js", "// JavaScript fixture\n")
                archive.writestr("project/client.ts", "// TypeScript fixture\n")
                archive.writestr("project/settings.py", "\n")
                archive.writestr("project/.semgrepignore", "*.py\n")

    def command(args, cwd, timeout):
        if "bandit" in args:
            return run_command(args, cwd, timeout)
        tool = Path(args[0]).name
        if "--version" in args or "version" in args:
            return 0, {"osv-scanner": b"2.7.1", "betterleaks": b"1.10.1", "semgrep": b"1.187.0"}[tool]
        if tool == "betterleaks":
            (cwd / "secrets.json").write_text("[]")
            return 0, b""
        if tool == "osv-scanner":
            return 0, b'{"results": []}'
        assert {"--metrics=off", "--disable-version-check", "--oss-only", "--disable-nosem"} <= set(args)
        assert "--config" not in args
        rules = [Path(arg.removeprefix("--config=")) for arg in args if arg.startswith("--config=")]
        rules_dir = Path(__file__).resolve().parents[1] / "cybercheck" / "rules"
        assert all(path.is_file() and path.parent == rules_dir for path in rules)
        assert {path.name for path in rules} == {
            "flask-session-cookie.yaml", "node-tls-verification.yaml", "express-session-cookie.yaml",
            "express-http-configuration.yaml",
        }
        app, javascript, typescript, settings = args[-4:]
        assert [Path(path).name for path in (app, javascript, typescript, settings)] == [
            "app.py", "client.js", "client.ts", "settings.py",
        ]
        return 0, json.dumps({
            "paths": {"scanned": [app, javascript] if missing_file else [app, javascript, typescript, settings]},
            "errors": [],
            "results": [
                {"check_id": "flask-session-cookie-secure-disabled", "path": app,
                 "start": {"line": 1}, "extra": {"lines": "synthetic-private-source"}},
                {"check_id": "node-tls-env-verification-disabled", "path": javascript, "start": {"line": 2}},
                {"check_id": "express-session-cookie-httponly-disabled", "path": javascript, "start": {"line": 4}},
                {"check_id": "express-cors-credentials-any-origin", "path": javascript, "start": {"line": 6}},
                {"check_id": "express-error-stack-in-response", "path": javascript, "start": {"line": 8},
                 "extra": {"lines": "synthetic-private-source"}},
            ],
        }).encode()

    monkeypatch.setattr("cybercheck.scanners.run_command", command)
    store = Store(tmp_path)
    job, _ = store.create(123, "team/project", "a" * 40, "main", True)
    settings = Settings(api_token="x" * 40, data_dir=tmp_path, semgrep_bin="semgrep")
    process(store.claim(), store, Repository(), settings)
    report = store.get(job["id"])
    assert report["status"] == ("partial" if missing_file else "completed")
    assert report["checks"][-1]["tool"] == "semgrep"
    assert report["checks"][-1]["status"] == report["status"]
    count = "Python 1/2, JavaScript 1/1, TypeScript 0/1" if missing_file else "Python 2/2, JavaScript 1/1, TypeScript 1/1"
    assert count in report["checks"][-1]["note"]
    matches = {item["rule_id"]: item for item in report["findings"] if item["tool"] == "semgrep"}
    assert matches["flask-session-cookie-secure-disabled"]["evidence"] == {
        "framework": "Flask", "setting": "SESSION_COOKIE_SECURE", "observed": False,
    }
    node = matches["node-tls-env-verification-disabled"]
    assert (node["path"], node["line"]) == ("client.js", 2)
    assert node["evidence"] == {
        "runtime": "Node.js", "setting": "NODE_TLS_REJECT_UNAUTHORIZED", "observed": "0",
    }
    express = matches["express-session-cookie-httponly-disabled"]
    assert (express["path"], express["line"]) == ("client.js", 4)
    assert express["evidence"] == {"framework": "Express", "setting": "cookie.httpOnly", "observed": False}
    cors = matches["express-cors-credentials-any-origin"]
    assert (cors["path"], cors["line"]) == ("client.js", 6)
    assert cors["evidence"]["observed"] == "origin: true, credentials: true"
    trace = matches["express-error-stack-in-response"]
    assert (trace["path"], trace["line"]) == ("client.js", 8)
    assert trace["evidence"]["observed"] == "Stack trace sent in the HTTP response"
    assert "synthetic-private-source" not in json.dumps(report)
    assert any("effective settings" in item for item in report["limitations"])


@pytest.mark.parametrize("semgrep_enabled,expected", [(True, "completed"), (False, "partial")])
def test_node_only_report_distinguishes_inapplicable_python_from_missing_semgrep(tmp_path, monkeypatch, semgrep_enabled, expected):
    class Repository:
        def download(self, analysis, destination):
            with zipfile.ZipFile(destination, "w") as archive:
                archive.writestr("project/client.ts", "export const version = 1;\n")
                archive.writestr("project/package-lock.json", '{"lockfileVersion":3}')

    def command(args, cwd, timeout):
        assert "bandit" not in args
        tool = Path(args[0]).name
        if "--version" in args or "version" in args:
            return 0, {"osv-scanner": b"2.7.1", "betterleaks": b"1.10.1", "semgrep": b"1.187.0"}[tool]
        if tool == "betterleaks":
            (cwd / "secrets.json").write_text("[]")
            return 0, b""
        if tool == "osv-scanner":
            return 0, json.dumps({"results": [{
                "source": {"path": str(cwd / "source/package-lock.json")},
                "packages": [{"package": {"name": "example", "version": "1.0.0", "ecosystem": "npm"}}],
            }]}).encode()
        assert semgrep_enabled and tool == "semgrep"
        return 0, json.dumps({"paths": {"scanned": [args[-1]]}, "results": [], "errors": []}).encode()

    monkeypatch.setattr("cybercheck.scanners.run_command", command)
    store = Store(tmp_path)
    job, _ = store.create(123, "team/project", "a" * 40, "main", True)
    settings = Settings(api_token="x" * 40, data_dir=tmp_path, semgrep_bin="semgrep" if semgrep_enabled else "")
    process(store.claim(), store, Repository(), settings)
    report = AnalysisReport(analysis=store.get(job["id"]), groups={}).analysis

    assert report.status == expected
    checks = {check.tool: check for check in report.checks}
    assert checks["bandit"].status == "not_applicable" and checks["bandit"].error is None
    assert checks["osv-scanner"].status == "completed"
    assert checks["semgrep"].status == ("completed" if semgrep_enabled else "skipped")
