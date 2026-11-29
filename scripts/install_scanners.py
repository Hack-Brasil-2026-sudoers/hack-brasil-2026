"""Install official binaries pinned in the lockfile after verifying SHA-256."""
import hashlib
import json
import platform
import tarfile
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen


def install(tool, directory):
    source = urlsplit(tool["url"])
    if (source.scheme != "https" or source.hostname != "github.com"
            or source.port not in (None, 443) or source.username or source.password):
        raise ValueError("Scanner downloads must use an HTTPS GitHub release URL.")
    directory.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory) as tmp:
        download = Path(tmp) / "download"
        checksum = hashlib.sha256()
        total = 0
        # The initial URL is restricted above; downloaded bytes must also match the pinned hash.
        with urlopen(tool["url"], timeout=30) as response, download.open("wb") as output:  # nosec B310
            while chunk := response.read(65536):
                total += len(chunk)
                if total > 150 * 1024 * 1024:
                    raise ValueError("Download exceeds 150 MiB.")
                checksum.update(chunk)
                output.write(chunk)
        if checksum.hexdigest() != tool["sha256"]:
            raise ValueError(f"SHA-256 mismatch: {tool['name']}. Binary was not installed.")
        binary = Path(tmp) / "binary"
        if "archive_member" in tool:
            with tarfile.open(download) as archive:
                member = archive.getmember(tool["archive_member"])
                if not member.isfile() or member.size > 150 * 1024 * 1024:
                    raise ValueError("Invalid binary archive entry.")
                binary.write_bytes(archive.extractfile(member).read())
        else:
            download.rename(binary)
        binary.chmod(0o755)
        binary.replace(directory / tool["name"])


def main():
    if platform.system() != "Linux" or platform.machine() not in ("x86_64", "AMD64"):
        raise SystemExit("The initial installer supports Linux x86_64. Configure executables manually on other systems.")
    root = Path(__file__).resolve().parents[1]
    directory = root / ".tools"
    for tool in json.loads((root / "tools.lock.json").read_text())["tools"]:
        notice = (root / "licenses" / tool["license_file"]).read_bytes()
        install(tool, directory)
        (directory / f"{tool['name']}.LICENSE.txt").write_bytes(notice)
        print(f"{tool['name']} {tool['version']}: SHA-256 verified; license {tool['license']}.")


if __name__ == "__main__":
    main()
