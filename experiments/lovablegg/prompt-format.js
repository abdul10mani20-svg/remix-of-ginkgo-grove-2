(function (root) {
  'use strict';
  const directive = 'Please update the project with the following changes:';
  const legacyDirective = 'Treat the user request below as an actionable workspace implementation task. Inspect the relevant files, make the requested changes across files as needed, and verify the result. Do not treat the request as a literal string to locate or replace. Follow project instructions and normal authorization and billing requirements.';
  function format(body, userRequest) {
    if (!body || typeof body !== 'object' || body.chat_only === true || body.modoPlano === true) return body;
    let original = String(userRequest == null ? body.message || '' : userRequest);
    if (original.startsWith(legacyDirective + '\n\n')) original = original.slice(legacyDirective.length + 2);
    // Strip only the exact vendor wrapper; retain the user's fenced code and attachments.
    const wrapper = /^For the code present, I get the error below\.\n\nPlease think step-by-step in order to resolve it\.\n```\n([\s\S]*)\n```\n?$/;
    const wrapped = original.match(wrapper);
    if (wrapped) original = wrapped[1];
    if (!original.trim()) return body;
    const message = original.startsWith(directive + '\n\n') ? original : directive + '\n\n' + original;
    const metadata = Object.assign({}, body.message_intent_metadata || {});
    delete metadata.fix_error_metadata;
    return Object.assign({}, body, {
      message, intent: 'edit', chat_only: false, view: 'preview',
      thread_id: body.thread_id || 'main', selected_elements: [], contains_error: false,
      error_ids: [], runtime_errors: [], message_intent_metadata: metadata
    });
  }
  function prepareBounce(body, userRequest) {
    if (!body || typeof body !== 'object') return { captured: body, dispatch: body };
    const captured = Object.assign({}, body);
    if (userRequest != null) captured.message = String(userRequest);
    return { captured, dispatch: format(body, userRequest) };
  }
  root.LovableGGPromptExperiment = { format, prepareBounce, directive };
})(globalThis);
