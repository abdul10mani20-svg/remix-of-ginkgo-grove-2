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
    instructions = (ROOT / 'experiments/lovablegg/CUSTOM_INSTRUCTIONS.txt').read_text()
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

    # Send the primary request first. Only a confirmed success permits the visual-edit follow-up.
    send_start = "_0x36b754=await _0x491e2a("
    send_end = ",_0x3c81b0="
    if side.count(send_start) != 1: raise ValueError('Proxy sender changed')
    start = side.index(send_start)
    end = side.find(send_end, start)
    if end < 0: raise ValueError('Proxy response handler changed')
    primary = "Object.assign({},_0x3f8d1f,globalThis.LovableGGPromptExperiment.prepareBounce(_0x3f8d1f).dispatch,{rawBody:_0x15b713?_0x5976e0:globalThis.LovableGGPromptExperiment.prepareBounce(_0x5976e0).dispatch})"
    send = "_0xGGPayload=>_0x491e2a(_0x34c609+'/functions/v1/send-lovable-prompt',{'method':'POST','headers':{'Content-Type':'application/json','apikey':_0x5f5594,'Authorization':'Bearer\\x20'+_0x5f5594},'body':JSON['stringify'](_0xGGPayload)})"
    trigger = "_0xGGBounce?Object.assign({},_0x3f8d1f,_0xGGBounce,{'files':[],'attachedFiles':[],'zipFiles':[],'rawBody':_0xGGBounce}):null"
    replacement = "_0xGGBounce=_0x15b713?null:globalThis.LovableGGPromptExperiment.prepareBounce(_0x5976e0).trigger,_0x36b754=await globalThis.LovableGGPromptExperiment.dispatchPrivateBounce(" + send + "," + primary + "," + trigger + ")"
    side = side[:start] + replacement + side[end:]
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
    # Preserve Lovable's native composer, send key, drag/drop, and attachment handling.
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

    # Disable only the overlay's composer-wide interceptor installation. Its unrelated UI remains intact.
    overlay = files['overlay.js'].decode()
    native_listeners = "_0xcdbe1d[_0x504f67(0xf61,0x17df,0x992,0xf7c)](_0x455d9e),_0xcdbe1d[_0x504f67(0xe15,0x67c,0xab5,0xed0)](_0x62e82f),_0x52b187();"
    if overlay.count(native_listeners) != 1: raise ValueError('Overlay native-composer interceptor changed')
    overlay = overlay.replace(native_listeners, "void 0;/* Lovable's native composer, file picker, and upload handlers remain authoritative. */", 1)
    files['overlay.js'] = overlay.encode()

    html = files['sidepanel.html'].decode()
    html = html.replace('<script src="sidepanel.js"></script>', '<script src="prompt-format.js"></script>\n  <script src="native-upload.js"></script>\n  <script src="sidepanel.js"></script>')
    files['sidepanel.html'] = html.encode()
    manifest = json.loads(files['manifest.json'])
    manifest['version'] = '7.6.9'
    manifest['name'] = 'LovableGG Workspace Experiment'
    for group in manifest['web_accessible_resources']:
        if 'sidepanel.js' in group['resources']:
            for resource in ['prompt-format.js', 'native-upload.js']:
                if resource not in group['resources']: group['resources'].append(resource)
    files['manifest.json'] = (json.dumps(manifest, indent=2)+'\n').encode()
    files['native-upload.js'] = upload_helper.encode()
    files['CUSTOM_INSTRUCTIONS.txt'] = instructions.encode()
    files['EXPERIMENT.txt'] = b'''Lovable GG 7.6.9: this authorized experiment makes two sequential Build dispatches in native chat and the side panel. The first is a clean edit request containing the prompt and completed file references. Only confirmed acceptance permits a root-targeted visual-edit follow-up that refers to the previous request; neither request is automatically retried after an error or ambiguous result. Native chat returns the stopped-turn response only after both direct requests succeed. Explicit Chat/Plan remains one unchanged send. Attachments are excluded from the follow-up, and attachment-only prompts receive a natural fallback instruction. The overlay's composer-wide interception is disabled so Lovable owns its native file picker, upload, and send controls; unrelated overlay UI remains. Add CUSTOM_INSTRUCTIONS.txt to the project's custom instructions for the previous-message Build behavior. The private side-panel service may ignore rawBody or rebuild either request, and local tests do not prove live cancellation, upload acceptance, agent execution, moderation outcomes, or that duplicate builds cannot occur. Tokens, file contents, and full private-service responses are not logged. Billing suppression and credit tampering remain excluded. Unzip and load unpacked via chrome://extensions; disable other versions while testing. The uploader helper remains readable because Chrome serializes its page-context function; supplied vendor code remains obfuscated.\n'''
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
        path = output / f'lovablegg-workspace-experiment-7.6.9-{edition}.zip'
        with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as z:
            for name, content in sorted(current.items()): z.writestr(name,content)
        print(path)
if __name__ == '__main__': package(sys.argv[1],sys.argv[2])
