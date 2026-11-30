import json
from pathlib import Path

import pytest

from cybercheck.config import Settings
from cybercheck.scanners import BANDIT_RULES, ScannerError, dependency_sources, osv_coverage, parse_osv, run_command, run_scanners


@pytest.mark.parametrize("message,expected", [
    ("No package sources found, --help for usage information.", "skipped"),
    ("Unexpected scanner error", "failed"),
])
def test_osv_missing_sources_is_distinct_from_other_errors(tmp_path, monkeypatch, message, expected):
    source = tmp_path / "source"
    source.mkdir()
    working = tmp_path / "work"
    working.mkdir()

    def command(args, cwd, timeout):
        (cwd / "stderr").write_text("")
        if args[0] == "test-osv":
            if "--version" in args:
                return 0, b"osv-scanner version: 2.7.1"
            (cwd / "stderr").write_text(message)
            return 128, b""
        if "bandit" in args:
            return (0, b"bandit 1.9.4") if "--version" in args else (0, json.dumps({
                "results": [], "errors": [], "metrics": {"sample.py": {"loc": 1}},
            }).encode())
        raise ScannerError("Tool missing in test")

    monkeypatch.setattr("cybercheck.scanners.run_command", command)
    _, checks = run_scanners(source, working, Settings(api_token="x" * 40, osv_bin="test-osv"), True)
    check = next(c for c in checks if c["tool"] == "osv-scanner")
    assert check["status"] == expected
    if expected == "skipped":
        assert "dependencies were not assessed" in check["error"]


@pytest.mark.parametrize("mixed,expected", [(False, "completed"), (True, "partial")])
def test_osv_reports_lockfile_coverage_and_only_reports_confirmed_versions(tmp_path, monkeypatch, mixed, expected):
    source = tmp_path / "source"
    source.mkdir()
    working = tmp_path / "work"
    working.mkdir()
    requirements = source / "requirements.txt"
    requirements.write_text('Demo_Package[extra]==1.0.0; python_version >= "3.11" \\\n'
                            '    --hash=sha256:0000  # pinned\n' + ('range-only>=1.0\n' if mixed else ''))
    for filename in ("uv.lock", "poetry.lock"):
        (source / filename).touch()
    if mixed:
        (source / "unread").mkdir()
        (source / "unread/poetry.lock").write_text("broken lockfile")

    def package(name):
        return {"package": {"name": name, "ecosystem": "PyPI", "version": "1.0"},
                "vulnerabilities": [{"id": "PYSEC-FIXTURE", "affected": [{
                    "ranges": [{"events": [{"introduced": "0"}, {"fixed": "2.0"}]}],
                }]}]}

    def command(args, cwd, timeout):
        if args[0] != "test-osv":
            raise ScannerError("Other scanners are outside this coverage test")
        if "--version" in args:
            return 0, b"osv-scanner version: 2.7.1"
        assert "--all-packages" in args and "--no-resolve" in args
        results = [{"source": {"path": str(path)}, "packages": [package("demo-package")]}
                   for path in (requirements, source / "uv.lock", source / "poetry.lock")]
        if mixed:
            results[0]["packages"].append(package("range-only"))
        return 1, json.dumps({"results": results}).encode()

    monkeypatch.setattr("cybercheck.scanners.run_command", command)
    findings, checks = run_scanners(source, working, Settings(api_token="x" * 40, osv_bin="test-osv"), True)
    coverage = next(check for check in checks if check["tool"] == "osv-scanner")
    assert coverage["status"] == expected
    assert "Package versions checked: 3" in coverage["note"]
    assert {finding["path"] for finding in findings} == {"requirements.txt", "uv.lock", "poetry.lock"}
    assert all(finding["evidence"]["package"] == "demo-package" and
               finding["evidence"]["fixed_versions"] == ["2.0"] for finding in findings)
    if mixed:
        assert "requirements.txt" in coverage["error"] and "unread/poetry.lock" in coverage["error"]


