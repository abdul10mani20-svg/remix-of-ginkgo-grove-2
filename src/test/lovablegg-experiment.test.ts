import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { parse } from 'acorn';
import { beforeAll, describe, expect, it } from 'vitest';
const source = readFileSync('experiments/lovablegg/prompt-format.js', 'utf8');
const uploadSource = readFileSync('experiments/lovablegg/native-upload.js', 'utf8');
const pageHookSource = readFileSync('experiments/lovablegg/page-hook.js', 'utf8');
function fixture() {
  const scope: Record<string, any> = {};
  runInNewContext(source, scope);
  return scope['LovableGGPromptExperiment'];
}
describe('Lovable GG authorized workspace experiment', () => {
  beforeAll(() => {
    execFileSync('python3', ['scripts/package-lovablegg.py', '/mnt/user-uploads/projects/82cba459-4c26-44df-95a2-5044b44ba315/lovablegg-patched.zip', '/tmp/gg-release']);
  });
  it('uploads any file through the active Lovable project and returns its real file reference', async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const fileId = 'uploads/project-note.txt';
    const signedUrl = 'https://storage.googleapis.com/gpt-engineer-file-uploads/uploads/project-note.txt?signature=fixture';
    const downloadUrl = 'https://storage.googleapis.com/gpt-engineer-file-uploads/uploads/project-note.txt?download=fixture';
    const scope: Record<string, any> = {
      Buffer,
      URL,
      Uint8Array,
      btoa: (value: string) => Buffer.from(value, 'binary').toString('base64'),
      atob: (value: string) => Buffer.from(value, 'base64').toString('binary'),
      fetch: async (url: string, init: any) => {
        calls.push({ url, init });
        if (url.endsWith('/files/generate-upload-url') || url.endsWith('/files/generate-download-url')) {
          return {
            ok: true,
            status: 200,
            json: async () => url.endsWith('/files/generate-upload-url')
              ? { file_id: fileId, url: signedUrl, headers: { 'x-goog-content-length-range': '0,20971520', 'x-goog-meta-user_id': 'fixture' } }
              : { url: downloadUrl },
          };
        }
        return { ok: true, status: 200 };
      },
    };
    scope['chrome'] = {
      tabs: { query: async () => [{ id: 7, url: 'https://lovable.dev/projects/11111111-1111-1111-1111-111111111111' }] },
      storage: { local: { get: async () => ({ lovable_token: 'header.payload.signature', lovable_projectId: '11111111-1111-1111-1111-111111111111', lovable_client_git_sha: 'abc123', lovable_browser_session_id: 'session-1', lovable_platform: '{"platform":"web"}' }) } },
      scripting: { executeScript: async (details: any) => [{ result: await details.func(...details.args) }] },
    };
    const file = { name: 'project-note.txt', type: 'text/plain', size: 2, arrayBuffer: async () => new Uint8Array([79, 75]).buffer };
    const upload = fixtureUpload(scope);
    const attachment = await upload.upload(file);

    expect(calls.map(call => call.init.method)).toEqual(['POST', 'PUT', 'POST']);
    expect(calls[0]?.url).toBe('https://api.lovable.dev/projects/11111111-1111-1111-1111-111111111111/files/generate-upload-url');
    expect(calls[0]?.init.headers.Authorization).toBe('Bearer header.payload.signature');
    expect(calls[0]?.init.headers['x-client-git-sha']).toBe('abc123');
    expect(JSON.parse(calls[0]?.init.body).original_file_name).toBe('project-note.txt');
    expect(calls[1]?.url).toBe(signedUrl);
    expect(Buffer.from(calls[1]?.init.body).toString('utf8')).toBe('OK');
    expect(calls[1]?.init.headers['x-goog-meta-user_id']).toBe('fixture');
    expect(JSON.parse(calls[2]?.init.body)).toEqual({ dir_name: 'uploads', file_name: 'project-note.txt' });
    expect(attachment).toMatchObject({ file_id: fileId, file_name: 'project-note.txt', file_type: 'text/plain', download_url: downloadUrl, is_native_image: false });
    expect(uploadSource).not.toContain('console.');
  });
  it('refuses to upload to a stale project and enforces the existing 20 MB ceiling', async () => {
    const scope: Record<string, any> = {
      URL,
      Uint8Array,
      btoa: (value: string) => Buffer.from(value, 'binary').toString('base64'),
      chrome: {
        tabs: { query: async () => [{ id: 7, url: 'https://lovable.dev/projects/11111111-1111-1111-1111-111111111111' }] },
        storage: { local: { get: async () => ({ lovable_token: 'header.payload.signature', lovable_projectId: '22222222-2222-2222-2222-222222222222' }) } },
        scripting: { executeScript: async () => { throw new Error('must not inject'); } },
      },
    };
    const upload = fixtureUpload(scope);
    await expect(upload.upload({ name: 'stale.txt', size: 1, arrayBuffer: async () => new ArrayBuffer(1) })).rejects.toThrow('active project changed');
    await expect(upload.upload({ name: 'large.txt', size: 20 * 1024 * 1024 + 1, arrayBuffer: async () => new ArrayBuffer(0) })).rejects.toThrow('20 MB or smaller');
  });
  it('rejects a presigned upload target outside Google Cloud Storage before sending file bytes', async () => {
    const calls: string[] = [];
    const scope: Record<string, any> = {
      Buffer,
      URL,
      Uint8Array,
      btoa: (value: string) => Buffer.from(value, 'binary').toString('base64'),
      atob: (value: string) => Buffer.from(value, 'base64').toString('binary'),
      fetch: async (url: string) => {
        calls.push(url);
        return { ok: true, status: 200, json: async () => ({ file_id: 'uploads/file.txt', url: 'https://attacker.invalid/upload' }) };
      },
    };
    scope['chrome'] = {
      tabs: { query: async () => [{ id: 7, url: 'https://lovable.dev/projects/11111111-1111-1111-1111-111111111111' }] },
      storage: { local: { get: async () => ({ lovable_token: 'header.payload.signature', lovable_projectId: '11111111-1111-1111-1111-111111111111' }) } },
      scripting: { executeScript: async (details: any) => [{ result: await details.func(...details.args) }] },
    };
    const upload = fixtureUpload(scope);
    await expect(upload.upload({ name: 'safe.txt', type: 'text/plain', size: 1, arrayBuffer: async () => new Uint8Array([65]).buffer })).rejects.toThrow('unsupported storage host');
    expect(calls).toHaveLength(1);
  });
  it('removes the exact fake-error wrapper while retaining user code and attachments', () => {
    const f = fixture();
    const request = 'Add a contact page\n```tsx\nconst x = 1;\n```';
    const original = 'For the code present, I get the error below.\n\nPlease think step-by-step in order to resolve it.\n```\n' + request + '\n```\n';
    const body = { intent: 'fix_error', message: original, files: [{ file_id: 'attachment' }] };
    const result = f.format(body);
    expect(result.message).toBe(f.directive + '\n\n' + request);
    expect(result.intent).toBe('edit');
    expect(result.files).toEqual(body.files);
    expect(body.message).toBe(original);
    expect(f.format(result).message).toBe(result.message);
    expect(f.format({ message: 'For the code present, I get the error below.' }).message).toContain('For the code present, I get the error below.');
  });
  it('uses clean Build context without fabricated selections or error metadata', () => {
    const body = { message: 'Add a contact page', thread_id: 'existing-thread', message_intent_metadata: { other_context: 'keep', fix_error_metadata: { errors: [{ error_type: 'runtime', build_event_id: 'existing-event' }] } } };
    const result = fixture().format(body);
    expect(result).toMatchObject({ intent: 'edit', chat_only: false, view: 'preview', thread_id: 'existing-thread', selected_elements: [], contains_error: false, error_ids: [], runtime_errors: [] });
    expect(result.message_intent_metadata).toEqual({ other_context: 'keep' });
    expect(fixture().format({ message: 'Task' }).thread_id).toBe('main');
  });
  it('replaces the previous directive without duplicating instructions', () => {
    const old = 'Treat the user request below as an actionable workspace implementation task. Inspect the relevant files, make the requested changes across files as needed, and verify the result. Do not treat the request as a literal string to locate or replace. Follow project instructions and normal authorization and billing requirements.';
    const f = fixture();
    expect(f.format({ message: old + '\n\nAdd a page' }).message).toBe(f.directive + '\n\nAdd a page');
  });
  it('captures the original prompt before preparing one actionable dispatch', () => {
    const f = fixture();
    const original = { intent: 'visual_edit', message: 'Add a contact page', files: [{ file_id: 'native-file' }] };
    const bounce = f.prepareBounce(original);
    expect(bounce.captured).toEqual(original);
    expect(bounce.dispatch.message).toBe(f.directive + '\n\nAdd a contact page');
    expect(bounce.dispatch.intent).toBe('edit');
    expect(bounce.dispatch.files).toEqual(original.files);
    expect(original.message).toBe('Add a contact page');
  });
  it('normalizes native Build requests once while preserving Lovable-uploaded file references', async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const windowScope: Record<string, any> = {
      __freeLovablePageHookInstalled: false,
      fetch: async (url: string, init: any) => {
        calls.push({ url, init });
        return { status: 202 };
      },
      postMessage: () => {},
      addEventListener: () => {},
    };
    function FakeXMLHttpRequest() {}
    FakeXMLHttpRequest.prototype.open = function () {};
    FakeXMLHttpRequest.prototype.setRequestHeader = function () {};
    const scope: Record<string, any> = {
      window: windowScope,
      location: { href: 'https://lovable.dev/projects/11111111-1111-1111-1111-111111111111', pathname: '/projects/11111111-1111-1111-1111-111111111111', origin: 'https://lovable.dev', hostname: 'lovable.dev' },
      URL,
      Headers,
      Request,
      XMLHttpRequest: FakeXMLHttpRequest,
    };
    runInNewContext(source, scope);
    windowScope['LovableGGPromptExperiment'] = scope['LovableGGPromptExperiment'];
    runInNewContext(pageHookSource, scope);
    const nativeFiles = [{ file_id: 'native-upload-1', file_name: 'reference.png', file_type: 'image/png', file_url: 'https://storage.googleapis.com/file' }];
    const nativeBody = { intent: 'edit', message: 'Use this image as a reference', files: nativeFiles, optimisticImageUrls: ['https://storage.googleapis.com/preview'] };
    await windowScope['fetch']('https://api.lovable.dev/projects/11111111-1111-1111-1111-111111111111/chat', {
      method: 'POST',
      headers: { Authorization: 'Bearer fixture-token' },
      body: JSON.stringify(nativeBody),
    });
    expect(calls).toHaveLength(1);
    const dispatched = JSON.parse(calls[0]?.init.body);
    expect(dispatched.message).toBe(fixture().directive + '\n\nUse this image as a reference');
    expect(dispatched.intent).toBe('edit');
    expect(dispatched.files).toEqual(nativeFiles);
    expect(dispatched.optimisticImageUrls).toEqual(nativeBody.optimisticImageUrls);
    expect(nativeBody.message).toBe('Use this image as a reference');
  });
  it('leaves explicit Chat and Plan modes unchanged', () => {
    for (const body of [{ message: 'Explain', chat_only: true }, { message: 'Plan', modoPlano: true }]) expect(fixture().format(body)).toBe(body);
  });
  it('exercises the actual packaged sender in both editions without changing project, token or files', async () => {
    for (const edition of ['developer', 'protected']) {
      const zip = '/tmp/gg-release/lovablegg-workspace-experiment-7.6.8-' + edition + '.zip';
      const file = (name: string) => execFileSync('python3', ['-c', 'import sys,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))', zip, name], { maxBuffer: 4 * 1024 * 1024 }).toString();
      const panel = file('sidepanel.js');
      const ast = parse(panel, { ecmaVersion: 'latest' });
      const manifest = JSON.parse(file('manifest.json'));
      expect(manifest.version).toBe('7.6.8');
      expect(manifest.web_accessible_resources.some((group: any) => group.resources.includes('native-upload.js'))).toBe(true);
      expect(file('sidepanel.html').indexOf('native-upload.js')).toBeLessThan(file('sidepanel.html').indexOf('sidepanel.js'));
      parse(file('native-upload.js'), { ecmaVersion: 'latest' });
      expect(panel).toContain('LovableGGNativeUpload.upload(file)');
      expect(panel).toContain('prepareBounce(_0x5976e0,_0x3397e7).dispatch');
      expect(panel).toContain("'attachedFiles':_0x52edd5.filter(");
      expect(panel).not.toContain('final\\x20payload:');
      expect(file('content.js')).toContain('lovable_browser_session_id');
      expect(file('content.js')).not.toContain('OFFICIAL_PROMPT_CAPTURED');
      expect(file('content.js')).not.toContain('stopImmediatePropagation');
      expect(file('content.js')).toContain("Keep Lovable's native composer and upload flow untouched.");
      parse(file('pageHook.js'), { ecmaVersion: 'latest' });
      expect(file('background.js')).not.toContain('console.error("[Background] Resposta não é um JSON válido:", respText)');
      // Existing native send function, not a stand-in for it.
      const declarations = (ast.body[0] as any).expression.callee.body.body;
      const declaration = declarations.find((node: any) => node.type === 'FunctionDeclaration' && node.id.name === '_0xb9a0ac');
      const uploadDeclaration = declarations.find((node: any) => node.type === 'FunctionDeclaration' && node.id.name === '_0x2e0098');
      expect(declaration).toBeTruthy();
      expect(uploadDeclaration).toBeTruthy();
      const calls: any[] = [];
      const scope: Record<string, any> = {
        _0x282f7b: [], _0x4ecf21: async () => {}, _0x42d934: () => {}, _0x37a35e: () => {},
        _0x34c609: 'https://fixture.invalid', _0x5f5594: 'publishable-fixture', self: {},
        chrome: { tabs: { query: async () => [{ url: 'https://lovable.dev/projects/11111111-1111-1111-1111-111111111111' }] }, storage: { local: { get: (_: any, cb: any) => cb({ lovable_token: 'fixture-token' }), remove: async () => {} } } },
        _0x491e2a: async (url: string, init: any) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true, data: { ok: true } }; },
      };
      const selectedFile = { name: 'project-note.txt' };
      let uploadReceived: any;
      scope['LovableGGNativeUpload'] = { upload: async (file: any) => { uploadReceived = file; return { file_id: 'uploads/project-note.txt' }; } };
      runInNewContext(file('prompt-format.js'), scope);
      runInNewContext(panel.slice(uploadDeclaration.start, uploadDeclaration.end), scope);
      expect(await scope['_0x2e0098'](selectedFile)).toEqual({ file_id: 'uploads/project-note.txt' });
      expect(uploadReceived).toBe(selectedFile);
      runInNewContext(panel.slice(declaration.start, declaration.end), scope);
      await scope['_0xb9a0ac']('Add a contact page', false, [{ file_id: 'file-1', file_name: 'prompt.txt' }]);
      expect(calls).toHaveLength(1);
      const body = calls[0].body;
      expect(body.token).toBe('fixture-token');
      expect(body.projectId).toBe('11111111-1111-1111-1111-111111111111');
      expect(body.message).toBe(fixture().directive + '\n\nAdd a contact page');
      expect(body.intent).toBe('edit');
      expect(body.rawBody.intent).toBe('edit');
      expect(body.rawBody.message).toBe(body.message);
      expect(body.rawBody.contains_error).toBe(false);
      expect(body.rawBody.files).toEqual([{ file_id: 'file-1', file_name: 'prompt.txt' }]);
      expect(body.rawBody.selected_elements).toEqual([]);
      expect(body.attachedFiles).toEqual([{ file_id: 'file-1', file_name: 'prompt.txt', file_type: '', file_url: '', download_url: '' }]);
      expect(body.rawBody.message_intent_metadata.fix_error_metadata).toBeUndefined();
      await scope['_0xb9a0ac']('Plan the page', true, []);
      expect(calls[1].body.message).toBe('Plan the page');
      expect(calls[1].body.rawBody.selected_elements).toEqual([]);
      const hook = file('pageHook.js');
      expect(hook).not.toContain('killCreditFields');
      expect(hook).not.toContain('credits_used');
      parse(hook, { ecmaVersion: 'latest' });
    }
  });
});

function fixtureUpload(scope: Record<string, any>) {
  runInNewContext(uploadSource, scope);
  return scope['LovableGGNativeUpload'];
}
