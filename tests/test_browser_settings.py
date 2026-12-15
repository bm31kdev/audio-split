import re
import pytest
from playwright.sync_api import expect
from app import main
from app.api.routes import separation as separation_routes

pytestmark = pytest.mark.browser

def test_studio_keyboard_shortcuts_seek_the_playhead(checked_page, studio_url, browser_wav_bytes):
    page = checked_page
    page.goto(f"{studio_url}/#home")
    expect(page.locator("#musicAnalysisModal")).to_be_attached()
    page.locator("#fileInput").set_input_files({"name": "Shortcut test.wav", "mimeType": "audio/wav", "buffer": browser_wav_bytes})
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator("#mixer")).to_be_visible()
    expect(page.locator("#musicAnalysisModal")).to_have_attribute("aria-hidden", "true")

    playhead = page.locator('[data-playhead="vocals"]')
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press("ArrowRight")
    expect(playhead).to_have_attribute("aria-valuenow", "99")
    page.keyboard.press("Home")
    expect(playhead).to_have_attribute("aria-valuenow", "0")


def test_v_shortcut_uses_configurable_volume_target_and_preserves_cut_behavior(checked_page, studio_url, browser_wav_bytes):
    page = checked_page
    page.goto(f"{studio_url}/#home")
    expect(page.locator("#musicAnalysisModal")).to_be_attached()
    page.locator("#fileInput").set_input_files({"name": "Volume restore.wav", "mimeType": "audio/wav", "buffer": browser_wav_bytes})
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator("#mixer")).to_be_visible()

    page.locator("#shortcutsButton").click()
    shortcuts = page.locator("#shortcutsModal")
    restore_binding = shortcuts.locator('[data-shortcut-bind="vocalRestore"]')
    expect(restore_binding.locator("[data-shortcut-value]")).to_have_text("V")
    expect(shortcuts).to_contain_text("Régler le volume à un niveau choisi entre 100 et 200 %")
    cut_target = shortcuts.locator("#shortcutCutVolumeTarget")
    restore_target = shortcuts.locator("#shortcutRestoreVolumeTarget")
    expect(cut_target).to_have_attribute("min", "0")
    expect(cut_target).to_have_attribute("max", "100")
    expect(cut_target).to_have_value("0")
    expect(restore_target).to_have_attribute("min", "100")
    expect(restore_target).to_have_attribute("max", "200")
    expect(restore_target).to_have_value("200")
    cut_target.evaluate("""input => {
      input.value = '35';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }""")
    restore_target.evaluate("""input => {
      input.value = '180';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }""")
    expect(shortcuts.locator('[data-shortcut-volume-output="vocalCut"]')).to_have_text("35%")
    expect(shortcuts.locator('[data-shortcut-volume-output="vocalRestore"]')).to_have_text("180%")
    shortcuts.locator(".shortcuts-close").click()

    volume = page.locator('[data-control="vocals"][data-param="volume"]')
    volume.evaluate("""input => {
      input.value = '40';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }""")
    page.locator('[data-track="vocals"]').hover()
    page.locator("#playButton").click()
    expect(page.locator("#stopButton")).to_be_visible()
    page.keyboard.press("r")
    page.wait_for_timeout(200)
    page.keyboard.press("r")
    cut_points = page.evaluate("""async () => {
      const { automationByTrack } = await import('/static/js/audio-engine.js');
      return automationByTrack.vocals.lanes.volume.map(point => point.value);
    }""")
    assert cut_points == [40, 35, 35, 40]

    page.keyboard.press("v")
    page.wait_for_timeout(200)
    page.keyboard.press("v")

    points = page.evaluate("""async () => {
      const { automationByTrack } = await import('/static/js/audio-engine.js');
      return automationByTrack.vocals.lanes.volume.map(point => point.value);
    }""")
    assert points[-4:] == [40, 180, 180, 40]


def test_shortcut_volume_targets_persist_in_the_browser(checked_page, studio_url):
    page = checked_page
    page.goto(f"{studio_url}/#home")
    page.locator("#shortcutsButton").click()
    shortcuts = page.locator("#shortcutsModal")
    shortcuts.locator("#shortcutCutVolumeTarget").evaluate("""input => {
      input.value = '42';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }""")
    shortcuts.locator("#shortcutRestoreVolumeTarget").evaluate("""input => {
      input.value = '142';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }""")
    page.reload()
    page.locator("#shortcutsButton").click()
    shortcuts = page.locator("#shortcutsModal")
    expect(shortcuts.locator("#shortcutCutVolumeTarget")).to_have_value("42")
    expect(shortcuts.locator("#shortcutRestoreVolumeTarget")).to_have_value("142")


def test_v_shortcut_does_not_reset_existing_custom_bindings(checked_page, studio_url):
    page = checked_page
    page.add_init_script("""localStorage.setItem('audiosplit-keyboard-shortcuts', JSON.stringify({
      vocalCut: 'KeyV',
      seekBack10: 'KeyA'
    }));
    localStorage.setItem('audiosplit-language', 'en')""")
    page.goto(f"{studio_url}/#home")

    bindings = page.evaluate("""async () => {
      const { getShortcutBindings } = await import('/static/js/keyboard-shortcuts.js');
      return getShortcutBindings();
    }""")

    assert bindings["vocalCut"] == "KeyV"
    assert bindings["seekBack10"] == "KeyA"
    assert bindings["vocalRestore"] == "Shift+KeyV"
    page.locator("#shortcutsButton").click()
    expect(page.locator("#shortcutsModal")).to_contain_text("Set volume to a selected level between 100 and 200%")