def test_osv_skips_a_requirements_file_with_no_exact_versions(tmp_path, monkeypatch):
    source = tmp_path / "source"
    source.mkdir()
    working = tmp_path / "work"
    working.mkdir()
    manifest = source / "requirements.txt"
    manifest.write_text("example==1.*\nother @ https://example.test/archive.zip\n-r included.txt\n")

    def command(args, cwd, timeout):
        if args[0] != "test-osv":
            raise ScannerError("Other scanners are outside this coverage test")
        if "--version" in args:
            return 0, b"osv-scanner version: 2.7.1"
        return 1, json.dumps({"results": [{"source": {"path": str(manifest)}, "packages": [{
            "package": {"name": "example", "version": "1", "ecosystem": "PyPI"},
            "vulnerabilities": [{"id": "PYSEC-FIXTURE"}],
        }]}]}).encode()

    monkeypatch.setattr("cybercheck.scanners.run_command", command)
    findings, checks = run_scanners(source, working, Settings(api_token="x" * 40, osv_bin="test-osv"), True)
    assert not findings
    check = next(check for check in checks if check["tool"] == "osv-scanner")
    assert check["status"] == "skipped" and "requirements.txt" in check["error"]
    assert "note" not in check


@pytest.mark.parametrize("lock_state,expected", [("readable", "completed"), ("missing", "skipped"), ("invalid", "skipped")])
def test_osv_npm_findings_and_lockfile_coverage(tmp_path, monkeypatch, lock_state, expected):
    source = tmp_path / "source"
    source.mkdir()
    working = tmp_path / "work"
    working.mkdir()
    (source / "package.json").write_text('{"dependencies": {"sample": "^1.0.0"}}')
    lockfile = source / "package-lock.json"
    if lock_state != "missing":
        lockfile.write_text('{"lockfileVersion":3}' if lock_state == "readable" else '{')

    def command(args, cwd, timeout):
        if args[0] != "test-osv":
            raise ScannerError("Other scanners are outside this coverage test")
        if "--version" in args:
            return 0, b"osv-scanner version: 2.7.1"
        if lock_state != "readable":
            (cwd / "stderr").write_text("No package sources found")
            return 128, b""
        return 1, json.dumps({"results": [{"source": {"path": str(lockfile)}, "packages": [{
            "package": {"name": "sample", "version": "1.0.1", "ecosystem": "npm"},
            "vulnerabilities": [{"id": "GHSA-fixture", "affected": [{
                "ranges": [{"events": [{"introduced": "0"}, {"fixed": "1.0.2"}]}],
            }]}],
        }]}]}).encode()

    monkeypatch.setattr("cybercheck.scanners.run_command", command)
    findings, checks = run_scanners(source, working, Settings(api_token="x" * 40, osv_bin="test-osv"), True)
    coverage = next(check for check in checks if check["tool"] == "osv-scanner")
    assert coverage["status"] == expected
    if lock_state == "readable":
        assert "npm versions checked: 1" in coverage["note"]
        assert findings[0]["path"] == "package-lock.json"
        evidence = findings[0]["evidence"]
        assert (evidence["ecosystem"], evidence["version"], evidence["fixed_versions"]) == ("npm", "1.0.1", ["1.0.2"])
    else:
        assert not findings
        message = "Missing a dependency lockfile for: package.json" if lock_state == "missing" else "Coverage incomplete for: package-lock.json"
        assert message in coverage["error"]


def test_missing_npm_lockfile_distinguishes_workspaces_and_independent_projects(tmp_path):
    (tmp_path / "package-lock.json").write_text(json.dumps({"packages": {"": {}, "packages/member": {}}}))
    for directory in ("packages/member", "packages/independent", "packages/yarn", "node_modules/vendored"):
        path = tmp_path / directory
        path.mkdir(parents=True)
        (path / "package.json").write_text('{"devDependencies": {"sample": "^1.0.0"}}')
    (tmp_path / "packages/yarn/yarn.lock").touch()

    manifests, missing = dependency_sources(tmp_path)

    assert manifests == {Path("package-lock.json")}
    assert missing == {Path("packages/independent/package.json")}


