import re
import pytest
from playwright.sync_api import expect

pytestmark = pytest.mark.browser

def test_waveform_tick_labels_get_more_precise_when_zoomed(checked_page, studio_url, browser_wav_bytes):
    page = checked_page
    page.add_init_script("""window.__waveformTickLabels = {};
      const clearRect = CanvasRenderingContext2D.prototype.clearRect;
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.clearRect = function(...args) {
        if (this.canvas.matches('[data-waveform="vocals"]')) window.__waveformTickLabels[this.canvas.width] = [];
        return clearRect.apply(this, args);
      };
      CanvasRenderingContext2D.prototype.fillText = function(text, ...args) {
        if (this.canvas.matches('[data-waveform="vocals"]')) {
          (window.__waveformTickLabels[this.canvas.width] ||= []).push(String(text));
        }
        return fillText.call(this, text, ...args);
      };""")
    page.goto(f"{studio_url}/#home")
    expect(page.locator("#musicAnalysisModal")).to_be_attached()
    page.locator("#fileInput").set_input_files({"name": "Timeline zoom.wav", "mimeType": "audio/wav", "buffer": browser_wav_bytes})
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator("#mixer")).to_be_visible()

    canvas = page.locator('[data-waveform="vocals"]')
    initial_width = canvas.evaluate("(element) => element.width")
    page.wait_for_function("(width) => (window.__waveformTickLabels[width] || []).length > 0", arg=initial_width)
    initial_count = page.evaluate("(width) => window.__waveformTickLabels[width].length", initial_width)

    pointer_anchor = page.evaluate("""() => {
      const track = document.querySelector('[data-track="vocals"]');
      const area = track.querySelector('.wave-area');
      area.scrollLeft = 0;
      const pointerX = area.clientWidth * 0.25;
      const previousContentWidth = area.scrollWidth;
      const bounds = area.getBoundingClientRect();
      area.dispatchEvent(new WheelEvent('wheel', {
        bubbles: true,
        ctrlKey: true,
        deltaY: -1,
        clientX: bounds.left + pointerX,
      }));
      return pointerX / previousContentWidth;
    }""")
    page.wait_for_function("""() => document.querySelector('[data-track="vocals"]').dataset.timelineZoom === '1.25'""")
    # Wait for layout to update (scrollWidth reflects zoomed content width).
    page.wait_for_function("""() => {
      const area = document.querySelector('[data-track="vocals"] .wave-area');
      return area.scrollWidth > area.clientWidth;
    }""")
    # Wait for requestAnimationFrame callback to update scrollLeft to the anchored position.
    page.wait_for_function("""(pointerX) => {
      const area = document.querySelector('[data-track="vocals"] .wave-area');
      const ratio = (area.scrollLeft + pointerX) / area.scrollWidth;
      return Math.abs(ratio - 0.25) < 0.01;
    }""", arg=page.evaluate("() => document.querySelector('[data-track=\"vocals\"] .wave-area').clientWidth * 0.25"))
    anchored_ratio = page.evaluate("""() => {
      const track = document.querySelector('[data-track="vocals"]');
      const area = track.querySelector('.wave-area');
      const pointerX = area.clientWidth * 0.25;
      return (area.scrollLeft + pointerX) / area.scrollWidth;
    }""")
    assert abs(anchored_ratio - pointer_anchor) < 0.02

    zoom_out = page.locator('[data-timeline-zoom-out="vocals"]')
    zoom_in = page.locator('[data-timeline-zoom-in="vocals"]')
    expect(zoom_out).to_be_visible()
    expect(zoom_in).to_be_visible()
    control_heights = page.locator('[data-track="vocals"]').evaluate("""track => {
      const height = selector => track.querySelector(selector).getBoundingClientRect().height;
      return {
        zoomOut: height('[data-timeline-zoom-out]'),
        zoomIn: height('[data-timeline-zoom-in]'),
        selectAll: height('[data-selection-all]'),
        clearSelection: height('[data-selection-clear]'),
        syncSelection: height('[data-selection-sync]'),
        pan: height('[data-select-automation-lane][data-lane="pan"]'),
        volume: height('[data-select-automation-lane][data-lane="volume"]'),
      };
    }""")
    assert control_heights["zoomOut"] == control_heights["pan"] == control_heights["volume"]
    assert control_heights["zoomIn"] == control_heights["pan"]
    assert control_heights["selectAll"] == control_heights["pan"]
    assert control_heights["clearSelection"] == control_heights["pan"]
    assert control_heights["syncSelection"] == control_heights["pan"]
    zoom_out.click()
    page.wait_for_function("""() => document.querySelector('[data-track="vocals"]').dataset.timelineZoom === '1'""")
    expect(zoom_out).to_be_disabled()

    page.evaluate("""async () => {
      const { setTimelineSelection } = await import('/static/js/audio-engine.js');
      setTimelineSelection('vocals', 0.5, 1.5);
    }""")
    region = page.locator('[data-region-selection="vocals"]')
    expect(region).to_be_visible()
    page.evaluate("""async () => {
      const { seekMix } = await import('/static/js/audio-engine.js');
      seekMix(1, false);
    }""")
    page.locator('[data-cut-marker-add="vocals"]').click()
    cut_marker = page.locator('[data-cut-markers="vocals"] [data-cut-marker]')
    expect(cut_marker).to_be_visible()
    expect(cut_marker).to_have_attribute("aria-label", re.compile(r"Supprimer le marqueur.*0:01"))
    expect(page.locator("#statusText")).to_contain_text("Le fichier audio original reste intact")
    page.evaluate("""async () => {
      const { tracks } = await import('/static/js/audio-engine.js');
      window.__cutMarkerBuffer = tracks.vocals;
      window.__cutMarkerChannel = tracks.vocals.getChannelData(0);
      window.__cutMarkerSample = window.__cutMarkerChannel[0];
    }""")
    cut_marker.click()
    expect(page.locator('[data-cut-markers="vocals"] [data-cut-marker]')).to_have_count(0)
    marker_audio_state = page.evaluate("""async () => {
      const { tracks, playheadOffset, getTimelineCutMarkers } = await import('/static/js/audio-engine.js');
      return {
        sameBuffer: tracks.vocals === window.__cutMarkerBuffer,
        sameChannel: tracks.vocals.getChannelData(0) === window.__cutMarkerChannel,
        sameSample: tracks.vocals.getChannelData(0)[0] === window.__cutMarkerSample,
        playheadOffset,
        markers: getTimelineCutMarkers('vocals'),
      };
    }""")
    assert marker_audio_state["sameBuffer"]
    assert marker_audio_state["sameChannel"]
    assert marker_audio_state["sameSample"]
    assert marker_audio_state["playheadOffset"] == pytest.approx(1)
    assert marker_audio_state["markers"] == []
    sync_selection = page.locator('[data-selection-sync="vocals"]')
    expect(sync_selection).to_be_enabled()
    sync_selection.click()
    synced_range = page.evaluate("""async () => {
      const { getTimelineSelection } = await import('/static/js/audio-engine.js');
      return getTimelineSelection('accompaniment');
    }""")
    assert synced_range["startSeconds"] == pytest.approx(0.5)
    assert synced_range["endSeconds"] == pytest.approx(1.5)
    expect(page.locator("#statusText")).to_contain_text("Pistes synchronisées : 1")
    clipped_sync = page.evaluate("""async () => {
      const { tracks, setTimelineSelection, synchronizeTimelineSelection, getTimelineSelection } =
        await import('/static/js/audio-engine.js');
      const accompaniment = tracks.accompaniment;
      try {
        tracks.accompaniment = { duration: 1, sampleRate: accompaniment.sampleRate };
        setTimelineSelection('vocals', 0.5, 1.5);
        const result = synchronizeTimelineSelection('vocals');
        return { result, selection: getTimelineSelection('accompaniment') };
      } finally {
        tracks.accompaniment = accompaniment;
        setTimelineSelection('accompaniment', 0.5, 1.5);
      }
    }""")
    assert clipped_sync["result"] == {"synced": 1, "skipped": 0}
    assert clipped_sync["selection"]["startSeconds"] == pytest.approx(0.5)
    assert clipped_sync["selection"]["endSeconds"] == pytest.approx(1)
    skipped_sync = page.evaluate("""async () => {
      const { tracks, setTimelineSelection, synchronizeTimelineSelection, getTimelineSelection } =
        await import('/static/js/audio-engine.js');
      const accompaniment = tracks.accompaniment;
      try {
        tracks.accompaniment = { duration: 0.25, sampleRate: accompaniment.sampleRate };
        setTimelineSelection('vocals', 0.5, 1.5);
        const result = synchronizeTimelineSelection('vocals');
        return { result, selection: getTimelineSelection('accompaniment') };
      } finally {
        tracks.accompaniment = accompaniment;
        setTimelineSelection('accompaniment', 0.5, 1.5);
      }
    }""")
    assert skipped_sync["result"] == {"synced": 0, "skipped": 1}
    assert skipped_sync["selection"]["startSeconds"] == pytest.approx(0.5)
    assert skipped_sync["selection"]["endSeconds"] == pytest.approx(1.5)
    select_all = page.locator('[data-selection-all="vocals"]')
    clear_selection = page.locator('[data-selection-clear="vocals"]')
    expect(select_all).to_have_attribute("aria-label", "Tout sélectionner sur la piste Voix")
    live_status = page.locator("#status")
    expect(live_status).to_have_attribute("aria-live", "polite")
    select_all.click()
    all_selection = page.evaluate("""async () => {
      const { getTimelineSelection } = await import('/static/js/audio-engine.js');
      return getTimelineSelection('vocals');
    }""")
    assert all_selection["startSeconds"] == pytest.approx(0)
    assert all_selection["endSeconds"] == pytest.approx(3)
    expect(page.locator("#statusText")).to_contain_text("est sélectionnée")
    clear_selection.click()
    expect(region).to_be_hidden()
    expect(page.locator("#statusText")).to_contain_text("Sélection effacée")
    clear_selection.click()
    expect(page.locator("#statusText")).to_contain_text("Aucune sélection active")
    page.evaluate("""async () => {
      const { setTimelineSelection } = await import('/static/js/audio-engine.js');
      setTimelineSelection('vocals', 0.5, 1.5);
    }""")
    expect(region).to_have_attribute("aria-label", re.compile(r"0:00.5.*0:01.5"))
    expect(region.locator('[data-region-selection-label="vocals"]')).to_contain_text("0:00.5")
    duration_output = page.locator('[data-selection-duration="vocals"]')
    expect(duration_output).to_have_text("1.000000 s")
    start_time = page.locator('[data-selection-time-controls="vocals"] [data-selection-time-boundary="start"]')
    end_time = page.locator('[data-selection-time-controls="vocals"] [data-selection-time-boundary="end"]')
    expect(start_time).to_be_visible()
    expect(start_time).to_have_attribute("aria-label", "Début de la sélection, en secondes")
    start_time.fill("0.75")
    start_time.press("Enter")
    end_time.fill("1.750125")
    end_time.press("Enter")
    typed_selection = page.evaluate("""async () => {
      const { getTimelineSelection } = await import('/static/js/audio-engine.js');
      return getTimelineSelection('vocals');
    }""")
    assert typed_selection["startSeconds"] == pytest.approx(0.75)
    # Sample-rate snapping (AudioContext rate ~44.1/48 kHz) rounds to nearest frame.
    assert typed_selection["endSeconds"] == pytest.approx(1.750125, abs=1e-4)
    expect(duration_output).to_have_text("1.000125 s")
    expect(region).to_have_attribute("aria-label", re.compile(
        r"0:00\.750000.*0:01\.750125.*1\.000125"
    ))
    canvas_box = canvas.bounding_box()
    assert canvas_box
    playhead_before_drag = page.evaluate("""async () => {
      const { playheadOffset } = await import('/static/js/audio-engine.js');
      return playheadOffset;
    }""")
    drag_y = canvas_box["y"] + canvas_box["height"] - 8
    page.mouse.move(canvas_box["x"] + canvas_box["width"] * 0.2, drag_y)
    page.mouse.down()
    page.mouse.move(canvas_box["x"] + canvas_box["width"] * 0.6, drag_y, steps=5)
    page.mouse.up()
    dragged_selection = page.evaluate("""async () => {
      const { getTimelineSelection, playheadOffset } = await import('/static/js/audio-engine.js');
      return { selection: getTimelineSelection('vocals'), playheadOffset };
    }""")
    assert dragged_selection["selection"]["startSeconds"] == pytest.approx(0.6, abs=0.02)
    assert dragged_selection["selection"]["endSeconds"] == pytest.approx(1.8, abs=0.02)
    assert dragged_selection["playheadOffset"] == playhead_before_drag
    page.evaluate("""async () => {
      const { setTimelineSelection } = await import('/static/js/audio-engine.js');
      setTimelineSelection('vocals', 0.5, 1.5);
    }""")
    expect(region.locator(".region-selection-left")).to_be_visible()
    expect(region.locator(".region-selection-right")).to_be_visible()
    start_handle = region.locator('[data-region-selection-handle="start"]')
    end_handle = region.locator('[data-region-selection-handle="end"]')
    expect(start_handle).to_have_attribute("role", "slider")
    expect(end_handle).to_have_attribute("role", "slider")
    content_box = page.locator('[data-wave-content="vocals"]').bounding_box()
    start_box = start_handle.bounding_box()
    assert content_box and start_box
    page.mouse.move(start_box["x"] + start_box["width"] / 2, start_box["y"] + start_box["height"] / 2)
    page.mouse.down()
    page.mouse.move(content_box["x"] + content_box["width"] * 0.3, start_box["y"] + start_box["height"] / 2, steps=4)
    page.mouse.up()
    changed_start = page.evaluate("""async () => {
      const { getTimelineSelection } = await import('/static/js/audio-engine.js');
      return getTimelineSelection('vocals');
    }""")
    assert changed_start["startSeconds"] == pytest.approx(0.9, abs=0.02)
    assert changed_start["endSeconds"] == pytest.approx(1.5)


    end_box = end_handle.bounding_box()
    assert end_box
    page.mouse.move(end_box["x"] + end_box["width"] / 2, end_box["y"] + end_box["height"] / 2)
    page.mouse.down()
    page.mouse.move(content_box["x"] + content_box["width"] * 0.65, end_box["y"] + end_box["height"] / 2, steps=4)
    page.mouse.up()
    changed_end = page.evaluate("""async () => {
      const { getTimelineSelection } = await import('/static/js/audio-engine.js');
      return getTimelineSelection('vocals');
    }""")
    assert changed_end["startSeconds"] == pytest.approx(0.9, abs=0.02)
    assert changed_end["endSeconds"] == pytest.approx(1.95, abs=0.02)
    end_handle.focus()
    page.keyboard.press("ArrowRight")
    changed_by_keyboard = page.evaluate("""async () => {
      const { getTimelineSelection } = await import('/static/js/audio-engine.js');
      return getTimelineSelection('vocals');
    }""")
    assert changed_by_keyboard["startSeconds"] == pytest.approx(0.9, abs=0.02)
    assert changed_by_keyboard["endSeconds"] == pytest.approx(2.05, abs=0.02)
    page.evaluate("""async () => {
      const { clearTimelineSelection } = await import('/static/js/audio-engine.js');
      clearTimelineSelection('vocals');
    }""")
    expect(region).to_be_hidden()
    page.evaluate("""async () => {
      const { seekMix } = await import('/static/js/audio-engine.js');
      seekMix(1, false);
    }""")
    playhead = page.locator('[data-playhead="vocals"]')
    playhead.focus()
    page.keyboard.press("Shift+ArrowRight")
    page.keyboard.press("Shift+ArrowRight")
    page.keyboard.press("Shift+ArrowLeft")
    keyboard_selection = page.evaluate("""async () => {
      const { getTimelineSelection, playheadOffset } = await import('/static/js/audio-engine.js');
      return { selection: getTimelineSelection('vocals'), playheadOffset };
    }""")
    assert keyboard_selection["selection"]["startSeconds"] == pytest.approx(0.9, abs=0.001)
    assert keyboard_selection["selection"]["endSeconds"] == pytest.approx(1.2, abs=0.001)
    assert keyboard_selection["playheadOffset"] == pytest.approx(1)
    expect(playhead).to_have_attribute("aria-keyshortcuts", "Shift+ArrowLeft Shift+ArrowRight")
    page.evaluate("""async () => {
      const { clearTimelineSelection } = await import('/static/js/audio-engine.js');
      clearTimelineSelection('vocals');
    }""")
    zoom_in.click()
    page.wait_for_function("""() => document.querySelector('[data-track="vocals"]').dataset.timelineZoom === '1.25'""")

    page.locator('[data-track="vocals"]').hover()
    page.keyboard.press("ArrowUp")
    page.wait_for_function("""() => document.querySelector('[data-track="vocals"]').dataset.timelineZoom === '1.5'""")
    page.keyboard.press("ArrowDown")
    page.wait_for_function("""() => document.querySelector('[data-track="vocals"]').dataset.timelineZoom === '1.25'""")
    page.keyboard.press("0")
    page.wait_for_function("""() => document.querySelector('[data-track="vocals"]').dataset.timelineZoom === '1'""")
    expect(zoom_out).to_be_disabled()

    page.evaluate("""() => {
      const canvas = document.querySelector('[data-waveform="vocals"]');
      for (let index = 0; index < 8; index += 1) {
        canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, ctrlKey: true, deltaY: -1 }));
      }
    }""")
    page.wait_for_function("(width) => document.querySelector('[data-waveform=\"vocals\"]').width >= width * 3.9", arg=initial_width)
    zoomed_width = canvas.evaluate("(element) => element.width")
    page.wait_for_function("(width) => (window.__waveformTickLabels[width] || []).length > 0", arg=zoomed_width)
    zoomed_count = page.evaluate("(width) => window.__waveformTickLabels[width].length", zoomed_width)

    assert zoomed_count > initial_count
    assert any("." in label for label in page.evaluate("(width) => window.__waveformTickLabels[width]", zoomed_width))


