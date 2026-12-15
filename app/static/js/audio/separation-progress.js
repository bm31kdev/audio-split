import { apiJson, status, updateTaskNotice } from '../audio-engine.js?v=structure-20261215-1';
import { t } from '../i18n.js';
let activeSeparationRequestId = null;
let separationPollTimer = null;
let separationPollBusy = false;
export function startSeparationProgressPolling(requestId) {
  if (separationPollTimer) clearInterval(separationPollTimer);
  activeSeparationRequestId = requestId;
  separationPollTimer = setInterval(async () => {
    if (separationPollBusy || activeSeparationRequestId !== requestId) return;
    separationPollBusy = true;
    try {
      const progress = await apiJson(`/api/separations/${requestId}`);
      if (activeSeparationRequestId !== requestId) return;
      if (progress.status === 'canceling') status(t('status.canceling'), false, true);
      else if (progress.status === 'uploading') {
        // XMLHttpRequest reports the actual transfer percentage in app.js.
        // Do not overwrite it with a generic message on each poll.
      }
      else if (progress.status === 'cancelled') status(t('status.cancelled'));
      else if (progress.status === 'downloading_model') {
        const percent = Math.max(0, Math.min(99, Math.round(progress.progress || 0)));
        status(t('status.downloadingModel', { percent }), false, true);
      } else if (progress.status === 'model_loading') status(t('status.loadingModel'), false, true);
      else if (progress.status === 'preparing') status(t('status.preparing'), false, true);
      else if (progress.status === 'queued') status(t('status.queued'), false, true);
      else if (progress.status === 'finalizing') status(t('status.finalizing'), false, true);
      else if (progress.status === 'running' && Number.isFinite(progress.progress)) {
        // 100% is reserved for a completed response, including saved stems.
        const percent = Math.max(0, Math.min(99, Math.round(progress.progress)));
        status(t('status.progress', { percent }), false, true);
      }
    } catch { /* The route becomes visible once the upload reaches the server handler. */ }
    finally { separationPollBusy = false; }
  }, 700);
}
export function stopSeparationProgressPolling() {
  if (separationPollTimer) clearInterval(separationPollTimer);
  separationPollTimer = undefined;
  activeSeparationRequestId = null;
  separationPollBusy = false;
  updateTaskNotice('operation', '');
}