def test_mixed_osv_coverage_preserves_results_when_one_npm_project_has_no_lockfile(tmp_path):
    (tmp_path / "requirements.txt").write_text("python-example==1.0.0\n")
    data = {"results": [
        {"source": {"path": str(tmp_path / filename)}, "packages": [
            {"package": {"name": name, "version": "1.0.0", "ecosystem": ecosystem}},
        ]}
        for filename, name, ecosystem in (("requirements.txt", "python-example", "PyPI"),
                                          ("web/package-lock.json", "npm-example", "npm"),
                                          ("other/package.json", "range-only", "npm"))
    ]}
    coverage = osv_coverage(data, tmp_path, {Path("requirements.txt"), Path("web/package-lock.json")},
                            {Path("other/package.json")})

    assert coverage["status"] == "partial"
    assert "npm versions checked: 1" in coverage["note"] and "PyPI versions checked: 1" in coverage["note"]
    assert "other/package.json" in coverage["error"]
    assert [len(group["packages"]) for group in data["results"]] == [1, 1, 0]


@pytest.fixture
def bandit_scan(tmp_path, monkeypatch):
    source = tmp_path / "source"
    source.mkdir()
    working = tmp_path / "work"
    working.mkdir()

    def command(args, cwd, timeout):
        if "bandit" in args:
            return run_command(args, cwd, timeout)
        raise ScannerError("Other tools are outside this Bandit coverage test")

    monkeypatch.setattr("cybercheck.scanners.run_command", command)

    def scan():
        findings, checks = run_scanners(source, working, Settings(api_token="x" * 40), False)
        return findings, checks[0]

    return source, scan


@pytest.mark.parametrize("rule,category,unsafe,corrected", [
    ("B608", "sql_injection", 'cursor.execute("SELECT * FROM users WHERE name = \'%s\'" % name)',
     'cursor.execute("SELECT * FROM users WHERE name = ?", (name,))'),
    ("B602", "command_injection", 'import subprocess\nsubprocess.run(command, shell=True)',
     'import subprocess\nsubprocess.run(["/usr/bin/printf", "%s", value], shell=False)'),
    ("B307", "unsafe_execution", 'value = eval(text)', 'import json\nvalue = json.loads(text)'),
    ("B102", "unsafe_execution", 'exec(text)', 'value = int(text)'),
    ("B301", "unsafe_deserialization", 'import pickle\nvalue = pickle.loads(data)',
     'import json\nvalue = json.loads(data)'),
    ("B506", "unsafe_deserialization", 'import yaml\nvalue = yaml.load(text)',
     'import yaml\nvalue = yaml.safe_load(text)'),
    ("B201", "insecure_configuration", 'from flask import Flask\napp = Flask(__name__)\napp.run(debug=True)',
     'from flask import Flask\napp = Flask(__name__)\napp.run(debug=False)'),
    ("B501", "insecure_configuration", 'import requests\nrequests.get(url, verify=False)',
     'import requests\nrequests.get(url, verify=True)'),
    ("B324", "insecure_configuration", 'import hashlib\ndigest = hashlib.md5(data, usedforsecurity=True)',
     'import hashlib\ndigest = hashlib.sha256(data)'),
    ("B502", "insecure_configuration", 'import ssl\nssl.wrap_socket(sock, ssl_version=ssl.PROTOCOL_TLSv1)',
     'import ssl\ncontext = ssl.create_default_context()\ncontext.minimum_version = ssl.TLSVersion.TLSv1_2'),
    ("B507", "insecure_configuration", 'import paramiko\nclient = paramiko.SSHClient()\nclient.set_missing_host_key_policy(paramiko.AutoAddPolicy())',
     'import paramiko\nclient = paramiko.SSHClient()\nclient.load_system_host_keys()\nclient.set_missing_host_key_policy(paramiko.RejectPolicy())'),
])
def test_real_bandit_approved_categories_and_corrected_examples(bandit_scan, rule, category, unsafe, corrected):
    source, scan = bandit_scan
    sample = source / "sample.py"
    sample.write_text(unsafe + "  # nosec\n")
    # Repository-supplied suppressions must not control CyberCheck's scan.
    (source / ".bandit").write_text("[bandit]\nexclude = sample.py\nskips = " + rule + "\n")
    findings, check = scan()
    assert check["status"] == "completed" and check["version"]
    issue = next(item for item in findings if item["rule_id"] == rule)
    assert issue["category"] == category and issue["path"] == "sample.py"
    assert issue["line"] > 0 and issue["status"] == "potential"
    assert issue["recommendation"] == BANDIT_RULES[rule][2]
    assert "code" not in issue["evidence"]
    sample.write_text(corrected + "\n")
    findings, check = scan()
    assert check["status"] == "completed"
    assert not any(item["rule_id"] == rule for item in findings)


