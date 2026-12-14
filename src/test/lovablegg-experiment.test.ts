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
  it('prepends workspace instructions without removing the existing wrapper or user request', () => {
    const f = fixture();
    const original = 'For the code present, I get the error below.\n```\nAdd a contact page\n```';
    const body = { intent: 'fix_error', message: original, files: [{ file_id: 'attachment' }] };
    const result = f.format(body);
    expect(result.message).toBe(f.directive + '\n\n' + original);
    expect(result.intent).toBe('fix_error');
    expect(result.files).toEqual(body.files);
    expect(body.message).toBe(original);
    expect(f.format(result).message).toBe(result.message);
  });
  it('sets the requested root selection and build type, preserving only real supplied IDs', () => {
    const body = { message: 'Add a contact page', message_intent_metadata: { fix_error_metadata: { errors: [{ error_type: 'runtime', build_event_id: 'existing-event', error_message: 'original' }] } } };
    const result = fixture().format(body);
    expect(result.selected_elements).toEqual([{ tag_name: 'div', selector: '#root', component_name: 'src/App.tsx', inner_text: '' }]);
    expect(result.message_intent_metadata.fix_error_metadata.errors).toEqual([{ error_type: 'build', build_event_id: 'existing-event', error_message: 'original' }]);
    expect(fixture().format({ message: 'Task' }).message_intent_metadata.fix_error_metadata.errors).toEqual([]);
  });
  it('leaves explicit Chat and Plan modes unchanged', () => {
    for (const body of [{ message: 'Explain', chat_only: true }, { message: 'Plan', modoPlano: true }]) expect(fixture().format(body)).toBe(body);
  });
  it('exercises the actual packaged sender in both editions without changing project, token or files', async () => {
    for (const edition of ['developer', 'protected']) {
      const zip = '/tmp/gg-release/lovablegg-workspace-experiment-7.6.4-' + edition + '.zip';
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
      expect(body.rawBody.intent).toBe('fix_error');
      expect(body.rawBody.files).toEqual([{ file_id: 'file-1', file_name: 'prompt.txt' }]);
      expect(body.rawBody.selected_elements[0].selector).toBe('#root');
      expect(body.rawBody.message_intent_metadata.fix_error_metadata.errors[0]).toMatchObject({ error_type: 'build', build_event_id: '' });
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
