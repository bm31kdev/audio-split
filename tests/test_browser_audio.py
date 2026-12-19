import re
import wave
import pytest
from playwright.sync_api import expect
from app import main
from app.api.routes import separation as separation_routes

pytestmark = pytest.mark.browser

def test_separation_failure_shows_a_localized_message_with_reference(page, studio_url, monkeypatch, browser_wav_bytes):
    async def unavailable_model(*args, generation=None):
        return 1, "urllib.error.URLError: connection refused", False, False

    monkeypatch.setattr(separation_routes, "run_demucs_with_progress", unavailable_model)
    page.goto(f"{studio_url}/#home")
    expect(page.locator("#musicAnalysisModal")).to_be_attached()
    page.locator("#languageButton").click()
    page.locator('[data-language-choice="en"]').click()
    page.locator("#fileInput").set_input_files({"name": "Test.wav", "mimeType": "audio/wav", "buffer": browser_wav_bytes})
    with page.expect_response(re.compile(r"/api/separate$")) as failed:
        page.locator("#separateButton").click()
    assert failed.value.status == 502
    result = failed.value.json()
    status = page.locator("#statusText")
    expect(status).to_contain_text("The model download failed.")
    expect(status).to_contain_text(result["error"]["reference"])
    expect(status).not_to_contain_text("urllib.error")
    expect(page.locator("#separateButton")).to_be_enabled()


def test_curve_endpoints_can_be_dragged_and_deleted_without_moving_playhead(checked_page, studio_url, browser_wav_bytes):
    page = checked_page
    page.goto(f"{studio_url}/#home")
    expect(page.locator("#musicAnalysisModal")).to_be_attached()
    page.locator("#fileInput").set_input_files({"name": "Curves.wav", "mimeType": "audio/wav", "buffer": browser_wav_bytes})
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator("#musicAnalysisModal")).to_be_hidden()
    canvas = page.locator('[data-waveform="vocals"]')
    expect(canvas).to_be_visible()
    canvas.scroll_into_view_if_needed()
    page.evaluate("window.scrollTo(0, 0)")
    rect = canvas.bounding_box()
    assert rect
    left, top, width, graph_height = rect["x"], rect["y"], rect["width"], rect["height"] - 20

    def drag(x1, y1, x2, y2):
        page.mouse.move(x1, y1)
        page.mouse.down()
        page.mouse.move(x2, y2, steps=6)
        page.mouse.up()

    # Both starting points are initially under the yellow playhead.
    drag(left + 2, top + graph_height / 2, left + 2 + width / 4, top + graph_height / 2)
    # The first drag seeks the playhead. Move the pan endpoint separately now
    # that the playhead is away from it, matching the UI's intentional hit priority.
    drag(left + 2, top + graph_height / 2, left + 2 + width / 4, top + graph_height / 2)
    page.locator('[data-select-automation-lane="vocals"][data-lane="volume"]').click()
    volume_y = top + graph_height / 3
    drag(left + 2, volume_y, left + 2 + width / 2, volume_y)
    drag(left + width / 2, volume_y, left + width / 2, volume_y + 20)

    playhead_box = page.locator('[data-playhead="vocals"]').bounding_box()
    assert playhead_box
    playhead_x = playhead_box["x"] + playhead_box["width"] / 2
    playhead_y = playhead_box["y"] + playhead_box["height"] / 2
    drag(playhead_x, playhead_y, left + width * 0.7, playhead_y)
    expect(page.locator('[data-playhead="vocals"]')).to_have_attribute("aria-valuenow", "70")
    page.locator("#saveMixAsProjectButton").click()
    with page.expect_response(re.compile(r"/api/library/folders/[0-9a-f]+/projects$")) as response:
        page.locator("#saveProjectButton").click()
    assert response.value.ok
    saved_curve = response.value.json()["automation"]["vocals"]
    assert len(saved_curve["points"]) == len(saved_curve["lanes"]["volume"]) == 2
    assert saved_curve["points"][0] == {"time": pytest.approx(0.75, abs=0.02), "pan": 0}
    assert saved_curve["lanes"]["volume"][0]["time"] == pytest.approx(1.5, abs=0.02)
    expected_volume = round(100 - 20 / graph_height * 200)
    assert saved_curve["lanes"]["volume"][0]["value"] == pytest.approx(expected_volume, abs=2)

    page.locator('.app-nav [data-page="studio"]').click()
    remove = page.locator('[data-automation-remove="vocals"]')
    remove.click()
    remove.click()
    expect(remove).to_be_disabled()
    page.locator('[data-select-automation-lane="vocals"][data-lane="pan"]').click()
    remove.click()
    remove.click()
    expect(remove).to_be_disabled()
    expect(page.locator('[data-playhead="vocals"]')).to_have_attribute("aria-valuenow", "70")
    project_id = response.value.json()["id"]
    with page.expect_response(re.compile(rf"/api/library/projects/{project_id}$")) as updated:
        page.locator("#saveMixAsProjectButton").click()
    assert updated.value.ok
    saved_curve = updated.value.json()["automation"]["vocals"]
    assert saved_curve["points"] == [] and saved_curve["lanes"]["volume"] == []


