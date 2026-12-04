"""Package only the extension source; refuse missing manifest dependencies."""
from pathlib import Path
import json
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
output = Path("/tmp/LovableXPro-merged.zip")
with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
    for path in sorted(SOURCE.rglob("*")):
        if not path.is_file() or any(part in [".git", "node_modules", "__pycache__", ".DS_Store"] for part in path.parts):
            continue
        archive.write(path, path.relative_to(SOURCE).as_posix())
print(output)