def test_spatial_route_stays_visible_when_bending_a_segment(checked_page, studio_url, browser_wav_bytes):
    page = checked_page
    page.goto(f"{studio_url}/#home")
    expect(page.locator("#musicAnalysisModal")).to_be_attached()
    page.locator("#fileInput").set_input_files({"name": "Spatial test.wav", "mimeType": "audio/wav", "buffer": browser_wav_bytes})
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator("#mixer")).to_be_visible()
    page.locator("#spatialize8dButton").click()
    modal = page.locator("#spatialModal")
    expect(modal).to_have_attribute("aria-hidden", "false")
    page.locator("#spatialAddPoint").click()
    page.locator("#spatialAddPoint").click()

    route = page.locator("#spatialRouteHit")
    initial = route.get_attribute("d")
    assert initial and "NaN" not in initial
    start = route.evaluate("""element => {
      const point = element.getPointAtLength(element.getTotalLength() * 0.3);
      const screen = new DOMPoint(point.x, point.y).matrixTransform(element.getScreenCTM());
      return { x: screen.x, y: screen.y };
    }""")
    page.mouse.move(start["x"], start["y"])
    page.mouse.down()
    page.mouse.move(start["x"] + 32, start["y"] + 20, steps=5)
    page.mouse.up()

    updated = route.get_attribute("d")
    assert updated and "NaN" not in updated
    assert updated != initial
    expect(page.locator("#spatialWaypointList .spatial-waypoint-card")).to_have_count(2)


def test_gpu_preference_is_persisted_in_settings(checked_page, studio_url):
    page = checked_page
    page.goto(f"{studio_url}/#home")
    expect(page.locator("#musicAnalysisModal")).to_be_attached()
    page.locator("#settingsButton").click()
    expect(page.locator("#separationDeviceSelect")).to_be_visible()
    page.locator('label[for="separationDeviceSelect"] .styled-dropdown-trigger').click()
    page.get_by_role("option", name="CPU", exact=True).click()
    assert page.evaluate("localStorage.getItem('audiosplit.computeDevice')") == "cpu"


def test_settings_models_come_from_backend_engine_catalog(checked_page, studio_url):
    page = checked_page
    page.route("**/api/separation/models", lambda route: route.fulfill(json={
        "models": [
            {"id": "mdx", "label": {"fr": "MDX · rapide sur CPU", "en": "MDX · fast on CPU"}, "estimatedBytes": 700_000_000, "downloaded": True},
            {"id": "htdemucs", "label": {"fr": "HTDemucs · polyvalent", "en": "HTDemucs · versatile"}, "estimatedBytes": 90_000_000, "downloaded": False},
        ],
        "engines": [
            {"id": "mdx", "label": {"fr": "MDX · rapide sur CPU", "en": "MDX · fast on CPU"}, "downloaded": True},
            {"id": "mdx_fast", "label": {"fr": "MDX rapide · fenêtres courtes", "en": "MDX Fast · short segments"}, "downloaded": True},
            {"id": "htdemucs", "label": {"fr": "HTDemucs · polyvalent", "en": "HTDemucs · versatile"}, "downloaded": False},
            {"id": "htdemucs_fast", "label": {"fr": "HTDemucs rapide · fenêtres courtes", "en": "HTDemucs Fast · short segments"}, "downloaded": False},
        ],
    }))
    page.goto(f"{studio_url}/#home")
    expect(page.locator("#settingsPage")).to_be_attached()
    page.locator("#settingsButton").click()
    select = page.locator("#separationEngineSelect")
    expect(select).to_be_enabled()
    expect(select.locator("option")).to_have_count(2)
    values = select.locator("option").evaluate_all("options => options.map(option => option.value)")
    assert values[0] == "mdx"
    assert values == ["mdx", "mdx_fast"]
    expect(page.locator("#installedModels .settings-model-card")).to_have_count(1)
    expect(page.locator("#installedModels .settings-model-badge")).to_have_text("Téléchargé")
    expect(page.locator('#availableModels [data-download-model="htdemucs"]')).to_have_text("Télécharger")
    expect(page.locator("#availableModels .settings-model-size")).to_have_text("Environ 0.1 Go")
    page.locator('label[for="separationEngineSelect"] .styled-dropdown-trigger').click()
    page.locator('.styled-dropdown-option[data-value="mdx_fast"]').click()
    assert page.evaluate("localStorage.getItem('audiosplit.separationEngine')") == "mdx_fast"