def test_non_ripple_delete_silences_only_selected_region_and_keeps_track_positions(
    checked_page, studio_url, browser_wav_bytes,
):
    page = checked_page
    page.goto(f"{studio_url}/#home")
    expect(page.locator("#musicAnalysisModal")).to_be_attached()
    page.locator('input[name="splitMode"][value="simple"]').check()
    page.locator("#fileInput").set_input_files({
        "name": "Non-ripple.wav", "mimeType": "audio/wav", "buffer": browser_wav_bytes,
    })
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator('[data-waveform="vocals"]')).to_be_visible()
    fade_layer = page.locator('[data-fade-handles="vocals"]')
    expect(fade_layer).to_be_hidden()
    playhead_bounds = page.evaluate("""() => {
      const playhead = document.querySelector('[data-playhead="vocals"]');
      const controls = document.querySelector('[data-track="vocals"] .automation-tools');
      return {
        playheadBottom: playhead.getBoundingClientRect().bottom,
        controlsTop: controls.getBoundingClientRect().top,
        confinedToWaveform: playhead.parentElement.classList.contains('waveform-stage'),
      };
    }""")
    assert playhead_bounds["confinedToWaveform"] is True
    assert playhead_bounds["playheadBottom"] <= playhead_bounds["controlsTop"]

    page.evaluate("""async () => {
      const engine = await import('/static/js/audio-engine.js');
      window.__silenceTest = {
        duration: engine.tracks.vocals.duration,
        sampleRate: engine.tracks.vocals.sampleRate,
        playhead: engine.playheadOffset,
        voice: engine.tracks.vocals.getChannelData(0).slice(),
        accompaniment: engine.tracks.accompaniment.getChannelData(0).slice(),
        waveform: document.querySelector('[data-waveform="vocals"]').toDataURL(),
      };
      engine.setTimelineSelection('vocals', 0.5, 1.5);
    }""")
    fade_handle = page.locator('[data-fade-handle="vocals"][data-fade-direction="in"]').first
    expect(fade_handle).to_be_visible()
    expect(fade_handle).to_have_attribute("role", "slider")
    fade_handle.press("ArrowRight")
    fade_settings = page.evaluate("""async () => {
      const engine = await import('/static/js/audio-engine.js');
      return {
        fades: engine.getTimelineFades().vocals,
        channels: engine.tracks.vocals.numberOfChannels,
      };
    }""")
    assert fade_settings["fades"]
    assert all(fade["fadeInSeconds"] == pytest.approx(0.1) for fade in fade_settings["fades"])
    assert {fade["channel"] for fade in fade_settings["fades"]} == set(range(fade_settings["channels"]))
    delete_button = page.locator('[data-selection-silence="vocals"]')
    expect(delete_button).to_be_enabled()
    delete_button.click()

    result = page.evaluate("""async () => {
      const engine = await import('/static/js/audio-engine.js');
      const vocals = engine.tracks.vocals;
      const voice = vocals.getChannelData(0);
      const start = Math.round(0.5 * vocals.sampleRate);
      const end = Math.round(1.5 * vocals.sampleRate);
      return {
        duration: vocals.duration,
        selectedIsSilent: voice.slice(start, end).every(sample => sample === 0),
        beforeUnchanged: voice[100] === window.__silenceTest.voice[100],
        afterUnchanged: voice[end + 100] === window.__silenceTest.voice[end + 100],
        otherTrackUnchanged: engine.tracks.accompaniment.getChannelData(0)
          .every((sample, index) => sample === window.__silenceTest.accompaniment[index]),
        playheadUnchanged: engine.playheadOffset === window.__silenceTest.playhead,
        savedRange: engine.getTimelineSilenceRanges().vocals,
      };
    }""")
    assert result["duration"] == pytest.approx(3)
    assert result["selectedIsSilent"] is True
    assert result["beforeUnchanged"] is True
    assert result["afterUnchanged"] is True
    assert result["otherTrackUnchanged"] is True
    assert result["playheadUnchanged"] is True
    assert result["savedRange"] == [{"startSeconds": 0.5, "endSeconds": 1.5}]

    expect(page.locator("#undoButton")).to_be_enabled()
    page.locator("#undoButton").click()
    restored = page.evaluate("""async () => {
      const engine = await import('/static/js/audio-engine.js');
      const buffer = engine.tracks.vocals;
      const samples = buffer.getChannelData(0);
      const start = Math.round(0.5 * buffer.sampleRate);
      const end = Math.round(1.5 * buffer.sampleRate);
      return {
        ranges: engine.getTimelineSilenceRanges().vocals || [],
        restoredRegion: samples.slice(start, end).every((sample, index) =>
          sample === window.__silenceTest.voice[index + start]),
        duration: buffer.duration,
      };
    }""")
    assert restored["ranges"] == []
    assert restored["restoredRegion"] is True
    assert restored["duration"] == pytest.approx(3)

    expect(page.locator("#redoButton")).to_be_enabled()
    page.locator("#redoButton").click()
    expect(page.locator("#undoButton")).to_be_enabled()
    expect(page.locator("[data-selection-silence='vocals']")).to_be_enabled()
    redone = page.evaluate("""async () => {
      const engine = await import('/static/js/audio-engine.js');
      const buffer = engine.tracks.vocals;
      const samples = buffer.getChannelData(0);
      const start = Math.round(0.5 * buffer.sampleRate);
      const end = Math.round(1.5 * buffer.sampleRate);
      return {
        ranges: engine.getTimelineSilenceRanges().vocals || [],
        selectedIsSilent: samples.slice(start, end).every(sample => sample === 0),
      };
    }""")
    assert redone["ranges"] == [{"startSeconds": 0.5, "endSeconds": 1.5}]
    assert redone["selectedIsSilent"] is True

    page.locator('[data-track-reset="vocals"]').click()
    expect(page.locator("#curveResetModal")).to_be_visible()
    page.locator('[name="curveResetScope"][value="all"]').check()
    page.locator("#curveResetConfirm").click()
    reset = page.evaluate("""async () => {
      const engine = await import('/static/js/audio-engine.js');
      const buffer = engine.tracks.vocals;
      return {
        restoredAudio: buffer.getChannelData(0).every((sample, index) =>
          sample === window.__silenceTest.voice[index]),
        noSilenceRanges: !engine.getTimelineSilenceRanges().vocals,
        noSelection: !engine.getTimelineSelection('vocals'),
        waveformRestored: document.querySelector('[data-waveform="vocals"]').toDataURL()
          === window.__silenceTest.waveform,
      };
    }""")
    assert reset["restoredAudio"] is True
    assert reset["noSilenceRanges"] is True
    assert reset["noSelection"] is True
    assert reset["waveformRestored"] is True