@pytest.mark.parametrize("files,expected", [
    ({"README.md": "No Python code"}, "not_applicable"),
    ({"empty.py": ""}, "completed"),
    ({"broken.py": "def broken(:\n"}, "failed"),
    ({"broken.py": "def broken(:\n", "valid.py": "eval(text)\n"}, "partial"),
])
def test_real_bandit_distinguishes_missing_failed_and_partial_coverage(bandit_scan, files, expected):
    source, scan = bandit_scan
    for name, content in files.items():
        (source / name).write_text(content)
    findings, check = scan()
    assert check["status"] == expected
    if expected == "not_applicable":
        assert check["note"] and check["error"] is None
    elif expected != "completed":
        assert check["error"]
    assert bool(findings) is ("valid.py" in files)


def test_real_bandit_fixed_command_remains_a_context_review(bandit_scan):
    source, scan = bandit_scan
    (source / "sample.py").write_text('import subprocess\nsubprocess.run(["/usr/bin/printf", "%s", value])\n')
    findings, check = scan()
    assert check["status"] == "completed"
    issue = next(item for item in findings if item["rule_id"] == "B603")
    assert issue["status"] == "potential"
    assert "has not been confirmed" in issue["priority_reason"]
    assert "does not use a shell" in issue["recommendation"]
    assert "does not track data flow" in issue["priority_reason"]


@pytest.mark.parametrize("rule,code", [
    ("B608", 'cursor.execute(f"SELECT * FROM users WHERE name = \'{name}\'")'),
    ("B608", 'query = "SELECT * FROM users WHERE name = \'{}\'".format(name)'),
    ("B301", 'import pickle as storage\nvalue = storage.loads(data)'),
    ("B301", 'from pickle import load as restore\nvalue = restore(stream)'),
    ("B301", 'import pickle\nvalue = pickle.Unpickler(stream).load()'),
    ("B301", 'import pandas as pd\nvalue = pd.read_pickle(path)'),
    ("B301", 'import jsonpickle\nvalue = jsonpickle.decode(text)'),
    ("B302", 'import marshal\nvalue = marshal.loads(data)'),
    ("B302", 'from marshal import load\nvalue = load(stream)'),
    ("B602", 'from subprocess import Popen as launch\nlaunch(command, shell=True)'),
    ("B604", 'launch(command, shell=True)'),
    ("B605", 'import os\nos.system(command)'),
    ("B606", 'import os\nos.execv(executable, arguments)'),
    ("B607", 'import subprocess\nsubprocess.run(["printf", "%s", value])'),
])
def test_real_bandit_variants_and_deserialization_wrappers(bandit_scan, rule, code):
    source, scan = bandit_scan
    (source / "sample.py").write_text(code + "\n")
    findings, check = scan()
    assert check["status"] == "completed"
    item = next(item for item in findings if item["rule_id"] == rule)
    assert item["category"] == BANDIT_RULES[rule][0]
    assert item["recommendation"] == BANDIT_RULES[rule][2]
    assert item["status"] == "potential"
    if rule == "B301":
        assert "object deserialization" in item["title"]
    if rule == "B604":
        assert "Inspect the called function" in item["recommendation"]
    if rule == "B606":
        assert "does not inherently invoke a shell" in item["recommendation"]
    if rule == "B607":
        assert "absolute path" in item["recommendation"]


