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
    upload_helper = (ROOT / 'experiments/lovablegg/native-upload.js').read_text()
    hook = (ROOT / 'experiments/lovablegg/page-hook.js').read_text()
    side = files['sidepanel.js'].decode()
    anchor = "_0x42d934('[TS\\x20Native\\x20Send]\\x20spAttachedFiles:'"
    if side.count(anchor) != 1: raise ValueError('Sender anchor changed')
    # Existing native body is const: update in place using the clean user text.
    side = side.replace(anchor, "if(!_0x15b713)Object.assign(_0x5976e0,globalThis.LovableGGPromptExperiment.prepareBounce(_0x5976e0,_0x3397e7).dispatch);" + anchor, 1)
    # Upload every attachment through the current Lovable project; never mint local placeholder IDs.
    side, upload_count = __import__('re').subn(
        r'async function _0x2e0098\([^)]*\)\{.*?\}(?=function _0xb0fc9b)',
        'async function _0x2e0098(file){return globalThis.LovableGGNativeUpload.upload(file);}',
        side,
        count=1,
        flags=__import__('re').S,
    )
    if upload_count != 1: raise ValueError('Attachment uploader changed')
    attachment_anchor = "'attachedFiles':[]"
    if side.count(attachment_anchor) != 1: raise ValueError('Attachment payload anchor changed')
    attachment_refs = "'attachedFiles':_0x52edd5.filter(_0xGGFile=>_0xGGFile&&_0xGGFile['file_id']&&!_0xGGFile['uploading']&&!_0xGGFile['uploadFailed']).map(_0xGGFile=>({'file_id':_0xGGFile['file_id'],'file_name':_0xGGFile['file_name'],'file_type':_0xGGFile['file_type']||_0xGGFile['type']||'','file_url':_0xGGFile['file_url']||_0xGGFile['url']||_0xGGFile['download_url']||'','download_url':_0xGGFile['download_url']||_0xGGFile['file_url']||_0xGGFile['url']||''}))"
    side = side.replace(attachment_anchor, attachment_refs, 1)
    # Do not log full prompts, signed file URLs, or attachment metadata.
    for diagnostic in [
        "_0x42d934('[TS\\x20Native\\x20Send]\\x20spAttachedFiles:',_0x282f7b),",
        "_0x42d934('[TS\\x20Native\\x20Send]\\x20nativeImageFiles:',_0x37fd6c),",
        "_0x42d934('[TS\\x20Native\\x20Send]\\x20final\\x20payload\\x20files:',_0x5976e0['files']),",
        "_0x42d934('[TS\\x20Native\\x20Send]\\x20final\\x20payload:',_0x5976e0);",
    ]:
        if side.count(diagnostic) != 1: raise ValueError('Sensitive payload diagnostic changed')
        side = side.replace(diagnostic, '', 1)
    files['sidepanel.js'] = side.encode()

    background = files['background.js'].decode()
    response_log = 'console.error("[Background] Resposta não é um JSON válido:", respText);'
    if background.count(response_log) != 1: raise ValueError('Response diagnostic changed')
    background = background.replace(response_log, '', 1)
    files['background.js'] = background.encode()

    content = files['content.js'].decode()
    context_anchor = 'const values = { lovable_sourceHost: sourceHost || "" };'
    context_patch = '''const apiContext = event.data.apiContext && typeof event.data.apiContext === "object" ? event.data.apiContext : {};
      for (const [sourceKey, storageKey] of [["x-client-git-sha", "lovable_client_git_sha"], ["x-browser-session-id", "lovable_browser_session_id"], ["x-lov-platform", "lovable_platform"]]) {
        const value = apiContext[sourceKey];
        if (typeof value === "string" && value.length <= 512 && !/[\\r\\n]/.test(value)) values[storageKey] = value;
      }'''
    if content.count(context_anchor) != 1: raise ValueError('Page context storage anchor changed')
    content = content.replace(context_anchor, context_anchor + '\n      ' + context_patch, 1)
    files['content.js'] = content.encode()
    # Keep one private-service dispatch. Capture the user's request locally, then send
    # one normalized Build request; do not make a speculative second request.
    needle = "'body':JSON['stringify'](_0x3f8d1f)"
    if side.count(needle) != 1: raise ValueError('Proxy sender changed')
    replacement = "'body':JSON['stringify'](Object.assign({},globalThis.LovableGGPromptExperiment.prepareBounce(_0x3f8d1f).dispatch,{rawBody:_0x15b713?_0x5976e0:globalThis.LovableGGPromptExperiment.prepareBounce(_0x5976e0).dispatch}))"
    side = side.replace(needle, replacement, 1)
    files['sidepanel.js'] = side.encode()

    # Preserve Lovable's native composer, send key, drag/drop, and attachment handling.
    content = files['content.js'].decode()
    native_capture = __import__('re').compile(
        r'// Ativa a interceptação automaticamente\nsetInterval\(\(\) => \{\n  const chatInput = flFindChatInput\(\);[\s\S]*?\n  flMaybeCreateProject\(\);\n\}, 2000\);'
    )
    content, native_capture_count = native_capture.subn(
        '// Keep Lovable\'s native composer and upload flow untouched.\nsetInterval(() => {\n  flMaybeCreateProject();\n}, 2000);',
        content,
        count=1,
    )
    if native_capture_count != 1: raise ValueError('Native chat interception changed')
    if 'OFFICIAL_PROMPT_CAPTURED' in content: raise ValueError('Native chat still has the text-only capture path')
    files['content.js'] = content.encode()
    html = files['sidepanel.html'].decode()
    html = html.replace('<script src="sidepanel.js"></script>', '<script src="prompt-format.js"></script>\n  <script src="native-upload.js"></script>\n  <script src="sidepanel.js"></script>')
    files['sidepanel.html'] = html.encode()
    manifest = json.loads(files['manifest.json'])
    manifest['version'] = '7.6.8'
    manifest['name'] = 'LovableGG Workspace Experiment'
    for group in manifest['web_accessible_resources']:
        if 'sidepanel.js' in group['resources']:
            for resource in ['prompt-format.js', 'native-upload.js']:
                if resource not in group['resources']: group['resources'].append(resource)
    files['manifest.json'] = (json.dumps(manifest, indent=2)+'\n').encode()
    files['native-upload.js'] = upload_helper.encode()
    files['EXPERIMENT.txt'] = b'''Lovable GG 7.6.8: Build prompts use a two-stage capture-to-execute preparation and one clean edit dispatch; fake-error wrappers, fabricated selections, and invented error IDs are removed. Explicit Chat/Plan remains unchanged. Lovable's native composer, send key, drag/drop, and attachment pipeline remain untouched; completed native file references survive request normalization. The side panel continues using its active-project uploader and sends only completed file references. This is not a two-request LastZone replay: the supplied LastZone archive does not expose its private cancellation/service contract, so one actual dispatch is used to avoid duplicate builds or quota use. Tokens, file contents, and full private-service responses are not logged. The private server may ignore rawBody or rebuild the request; local tests do not prove live agent execution, acceptance, upload acceptance, or moderation outcomes. Billing suppression and credit tampering remain excluded. Unzip and load unpacked via chrome://extensions; disable other versions while testing. The uploader helper remains readable because Chrome serializes its page-context function; supplied vendor code remains obfuscated.\n'''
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
        current['native-upload.js'] = upload_helper.encode()
        path = output / f'lovablegg-workspace-experiment-7.6.8-{edition}.zip'
        with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as z:
            for name, content in sorted(current.items()): z.writestr(name,content)
        print(path)
if __name__ == '__main__': package(sys.argv[1],sys.argv[2])