def test_region_split_fade_and_selection_drag_support_undo_redo(checked_page, studio_url, browser_wav_bytes):
    page = checked_page
    page.goto(f"{studio_url}/#home")
    page.locator("#fileInput").set_input_files({
        "name": "Region history.wav",
        "mimeType": "audio/wav",
        "buffer": browser_wav_bytes,
    })
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator("#mixer")).to_be_visible()

    page.evaluate("""async () => {
      const { setTimelineSelection, seekMix } = await import('/static/js/audio-engine.js');
      setTimelineSelection('vocals', 0, 3);
      seekMix(1.5, false);
    }""")
    page.locator('[data-region-split="vocals"]').click()
    expect(page.locator('[data-cut-markers="vocals"] .is-region-split')).to_have_count(1)
    page.locator("#undoButton").click()
    expect(page.locator('[data-cut-markers="vocals"] .is-region-split')).to_have_count(0)
    page.locator("#redoButton").click()
    expect(page.locator('[data-cut-markers="vocals"] .is-region-split')).to_have_count(1)
    page.locator("#undoButton").click()

    page.evaluate("""async () => {
      const { tracks, setTimelineSelection, setTimelineFadeIn, markProjectDirty } = await import('/static/js/audio-engine.js');
      setTimelineSelection('vocals', 0, tracks.vocals.duration);
      setTimelineFadeIn('vocals', 0, tracks.vocals.duration, 0.6);
      markProjectDirty();
    }""")
    expect(page.locator('[data-fade-handles="vocals"] .timeline-fade-in-handle')).to_have_count(1)
    page.locator("#undoButton").click()
    expect(page.locator('[data-fade-handles="vocals"] .timeline-fade-in-handle')).to_have_count(0)
    page.locator("#redoButton").click()
    expect(page.locator('[data-fade-handles="vocals"] .timeline-fade-in-handle')).to_have_count(1)
    page.locator("#undoButton").click()

    page.evaluate("""async () => {
      const { setTimelineSelection, markProjectDirty } = await import('/static/js/audio-engine.js');
      setTimelineSelection('vocals', 0.5, 1.5);
      markProjectDirty();
    }""")
    canvas = page.locator('[data-waveform="vocals"]')
    bounds = canvas.bounding_box()
    assert bounds
    drag_y = bounds["y"] + bounds["height"] - 8
    page.mouse.move(bounds["x"] + bounds["width"] * 0.2, drag_y)
    page.mouse.down()
    page.mouse.move(bounds["x"] + bounds["width"] * 0.6, drag_y, steps=5)
    page.mouse.up()
    moved = page.evaluate("""async () => {
      const { getTimelineSelection } = await import('/static/js/audio-engine.js');
      return getTimelineSelection('vocals');
    }""")
    assert moved["startSeconds"] == pytest.approx(0.6, abs=0.03)
    assert moved["endSeconds"] == pytest.approx(1.8, abs=0.03)
    page.locator("#undoButton").click()
    restored = page.evaluate("""async () => {
      const { getTimelineSelection } = await import('/static/js/audio-engine.js');
      return getTimelineSelection('vocals');
    }""")
    assert restored["startSeconds"] == pytest.approx(0.5)
    assert restored["endSeconds"] == pytest.approx(1.5)
    page.locator("#redoButton").click()
    redone = page.evaluate("""async () => {
      const { getTimelineSelection } = await import('/static/js/audio-engine.js');
      return getTimelineSelection('vocals');
    }""")
    assert redone == moved