def test_real_bandit_safe_controls_do_not_trigger_selected_rules(bandit_scan):
    source, scan = bandit_scan
    (source / "sample.py").write_text('''
import ast
import hashlib
import json
import pickle
import requests
import yaml

value = ast.literal_eval(text)
document = json.loads(text)
settings = yaml.safe_load(text)
other_settings = yaml.load(text, Loader=yaml.SafeLoader)
cursor.execute("SELECT * FROM users WHERE name = ?", (name,))
requests.get(url, verify=True)
checksum = hashlib.md5(data, usedforsecurity=False)
example = "eval(text); os.system(command); pickle.loads(data)"
# eval(text) is documentation here, not a call.
''')
    findings, check = scan()
    assert check["status"] == "completed"
    assert findings == []


@pytest.mark.parametrize("rule,code", [
    ("B307", "evaluate = eval\nvalue = evaluate(text)\n"),
    ("B502", "import ssl\ncontext = ssl.SSLContext(ssl.PROTOCOL_TLSv1)\n"),
])
def test_real_bandit_documents_detection_limits(bandit_scan, rule, code):
    source, scan = bandit_scan
    (source / "sample.py").write_text(code)
    findings, check = scan()
    assert check["status"] == "completed"
    assert not any(item["rule_id"] == rule for item in findings)


@pytest.mark.parametrize("tool,invalid", [
    ("bandit", {"results": [None]}),
    ("bandit", {"results": [], "metrics": None, "errors": []}),
    ("bandit", {"results": [], "metrics": {"sample.py": {}}, "errors": [None]}),
    ("osv-scanner", {"results": [None]}),
    ("betterleaks", [None]),
])
def test_malformed_output_fails_one_check_without_discarding_other_tools(tmp_path, monkeypatch, tool, invalid):
    source = tmp_path / "source"
    source.mkdir()
    (source / "sample.py").write_text("value = 1\n")
    valid = {
        "bandit": {"results": [], "errors": [], "metrics": {"sample.py": {"loc": 1}}},
        "osv-scanner": {"results": []},
        "betterleaks": [],
    }

    def command(args, cwd, timeout):
        current = "bandit" if "bandit" in args else Path(args[0]).name
        if "--version" in args or "version" in args:
            return 0, b"2.7.1" if current == "osv-scanner" else b"1.9.4"
        raw = json.dumps(invalid if current == tool else valid[current]).encode()
        if current == "betterleaks":
            (cwd / "secrets.json").write_bytes(raw)
        return 0, raw

    monkeypatch.setattr("cybercheck.scanners.run_command", command)
    _, checks = run_scanners(source, tmp_path, Settings(api_token="x" * 40), True)
    assert len(checks) == 3
    for check in checks:
        assert check["status"] == ("failed" if check["tool"] == tool else "completed")
def test_osv_groups_equivalent_advisories_and_preserves_independent_findings(tmp_path):
    data = {"results": [{"source": {"path": str(tmp_path / "requirements.txt")}, "packages": [{
        "package": {"name": "sample", "version": "1.1", "ecosystem": "PyPI"},
        "groups": [{"ids": ["PYSEC-example", "GHSA-example"]}],
        "vulnerabilities": [
            {"id": "PYSEC-example", "affected": [{"ranges": [{"events": [{"fixed": "1.2"}]}]}]},
            {"id": "GHSA-example", "database_specific": {"severity": "HIGH"}},
            {"id": "GHSA-different", "database_specific": {"severity": "LOW"}},
        ],
    }]}]}

    grouped, independent = parse_osv(data, tmp_path)
    assert (grouped["rule_id"], grouped["priority"], grouped["confidence"]) == ("GHSA-example", "high", "version_match")
    assert grouped["evidence"]["advisory_ids"] == ["GHSA-example", "PYSEC-example"]
    assert grouped["evidence"]["fixed_versions"] == ["1.2"]
    assert independent["rule_id"] == "GHSA-different"
    assert "advisory_ids" not in independent["evidence"]