def test_transform_modal_can_rerun_music_analysis(checked_page, studio_url, browser_wav_bytes):
    page = checked_page
    page.add_init_script("""
        window.__musicAnalysisRuns = 0;
        window.Worker = class {
            constructor() { this.onmessage = null; }
            postMessage() {
                window.__musicAnalysisRuns += 1;
                const result = window.__musicAnalysisRuns === 1
                    ? { bpm: 120, confidence: 0.9, key: 'C major', keyConfidence: 0.9, meter: '4/4', meterConfidence: 0.8 }
                    : { bpm: 126, confidence: 0.9, key: 'G major', keyConfidence: 0.9, meter: '4/4', meterConfidence: 0.8 };
                queueMicrotask(() => this.onmessage?.({ data: result }));
            }
            terminate() {}
        };
    """)
    page.goto(f"{studio_url}/#home")
    expect(page.locator("#musicAnalysisModal")).to_be_attached()
    page.locator("#fileInput").set_input_files({"name": "Reanalysis.wav", "mimeType": "audio/wav", "buffer": browser_wav_bytes})
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator("#mixer")).to_be_visible()
    page.locator("#transformOpenButton").click()
    expect(page.locator("#transformModal")).to_be_visible()
    reanalyze = page.locator("#reanalyzeMusicButton")
    expect(reanalyze).to_be_enabled()
    reanalyze.click()
    expect(page.locator("#transformStatus")).to_have_text("Analyse actualisée")
    expect(page.locator("#transformSourceBpm")).to_have_value("126")
    expect(page.locator("#transformTargetBpm")).to_have_value("126")
    expect(page.locator("#chooseKeyButton")).to_contain_text("G major")
    assert page.evaluate("window.__musicAnalysisRuns") == 2