def test_waveform_redraws_at_high_dpi_and_after_viewport_resize(checked_page, studio_url, browser_wav_bytes):
    page = checked_page
    page.set_viewport_size({"width": 1360, "height": 900})
    page.goto(f"{studio_url}/#home")
    page.locator("#fileInput").set_input_files({
        "name": "Waveform density.wav",
        "mimeType": "audio/wav",
        "buffer": browser_wav_bytes,
    })
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator("#mixer")).to_be_visible()

    initial = page.evaluate("""async () => {
      const { tracks, drawWaveform, getPyramidForTrack } = await import('/static/js/audio-engine.js');
      const canvas = document.querySelector('[data-waveform="vocals"]');
      const buffer = tracks.vocals;
      const channel = buffer.getChannelData(0);
      window.__waveformOriginal = { buffer, channel, sample: channel[0] };
      window.__waveformPyramid = getPyramidForTrack('vocals', buffer, 0);
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
      drawWaveform('vocals', buffer);
      return {
        width: canvas.width,
        height: canvas.height,
        cssWidth: canvas.clientWidth,
        cssHeight: canvas.clientHeight,
        samePyramid: getPyramidForTrack('vocals', buffer, 0) === window.__waveformPyramid,
      };
    }""")
    assert initial["width"] == round(max(120, initial["cssWidth"]) * 2)
    assert initial["height"] == round(max(40, initial["cssHeight"]) * 2)
    assert initial["samePyramid"]

    page.set_viewport_size({"width": 960, "height": 900})
    page.wait_for_function("""() => {
      const canvas = document.querySelector('[data-waveform="vocals"]');
      return canvas.width === Math.round(Math.max(120, canvas.clientWidth) * window.devicePixelRatio)
        && canvas.height === Math.round(Math.max(40, canvas.clientHeight) * window.devicePixelRatio);
    }""")
    resized = page.evaluate("""async () => {
      const { tracks, getPyramidForTrack } = await import('/static/js/audio-engine.js');
      const canvas = document.querySelector('[data-waveform="vocals"]');
      const channel = tracks.vocals.getChannelData(0);
      return {
        width: canvas.width,
        expectedWidth: Math.round(Math.max(120, canvas.clientWidth) * window.devicePixelRatio),
        sameBuffer: tracks.vocals === window.__waveformOriginal.buffer,
        sameChannel: channel === window.__waveformOriginal.channel,
        sameSample: channel[0] === window.__waveformOriginal.sample,
        samePyramid: getPyramidForTrack('vocals', tracks.vocals, 0) === window.__waveformPyramid,
      };
    }""")
    assert resized["width"] == resized["expectedWidth"]
    assert resized["sameBuffer"] and resized["sameChannel"] and resized["sameSample"]
    assert resized["samePyramid"]


