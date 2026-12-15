(function (root) {
  'use strict';

  const MAX_FILE_BYTES = 20 * 1024 * 1024;
  const PROJECT_PATH = /\/projects\/([0-9a-fA-F-]{36})(?:\/|$)/;

  async function fileToBase64(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
    }
    return btoa(binary);
  }

  // Chrome serializes this function into the active Lovable page. Keep it self-contained.
  async function uploadInPage(payload) {
    const api = 'https://api.lovable.dev';
    const requestHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + payload.token
    };
    const context = payload.apiContext || {};
    for (const name of ['x-client-git-sha', 'x-browser-session-id', 'x-lov-platform']) {
      const value = context[name];
      if (typeof value === 'string' && value.length <= 512 && !/[\r\n]/.test(value)) requestHeaders[name] = value;
    }

    let uploadResponse;
    try {
      uploadResponse = await fetch(api + '/projects/' + encodeURIComponent(payload.projectId) + '/files/generate-upload-url', {
        method: 'POST',
        credentials: 'include',
        headers: requestHeaders,
        body: JSON.stringify({
          original_file_name: payload.fileName,
          content_type: payload.contentType,
          file_size_bytes: payload.fileSize,
          original_file_size_bytes: payload.fileSize
        })
      });
    } catch (_) { return { ok: false, message: 'Lovable could not be reached to prepare the file upload.' }; }
    if (!uploadResponse.ok) return { ok: false, message: 'Lovable could not prepare the file upload (' + uploadResponse.status + ').' };

    let uploadData;
    try { uploadData = await uploadResponse.json(); } catch (_) { return { ok: false, message: 'Lovable returned an unreadable upload response.' }; }
    if (!uploadData || typeof uploadData.file_id !== 'string' || typeof uploadData.url !== 'string') {
      return { ok: false, message: 'Lovable did not return a valid upload target.' };
    }

    let uploadUrl;
    try { uploadUrl = new URL(uploadData.url); } catch (_) { return { ok: false, message: 'Lovable returned an invalid upload URL.' }; }
    if (uploadUrl.protocol !== 'https:' || !(uploadUrl.hostname === 'storage.googleapis.com' || uploadUrl.hostname.endsWith('.storage.googleapis.com'))) {
      return { ok: false, message: 'Lovable returned an unsupported storage host.' };
    }

    const slash = uploadData.file_id.lastIndexOf('/');
    if (slash < 1 || slash === uploadData.file_id.length - 1) return { ok: false, message: 'Lovable returned an invalid file identifier.' };
    const dirName = uploadData.file_id.slice(0, slash);
    const storedFileName = uploadData.file_id.slice(slash + 1);
    const bytes = Uint8Array.from(atob(payload.base64), character => character.charCodeAt(0));
    const storageHeaders = { 'Content-Type': payload.contentType };
    if (uploadData.headers && typeof uploadData.headers === 'object') {
      for (const [name, value] of Object.entries(uploadData.headers)) {
        const normalized = name.toLowerCase();
        if (/^x-goog-[a-z0-9_-]+$/.test(normalized) && typeof value === 'string' && !/[\r\n]/.test(value)) {
          storageHeaders[name] = value;
        }
      }
    }

    let storageResponse;
    try {
      storageResponse = await fetch(uploadUrl.href, {
        method: 'PUT',
        mode: 'cors',
        credentials: 'omit',
        headers: storageHeaders,
        body: bytes
      });
    } catch (_) { return { ok: false, message: 'The file could not be uploaded to Lovable storage.' }; }
    if (!storageResponse.ok) return { ok: false, message: 'Lovable storage rejected the file (' + storageResponse.status + ').' };

    let downloadResponse;
    try {
      downloadResponse = await fetch(api + '/files/generate-download-url', {
        method: 'POST',
        credentials: 'include',
        headers: requestHeaders,
        body: JSON.stringify({ dir_name: dirName, file_name: storedFileName })
      });
    } catch (_) { return { ok: false, message: 'Lovable could not be reached to prepare the file reference.' }; }
    if (!downloadResponse.ok) return { ok: false, message: 'Lovable could not prepare the file reference (' + downloadResponse.status + ').' };
    let downloadData;
    try { downloadData = await downloadResponse.json(); } catch (_) { return { ok: false, message: 'Lovable returned an unreadable file reference.' }; }
    if (!downloadData || typeof downloadData.url !== 'string') return { ok: false, message: 'Lovable did not return a file reference.' };
    let downloadUrl;
    try { downloadUrl = new URL(downloadData.url); } catch (_) { return { ok: false, message: 'Lovable returned an invalid file reference.' }; }
    if (downloadUrl.protocol !== 'https:') return { ok: false, message: 'Lovable returned an insecure file reference.' };

    return {
      ok: true,
      file: {
        file_id: uploadData.file_id,
        file_name: payload.fileName,
        name: payload.fileName,
        file_type: payload.contentType,
        type: payload.contentType,
        file_url: downloadUrl.href,
        url: downloadUrl.href,
        download_url: downloadUrl.href,
        is_temp_image: false,
        is_native_image: payload.contentType.startsWith('image/')
      }
    };
  }

  async function upload(file) {
    if (!file || typeof file.arrayBuffer !== 'function') throw new Error('Choose a file to attach.');
    if (!Number.isFinite(file.size) || file.size > MAX_FILE_BYTES) throw new Error('Files must be 20 MB or smaller.');

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (!tab || typeof tab.id !== 'number' || typeof tab.url !== 'string') throw new Error('Open the target Lovable project before attaching a file.');
    let activeUrl;
    try { activeUrl = new URL(tab.url); } catch (_) { throw new Error('The active tab is not a Lovable project.'); }
    if (activeUrl.protocol !== 'https:' || !(activeUrl.hostname === 'lovable.dev' || activeUrl.hostname.endsWith('.lovable.dev'))) {
      throw new Error('Open a Lovable project on lovable.dev before attaching a file.');
    }
    const match = activeUrl.pathname.match(PROJECT_PATH);
    if (!match) throw new Error('Open a Lovable project before attaching a file.');
    const projectId = match[1];

    const stored = await chrome.storage.local.get([
      'lovable_token', 'lovable_projectId', 'lovable_client_git_sha',
      'lovable_browser_session_id', 'lovable_platform'
    ]);
    if (stored.lovable_projectId && stored.lovable_projectId !== projectId) throw new Error('The active project changed. Refresh Lovable and try again.');
    const token = String(stored.lovable_token || '').replace(/^Bearer\s+/i, '').trim();
    if (!token || token.split('.').length !== 3) throw new Error('Sign in to Lovable again before attaching a file.');

    const payload = {
      projectId,
      token,
      fileName: String(file.name || 'attachment').slice(0, 255),
      contentType: String(file.type || 'application/octet-stream').slice(0, 128),
      fileSize: file.size,
      base64: await fileToBase64(file),
      apiContext: {
        'x-client-git-sha': stored.lovable_client_git_sha || '',
        'x-browser-session-id': stored.lovable_browser_session_id || '',
        'x-lov-platform': stored.lovable_platform || ''
      }
    };

    const executions = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: uploadInPage,
      args: [payload]
    });
    const result = executions && executions[0] && executions[0].result;
    if (!result || result.ok !== true || !result.file) {
      throw new Error(result && typeof result.message === 'string' ? result.message : 'The file could not be attached. Try again.');
    }
    return result.file;
  }

  root.LovableGGNativeUpload = { upload, maxFileBytes: MAX_FILE_BYTES };
})(globalThis);