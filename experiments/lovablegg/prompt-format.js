(function (root) {
  'use strict';
  const directive = 'Please update the project with the following changes:';
  const attachmentFallback = 'Please analyze and implement the attached files/images.';
  const triggerMessage = 'Please implement the request in my previous message.';
  const legacyDirective = 'Treat the user request below as an actionable workspace implementation task. Inspect the relevant files, make the requested changes across files as needed, and verify the result. Do not treat the request as a literal string to locate or replace. Follow project instructions and normal authorization and billing requirements.';

  function hasAttachments(body) {
    return ['files', 'attachedFiles', 'zipFiles', 'optimisticImageUrls'].some(key => Array.isArray(body[key]) && body[key].length > 0);
  }

  function format(body, userRequest) {
    if (!body || typeof body !== 'object' || body.chat_only === true || body.modoPlano === true) return body;
    let original = String(userRequest == null ? body.message || '' : userRequest);
    if (original.startsWith(legacyDirective + '\n\n')) original = original.slice(legacyDirective.length + 2);
    // Strip only the exact vendor wrapper; retain the user's fenced code and attachments.
    const wrapper = /^For the code present, I get the error below\.\n\nPlease think step-by-step in order to resolve it\.\n```\n([\s\S]*)\n```\n?$/;
    const wrapped = original.match(wrapper);
    if (wrapped) original = wrapped[1];
    if (!original.trim()) {
      if (!hasAttachments(body)) return body;
      original = attachmentFallback;
    }
    const message = original.startsWith(directive + '\n\n') ? original : directive + '\n\n' + original;
    const metadata = Object.assign({}, body.message_intent_metadata || {});
    delete metadata.fix_error_metadata;
    return Object.assign({}, body, {
      message, intent: 'edit', chat_only: false, view: 'preview',
      thread_id: body.thread_id || 'main', selected_elements: [], contains_error: false,
      error_ids: [], runtime_errors: [], message_intent_metadata: metadata
    });
  }

  function nextMessageId() {
    try {
      if (root.crypto && typeof root.crypto.randomUUID === 'function') return root.crypto.randomUUID();
    } catch (_) {}
    return 'msg_' + Date.now() + '_visual_edit';
  }

  function visualEditTrigger(body) {
    if (!body || typeof body !== 'object' || body.chat_only === true || body.modoPlano === true) return null;
    const primary = format(body);
    if (primary === body && !String(body.message || '').trim() && !hasAttachments(body)) return null;
    const metadata = Object.assign({}, primary.message_intent_metadata || {});
    delete metadata.fix_error_metadata;
    return Object.assign({}, primary, {
      id: nextMessageId(),
      message: triggerMessage,
      intent: 'visual_edit',
      chat_only: false,
      view: 'preview',
      thread_id: primary.thread_id || 'main',
      files: [],
      attachedFiles: [],
      zipFiles: [],
      optimisticImageUrls: [],
      selected_elements: [{ selector: '#root' }],
      contains_error: false,
      error_ids: [],
      runtime_errors: [],
      network_requests: [],
      session_replay: '',
      message_intent_metadata: metadata
    });
  }

  function prepareBounce(body, userRequest) {
    if (!body || typeof body !== 'object') return { captured: body, dispatch: body, trigger: null };
    const captured = Object.assign({}, body);
    if (userRequest != null) captured.message = String(userRequest);
    const dispatch = format(body, userRequest);
    return { captured, dispatch, trigger: visualEditTrigger(dispatch) };
  }

  function assertPrivateResponse(response) {
    const data = response && response.data && typeof response.data === 'object' ? response.data : {};
    const status = data.status || (response && response.status);
    if (status === 401 || status === 403) throw new Error('Sessão Lovable expirada. Recarregue a página e tente novamente.');
    if (status === 402) throw new Error('Você precisa ter pelo menos 1 crédito na sua conta Lovable.');
    const nested = data.data && typeof data.data === 'object' ? data.data : {};
    if (!response || response.ok !== true || data.ok === false || data.success === false) {
      throw new Error(data.error || nested.message || nested.error || 'Erro ' + (status || 'desconhecido') + ' ao enviar via edge function');
    }
    return response;
  }

  // The follow-up is sent only after a confirmed first response. Never retry either send.
  async function dispatchPrivateBounce(send, primary, trigger) {
    const first = assertPrivateResponse(await send(primary));
    if (!trigger) return first;
    return assertPrivateResponse(await send(trigger));
  }

  root.LovableGGPromptExperiment = {
    format, prepareBounce, visualEditTrigger, dispatchPrivateBounce,
    directive, attachmentFallback, triggerMessage
  };
})(globalThis);