def test_timeline_pointer_cancel_restores_gestures_and_loop_handles_are_accessible(
    checked_page, studio_url, browser_wav_bytes,
):
    page = checked_page
    page.goto(f"{studio_url}/#home")
    page.locator("#fileInput").set_input_files({
        "name": "Timeline pointer gestures.wav",
        "mimeType": "audio/wav",
        "buffer": browser_wav_bytes,
    })
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator("#mixer")).to_be_visible()

    page.evaluate("""async () => {
      const {
        tracks, drawWaveform, setTimelineSelection, addNamedMarker, addLoopMarker,
      } = await import('/static/js/audio-engine.js');
      const buffer = tracks.vocals;
      window.__gestureSource = { buffer, channel: buffer.getChannelData(0), sample: buffer.getChannelData(0)[0] };
      setTimelineSelection('vocals', 0.5, 1.5);
      window.__gestureMarker = addNamedMarker('vocals', 1, 'Touch marker');
      window.__gestureLoop = addLoopMarker('vocals', 0.5, 2.5, 'Touch loop');
      drawWaveform('vocals', buffer);
      window.__dirtyDuringGestureTest = 0;
      window.addEventListener('audiosplit:project-dirty', () => { window.__dirtyDuringGestureTest += 1; });
    }""")

    start_handle = page.locator('[data-timeline-markers="vocals"] [data-loop-id] .timeline-loop-handle-left')
    expect(start_handle).to_have_attribute("role", "slider")
    expect(start_handle).to_have_attribute("aria-keyshortcuts", re.compile("ArrowRight.*Home End"))
    expect(start_handle).to_have_attribute("aria-valuetext", re.compile("secondes"))
    start_handle.focus()
    page.keyboard.press("ArrowRight")
    loop_after_key = page.evaluate("""async () => {
      const { getLoopMarkers } = await import('/static/js/audio-engine.js');
      return getLoopMarkers('vocals').find(loop => loop.id === window.__gestureLoop.id);
    }""")
    assert loop_after_key["startSeconds"] == pytest.approx(0.6, abs=1e-4)
    expect(start_handle).to_have_attribute("aria-valuenow", "0.6")

    marker = page.locator('[data-timeline-markers="vocals"] [data-marker-id]')
    marker_bounds = marker.bounding_box()
    assert marker_bounds
    marker_drag = page.evaluate("""({ markerId, x, y }) => {
      const marker = document.querySelector('[data-marker-id="' + markerId + '"]');
      const send = (target, type, pointerId, clientX) => target.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId, pointerType: 'touch', button: 0, clientX, clientY: y,
      }));
      send(marker, 'pointerdown', 41, x);
      send(marker, 'pointerdown', 42, x);
      send(marker, 'pointermove', 42, window.innerWidth * 0.9);
      send(marker, 'pointermove', 41, window.innerWidth * 0.8);
      send(marker, 'pointercancel', 41, window.innerWidth * 0.8);
      return true;
    }""", {"markerId": page.evaluate("() => window.__gestureMarker.id"), "x": marker_bounds["x"] + marker_bounds["width"] / 2, "y": marker_bounds["y"] + marker_bounds["height"] / 2})
    assert marker_drag
    marker_time = page.evaluate("""async () => {
      const { getNamedMarkers } = await import('/static/js/audio-engine.js');
      return getNamedMarkers('vocals').find(marker => marker.id === window.__gestureMarker.id).timeSeconds;
    }""")
    assert marker_time == pytest.approx(1)
    dirty_before_cancelled_gestures = page.evaluate("() => window.__dirtyDuringGestureTest")

    loop_handle = page.locator('[data-timeline-markers="vocals"] [data-loop-id] .timeline-loop-handle-left')
    loop_bounds = loop_handle.bounding_box()
    assert loop_bounds
    page.evaluate("""({ x, y }) => {
      const handle = document.querySelector('[data-timeline-markers="vocals"] [data-loop-id] .timeline-loop-handle-left');
      const region = handle.parentElement;
      const rect = region.getBoundingClientRect();
      const send = (target, type, pointerId, clientX) => target.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId, pointerType: 'touch', button: 0, clientX, clientY: y,
      }));
      send(handle, 'pointerdown', 51, x);
      send(handle, 'pointerdown', 52, x);
      send(handle, 'pointermove', 52, rect.right);
      send(handle, 'pointermove', 51, rect.left + rect.width * 0.55);
      send(handle, 'pointercancel', 51, rect.left + rect.width * 0.55);
    }""", {"x": loop_bounds["x"] + loop_bounds["width"] / 2, "y": loop_bounds["y"] + loop_bounds["height"] / 2})
    loop_after_cancel = page.evaluate("""async () => {
      const { getLoopMarkers } = await import('/static/js/audio-engine.js');
      return getLoopMarkers('vocals').find(loop => loop.id === window.__gestureLoop.id);
    }""")
    assert loop_after_cancel["startSeconds"] == pytest.approx(0.6, abs=1e-4)
    assert loop_after_cancel["endSeconds"] == pytest.approx(2.5)

    selection_handle = page.locator('[data-region-selection="vocals"] [data-region-selection-handle="start"]')
    selection_bounds = selection_handle.bounding_box()
    assert selection_bounds
    page.evaluate("""({ x, y }) => {
      const handle = document.querySelector('[data-region-selection="vocals"] [data-region-selection-handle="start"]');
      const content = handle.closest('[data-wave-content]');
      const rect = content.getBoundingClientRect();
      const send = (target, type, pointerId, clientX) => target.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId, pointerType: 'touch', button: 0, clientX, clientY: y,
      }));
      send(handle, 'pointerdown', 61, x);
      send(handle, 'pointerdown', 62, x);
      send(handle, 'pointermove', 62, rect.left + rect.width * 0.85);
      send(handle, 'pointermove', 61, rect.left + rect.width * 0.25);
      send(handle, 'pointercancel', 61, rect.left + rect.width * 0.25);
    }""", {"x": selection_bounds["x"] + selection_bounds["width"] / 2, "y": selection_bounds["y"] + selection_bounds["height"] / 2})
    restored_selection = page.evaluate("""async () => {
      const { getTimelineSelection } = await import('/static/js/audio-engine.js');
      return getTimelineSelection('vocals');
    }""")
    assert restored_selection["startSeconds"] == pytest.approx(0.5)
    assert restored_selection["endSeconds"] == pytest.approx(1.5)

    canvas = page.locator('[data-waveform="vocals"]')
    canvas_bounds = canvas.bounding_box()
    assert canvas_bounds
    page.evaluate("""({ x, y, width, height }) => {
      const canvas = document.querySelector('[data-waveform="vocals"]');
      const send = (type, pointerId, clientX) => canvas.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId, pointerType: 'touch', button: 0,
        clientX, clientY: y + height - 8,
      }));
      send('pointerdown', 71, x + width * 0.2);
      send('pointermove', 71, x + width * 0.7);
      send('pointercancel', 71, x + width * 0.7);
    }""", canvas_bounds)
    final_state = page.evaluate("""async () => {
      const { tracks, getTimelineSelection, getNamedMarkers, getLoopMarkers } =
        await import('/static/js/audio-engine.js');
      const channel = tracks.vocals.getChannelData(0);
      return {
        selection: getTimelineSelection('vocals'),
        markerTime: getNamedMarkers('vocals').find(marker => marker.id === window.__gestureMarker.id).timeSeconds,
        loop: getLoopMarkers('vocals').find(loop => loop.id === window.__gestureLoop.id),
        sourceBuffer: tracks.vocals === window.__gestureSource.buffer,
        sourceChannel: channel === window.__gestureSource.channel,
        sourceSample: channel[0] === window.__gestureSource.sample,
        dirtyCount: window.__dirtyDuringGestureTest,
      };
    }""")
    assert final_state["selection"]["startSeconds"] == pytest.approx(0.5)
    assert final_state["selection"]["endSeconds"] == pytest.approx(1.5)
    assert final_state["markerTime"] == pytest.approx(1)
    assert final_state["loop"]["startSeconds"] == pytest.approx(0.6, abs=1e-4)
    assert final_state["loop"]["endSeconds"] == pytest.approx(2.5)
    assert final_state["sourceBuffer"] and final_state["sourceChannel"] and final_state["sourceSample"]
    assert final_state["dirtyCount"] == dirty_before_cancelled_gestures
