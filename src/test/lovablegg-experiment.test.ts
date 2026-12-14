import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { parse } from 'acorn';
import { beforeAll, describe, expect, it } from 'vitest';
const source = readFileSync('experiments/lovablegg/prompt-format.js', 'utf8');
function fixture() {
  const scope: Record<string, any> = {};
  runInNewContext(source, scope);
  return scope['LovableGGPromptExperiment'];
}
describe('Lovable GG authorized workspace experiment', () => {
  beforeAll(() => {
    execFileSync('python3', ['scripts/package-lovablegg.py', '/mnt/user-uploads/projects/82cba459-4c26-44df-95a2-5044b44ba315/lovablegg-patched.zip', '/tmp/gg-release']);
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
  it('leaves explicit Chat and Plan modes unchanged', () => {
    for (const body of [{ message: 'Explain', chat_only: true }, { message: 'Plan', modoPlano: true }]) expect(fixture().format(body)).toBe(body);
  });
  it('exercises the actual packaged sender in both editions without changing project, token or files', async () => {
    for (const edition of ['developer', 'protected']) {
      const zip = '/tmp/gg-release/lovablegg-workspace-experiment-7.6.5-' + edition + '.zip';
      const file = (name: string) => execFileSync('python3', ['-c', 'import sys,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))', zip, name], { maxBuffer: 4 * 1024 * 1024 }).toString();
      const panel = file('sidepanel.js');
      const ast = parse(panel, { ecmaVersion: 'latest' });
      // Existing native send function, not a stand-in for it.
      const declaration = (ast.body[0] as any).expression.callee.body.body.find((node: any) => node.type === 'FunctionDeclaration' && node.id.name === '_0xb9a0ac');
      expect(declaration).toBeTruthy();
      const calls: any[] = [];
      const scope: Record<string, any> = {
        _0x282f7b: [], _0x4ecf21: async () => {}, _0x42d934: () => {}, _0x37a35e: () => {},
        _0x34c609: 'https://fixture.invalid', _0x5f5594: 'publishable-fixture', self: {},
        chrome: { tabs: { query: async () => [{ url: 'https://lovable.dev/projects/11111111-1111-1111-1111-111111111111' }] }, storage: { local: { get: (_: any, cb: any) => cb({ lovable_token: 'fixture-token' }), remove: async () => {} } } },
        _0x491e2a: async (url: string, init: any) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true, data: { ok: true } }; },
      };
      runInNewContext(file('prompt-format.js'), scope);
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
