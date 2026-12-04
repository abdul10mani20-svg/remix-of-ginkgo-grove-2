"""Build readable and CSP-safe protected packages from the same source revision."""
from pathlib import Path
import hashlib
import json
import shutil
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "extension"
manifest = json.loads((SOURCE / "manifest.json").read_text())
references = [manifest["background"]["service_worker"], manifest["action"]["default_popup"]]
references.extend(manifest["icons"].values())
for entry in manifest["content_scripts"]:
    references.extend(entry["js"])
for reference in references:
    if not (SOURCE / reference).is_file():
        raise RuntimeError("Missing extension dependency: " + reference)


def files():
    for path in sorted(SOURCE.rglob("*")):
        relative = path.relative_to(SOURCE)
        if not path.is_file() or any(part in [".git", "node_modules", "__pycache__", ".DS_Store", "tests"] for part in relative.parts):
            continue
        if path.suffix not in [".js", ".json", ".html", ".css", ".png", ".jpg", ".jpeg", ".svg", ".woff", ".woff2", ".md"]:
            continue
        yield relative


def package(folder, filename):
    output = Path("/tmp") / filename
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for relative in files():
            archive.write(folder / relative, relative.as_posix())
    with zipfile.ZipFile(output) as archive:
        if archive.testzip() is not None:
            raise RuntimeError("Corrupt archive: " + filename)
        if json.loads(archive.read("manifest.json"))["version"] != manifest["version"]:
            raise RuntimeError("Version mismatch")
        if any(".git" in Path(name).parts or "tests" in Path(name).parts for name in archive.namelist()):
            raise RuntimeError("Non-runtime files in archive")
    shutil.copyfile(output, ROOT / "public" / filename)
    print(filename, "version", manifest["version"], "SHA256", hashlib.sha256(output.read_bytes()).hexdigest())


with tempfile.TemporaryDirectory(prefix="lxp-protected-", dir="/tmp") as temp:
    stage = Path(temp)
    for relative in files():
        target = stage / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(SOURCE / relative, target)
    subprocess.run(["bun", str(ROOT / "scripts/protect-extension.mjs"), str(stage)], cwd=ROOT, check=True)
    package(SOURCE, "LovableXPro-merged.zip")
    package(stage, "LovableXPro-protected.zip")