@pytest.mark.parametrize("mode, track_names", [
    ("simple", ("vocals", "accompaniment")),
    ("detailed", ("vocals", "drums", "bass", "other")),
])
def test_separate_play_export_and_reopen_project(checked_page, studio_url, browser_wav_bytes, tmp_path, mode, track_names):
    page = checked_page
    page.goto(f"{studio_url}/#home")
    # Wait for component initialization before beginning the upload.
    expect(page.locator("#musicAnalysisModal")).to_be_attached()
    page.locator(f'input[name="splitMode"][value="{mode}"]').check()
    upload = {"name": "Studio test.wav", "mimeType": "audio/wav", "buffer": browser_wav_bytes}
    page.locator("#fileInput").set_input_files(upload)
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator("#mixer")).to_be_visible()
    expect(page.locator("[data-track]")).to_have_count(len(track_names))
    for track in track_names:
        expect(page.locator(f'[data-waveform="{track}"]')).to_be_visible()

    playhead = page.locator('[data-playhead="vocals"]')
    page.locator("#playButton").click()
    expect(playhead).to_have_attribute("aria-valuenow", re.compile(r"^[1-9]\d*$"))
    page.locator("#stopButton").click()
    expect(playhead).to_have_attribute("aria-valuenow", "0")

    page.locator('[data-fx="vocals"]').click()
    expect(page.locator("#fxModal").get_by_role("dialog")).to_be_visible()
    page.locator("#fxModal .fx-close").click()
    page.locator('[data-mute="vocals"]').click()

    with page.expect_download(timeout=15_000) as download:
        page.locator("#exportButton").click()
    exported = tmp_path / "mix.wav"
    download.value.save_as(exported)
    with wave.open(str(exported), "rb") as audio:
        assert audio.getnchannels() == 2
        assert audio.getnframes() >= 3 * audio.getframerate()
        assert any(audio.readframes(4096))

    page.locator("#saveMixAsProjectButton").click()
    page.locator("#projectNameInput").fill("Studio test mix")
    page.locator("#saveProjectButton").click()
    open_project = page.locator("[data-open-project]")
    expect(open_project).to_be_visible()
    project_id = open_project.get_attribute("data-open-project")
    assert project_id

    page.goto(f"{studio_url}/studio/{project_id}")
    expect(page.locator("#mixer")).to_be_visible()
    expect(page.locator("[data-track]")).to_have_count(len(track_names))
    expect(page.locator('[data-mute="vocals"]')).to_have_attribute("aria-pressed", "true")
    page.reload()
    expect(page.locator("#mixer")).to_be_visible()
    expect(page.locator("[data-track]")).to_have_count(len(track_names))
    expect(page.locator('[data-mute="vocals"]')).to_have_attribute("aria-pressed", "true")


def test_refinement_quality_choice_is_sent_to_the_local_engine(
    checked_page, studio_url, browser_wav_bytes, fake_audio_tools, monkeypatch,
):
    monkeypatch.setattr(separation_routes, "resolve_compute_device", lambda preference, language: ("cpu", "CPU"))
    page = checked_page
    page.goto(f"{studio_url}/#home")
    expect(page.locator("#musicAnalysisModal")).to_be_attached()
    page.locator("#fileInput").set_input_files({"name": "Refinement.wav", "mimeType": "audio/wav", "buffer": browser_wav_bytes})
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator("#mixer")).to_be_visible()

    page.locator("#refineOpenButton").click()
    modal = page.locator("#refineModal")
    expect(modal).to_be_visible()
    quality = page.locator("#refineQuality")
    expect(quality).to_have_value("recommended")
    quality_trigger = modal.locator(".refine-quality .styled-dropdown-trigger")
    expect(quality_trigger).to_be_visible()
    expect(quality_trigger).to_have_attribute("aria-label", "Qualité de la retouche")
    quality_trigger.click()
    page.locator('.styled-dropdown-menu [data-value="maximum"]').click()
    with page.expect_response(re.compile(r"/api/separations/refine$")) as refinement_response:
        page.locator("#refineRun").click()

    assert refinement_response.value.ok
    assert refinement_response.value.request.post_data_json["quality"] == "maximum"
    assert fake_audio_tools[-1][fake_audio_tools[-1].index("--shifts") + 1] == "2"
    page.locator("#refineOpenButton").click()
    expect(modal).to_be_visible()
    expect(modal.locator("#refineStatus")).to_contain_text("prête")
