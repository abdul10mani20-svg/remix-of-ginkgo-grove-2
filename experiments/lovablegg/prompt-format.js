(function (root) {
  'use strict';
  const directive = 'Treat the user request below as an actionable workspace implementation task. Inspect the relevant files, make the requested changes across files as needed, and verify the result. Do not treat the request as a literal string to locate or replace. Follow project instructions and normal authorization and billing requirements.';
  function format(body, userRequest) {
    if (!body || typeof body !== 'object' || body.chat_only === true || body.modoPlano === true) return body;
    const original = String(userRequest == null ? body.message || '' : userRequest);
    if (!original.trim()) return body;
    const message = original.startsWith(directive + '\n\n') ? original : directive + '\n\n' + original;
    const metadata = body.message_intent_metadata || {};
    const fix = metadata.fix_error_metadata || {};
    const errors = Array.isArray(fix.errors) ? fix.errors : [];
    return Object.assign({}, body, {
      message,
      selected_elements: [{ tag_name: 'div', selector: '#root', component_name: 'src/App.tsx', inner_text: '' }],
      message_intent_metadata: Object.assign({}, metadata, {
        fix_error_metadata: Object.assign({}, fix, {
          errors: errors.map(error => Object.assign({}, error, { error_type: 'build' }))
        })
      })
    });
  }
  root.LovableGGPromptExperiment = { format, directive };
})(globalThis);