def test_settings_page_survives_direct_reload(checked_page, studio_url):
    page = checked_page
    page.set_viewport_size({"width": 1280, "height": 900})
    page.goto(f"{studio_url}/settings")
    expect(page.locator("#settingsPage")).to_be_visible()
    expect(page.get_by_role("heading", name="Modèles")).to_be_visible()
    settings_width = page.locator(".settings-page-content").evaluate("(element) => element.getBoundingClientRect().width")

    page.locator("#libraryButton").click()
    expect(page.locator("#libraryModal")).to_be_visible()
    projects_width = page.locator("#libraryModal").evaluate("(element) => element.getBoundingClientRect().width")
    assert settings_width == projects_width

    page.goto(f"{studio_url}/settings")
    page.reload()

    expect(page).to_have_url(re.compile(r"/settings$"))
    expect(page.locator("#settingsPage")).to_be_visible()
    expect(page.get_by_role("heading", name="Modèles")).to_be_visible()
    page.set_viewport_size({"width": 390, "height": 844})
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")


def test_downloaded_model_can_be_deleted_from_settings(checked_page, studio_url):
    page = checked_page
    state = {"mdx_downloaded": True}
    labels = {
        "mdx": {"fr": "MDX · rapide sur CPU", "en": "MDX · fast on CPU"},
        "htdemucs": {"fr": "HTDemucs · polyvalent", "en": "HTDemucs · versatile"},
    }

    def inventory(route):
        route.fulfill(json={
            "models": [
                {"id": model_id, "label": labels[model_id], "estimatedBytes": 90_000_000, "downloaded": state["mdx_downloaded"] if model_id == "mdx" else True}
                for model_id in ("mdx", "htdemucs")
            ],
            "engines": [
                {"id": model_id, "model": model_id, "label": labels[model_id], "downloaded": state["mdx_downloaded"] if model_id == "mdx" else True}
                for model_id in ("mdx", "htdemucs")
            ],
        })

    def delete_model(route):
        state["mdx_downloaded"] = False
        route.fulfill(json={"deleted": True, "modelId": "mdx", "removedFiles": 1})

    page.route("**/api/separation/models", inventory)
    page.route("**/api/separation/models/mdx**", delete_model)
    page.goto(f"{studio_url}/settings")
    page.set_viewport_size({"width": 1280, "height": 900})

    delete_button = page.locator('#installedModels [data-delete-model="mdx"]')
    expect(delete_button).to_have_attribute("data-button-variant", "danger")
    assert page.locator("#clearCacheButton").evaluate("(button) => Math.round(button.getBoundingClientRect().height)") == 52
    delete_button.click()
    expect(page.locator("#interactionModal")).to_be_visible()
    page.locator("#interactionAccept").click()

    expect(page.locator('#installedModels [data-model-id="mdx"]')).to_have_count(0)
    expect(page.locator("#separationEngineSelect option")).to_have_count(1)
    expect(page.locator("#separationEngineSelect")).to_have_value("htdemucs")
    assert page.evaluate("localStorage.getItem('audiosplit.separationEngine')") == "htdemucs"
    expect(page.locator("#modelLibraryStatus")).to_have_text("Modèle supprimé : MDX · rapide sur CPU.")


def test_model_download_progress_appears_in_dynamic_island(checked_page, studio_url):
    page = checked_page
    state = {"complete": False, "status_calls": 0}
    model = {
        "id": "htdemucs",
        "label": {"fr": "HTDemucs · polyvalent", "en": "HTDemucs · versatile"},
        "estimatedBytes": 90_000_000,
        "downloaded": state["complete"],
    }

    def inventory(route):
        current_model = {**model, "downloaded": state["complete"]}
        route.fulfill(json={
            "models": [current_model],
            "engines": [{
                "id": "htdemucs",
                "label": model["label"],
                "downloaded": state["complete"],
            }],
        })

    def start_download(route):
        route.fulfill(status=202, json={
            "id": "download-test",
            "modelId": "htdemucs",
            "status": "downloading",
            "progress": 0,
            "completedFiles": 0,
            "totalFiles": 1,
        })

    def download_status(route):
        state["status_calls"] += 1
        if state["status_calls"] == 1:
            route.fulfill(json={
                "id": "download-test",
                "modelId": "htdemucs",
                "status": "downloading",
                "progress": 37,
                "completedFiles": 0,
                "totalFiles": 1,
            })
        else:
            state["complete"] = True
            route.fulfill(json={
                "id": "download-test",
                "modelId": "htdemucs",
                "status": "complete",
                "progress": 100,
                "completedFiles": 1,
                "totalFiles": 1,
            })

    page.route("**/api/separation/models", inventory)
    page.route("**/api/separation/models/htdemucs/download", start_download)
    page.route("**/api/separation/model-downloads/download-test", download_status)
    page.goto(f"{studio_url}/#home")
    page.locator("#settingsButton").click()
    page.locator('#availableModels [data-download-model="htdemucs"]').click()
    expect(page.locator("#statusText")).to_contain_text("Téléchargement de HTDemucs · polyvalent · 37 %")
    expect(page.locator("#status")).to_have_class(re.compile("is-progress"))
    expect(page.locator("#installedModels .settings-model-badge")).to_have_text("Téléchargé")
    expect(page.locator("#statusText")).to_contain_text("Téléchargement terminé : HTDemucs · polyvalent.")
