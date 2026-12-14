"""Reproducible, isolated Lovable GG experiment; never modifies LovableXPro."""
import hashlib, json, pathlib, subprocess, sys, zipfile
ROOT = pathlib.Path(__file__).resolve().parent.parent
BASELINE = 'ce51076c7b8c5d9ffcf9b8d66b4bd07e5b419dc513f35df5b954ca833da2c340'
def package(archive, output):
    archive, output = pathlib.Path(archive), pathlib.Path(output)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != BASELINE:
        raise ValueError('Use the inspected lovablegg-patched.zip baseline')
    with zipfile.ZipFile(archive) as z:
        files = {}
        for entry in z.infolist():
            parts = pathlib.PurePosixPath(entry.filename).parts
            if entry.filename.startswith('/') or '..' in parts or '.git' in parts:
                raise ValueError('Unsafe archive entry')
            if not entry.is_dir(): files[entry.filename] = z.read(entry)
    helper = (ROOT / 'experiments/lovablegg/prompt-format.js').read_text()
    hook = (ROOT / 'experiments/lovablegg/page-hook.js').read_text()
    side = files['sidepanel.js'].decode()
    anchor = "_0x42d934('[TS\\x20Native\\x20Send]\\x20spAttachedFiles:'"
    if side.count(anchor) != 1: raise ValueError('Sender anchor changed')
    # Existing native body is const: update in place using the clean user text.
    side = side.replace(anchor, "if(!_0x15b713)Object.assign(_0x5976e0,globalThis.LovableGGPromptExperiment.format(_0x5976e0,_0x3397e7));" + anchor, 1)
    # This is the actual private-service send. Include complete metadata as rawBody,
    # but do not claim the server honors it or change its endpoint/auth/license flow.
    needle = "'body':JSON['stringify'](_0x3f8d1f)"
    if side.count(needle) != 1: raise ValueError('Proxy sender changed')
    replacement = "'body':JSON['stringify'](Object.assign({},globalThis.LovableGGPromptExperiment.format(_0x3f8d1f),{rawBody:_0x15b713?_0x5976e0:globalThis.LovableGGPromptExperiment.format(_0x5976e0)}))"
    side = side.replace(needle, replacement, 1)
    files['sidepanel.js'] = side.encode()
    html = files['sidepanel.html'].decode()
    html = html.replace('<script src="sidepanel.js"></script>', '<script src="prompt-format.js"></script>\n  <script src="sidepanel.js"></script>')
    files['sidepanel.html'] = html.encode()
    manifest = json.loads(files['manifest.json'])
    manifest['version'] = '7.6.5'
    manifest['name'] = 'LovableGG Workspace Experiment'
    for group in manifest['web_accessible_resources']:
        if 'sidepanel.js' in group['resources']: group['resources'].append('prompt-format.js')
    files['manifest.json'] = (json.dumps(manifest, indent=2)+'\n').encode()
    files['EXPERIMENT.txt'] = b'''Experimental clean Build requests (intent edit). The exact vendor fake-error wrapper and earlier directive are removed, without altering user code fences. Empty selection avoids fabricated root targets; no error or build-event IDs are invented. Attachments, token discovery, UI labels, license and private-service routing are retained. Explicit Chat/Plan is unchanged. The private server may ignore rawBody or reconstruct its own payload; full agent execution and moderation outcomes are unverified. Billing suppression, credit tampering and full request/response logging remain excluded. Unzip and load unpacked via chrome://extensions; disable other versions while testing. Developer helpers are readable; supplied vendor code remains obfuscated. Protected compacts only added helpers.\n'''
    output.mkdir(parents=True, exist_ok=True)
    for edition in ['developer', 'protected']:
        current = dict(files)
        helpers = helper + '\n' + hook
        if edition == 'protected':
            # No eval, runtime decoders or broader vendor changes.
            helpers = subprocess.check_output(['bun','-e', "import {protect} from './scripts/protect-extension.mjs';let s=await Bun.stdin.text();console.log(protect(s,'gg-helper.js'));"],input=helpers.encode(),cwd=ROOT).decode()
            compact = subprocess.check_output(['bun','-e', "import {protect} from './scripts/protect-extension.mjs';let s=await Bun.stdin.text();console.log(protect(s,'gg-helper.js'));"],input=helper.encode(),cwd=ROOT)
        else: compact = helper.encode()
        current['pageHook.js'] = helpers.encode()
        current['prompt-format.js'] = compact
        path = output / f'lovablegg-workspace-experiment-7.6.5-{edition}.zip'
        with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as z:
            for name, content in sorted(current.items()): z.writestr(name,content)
        print(path)
if __name__ == '__main__': package(sys.argv[1],sys.argv[2])
