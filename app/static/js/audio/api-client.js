import { getLanguage } from '../i18n.js';
import { decodeApiResponse, StudioUiError } from '../ui-errors.js';
const APPLICATION_SESSION_TOKEN = 'audiosplit-local-studio';

export async function apiJson(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  headers.set('Accept-Language', getLanguage());
  headers.set('X-AudioSplit-Session', APPLICATION_SESSION_TOKEN);
  let response, body;
  try {
    response = await fetch(url, { ...options, headers });
    body = await response.text();
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new StudioUiError('network');
  }
  return decodeApiResponse(body, response.status);
}

export function uploadFormDataWithProgress(url, form, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', url);
    request.setRequestHeader('Accept-Language', getLanguage());
    request.setRequestHeader('X-AudioSplit-Session', APPLICATION_SESSION_TOKEN);
    request.upload.addEventListener('progress', event => {
      if (event.lengthComputable) onProgress(Math.max(0, Math.min(100, Math.round(event.loaded / event.total * 100))));
    });
    request.addEventListener('load', () => {
      try { resolve(decodeApiResponse(request.responseText, request.status)); }
      catch (error) { reject(error); }
    });
    request.addEventListener('error', () => reject(new StudioUiError('network')));
    request.addEventListener('abort', () => reject(new StudioUiError('cancelled')));
    request.send(form);
  });
}
