import re
import pytest
from playwright.sync_api import expect
from app import main
from app.api.routes import separation as separation_routes

pytestmark = pytest.mark.browser

def test_navigation_language_and_cache_confirmation(checked_page, studio_url, storage):
    cached_file = storage.jobs / "cached.wav"
    cached_file.write_bytes(b"cache fixture")
    page = checked_page
    page.goto(f"{studio_url}/#studio")
    expect(page.locator("#libraryModal")).to_be_visible()
    expect(page).to_have_url(re.compile(r"/projects$"))

    page.locator("#languageButton").click()
    page.locator('[data-language-choice="en"]').click()
    expect(page.locator("#libraryButton")).to_have_text("Projects")
    page.reload()
    expect(page.locator("#libraryButton")).to_have_text("Projects")

    page.locator("#settingsButton").click()
    expect(page.locator("#settingsPage")).to_be_visible()
    expect(page).to_have_url(re.compile(r"/settings$"))
    expect(page.locator("#releaseDetailsButton")).to_contain_text(f"v{main.APP_VERSION}")
    page.locator("#releaseDetailsButton").click()
    expect(page.locator("#releaseDetailsModal").get_by_text(f"V{main.APP_VERSION}")).to_be_visible()
    page.locator("#releaseDetailsModal [data-modal-close]").last.click()
    page.locator("#clearCacheButton").click()
    expect(page.locator("#interactionModal").get_by_role("dialog")).to_be_visible()
    page.locator("#interactionCancel").click()
    expect(page.locator("#interactionModal").get_by_role("dialog")).to_be_hidden()
    assert cached_file.read_bytes() == b"cache fixture"


def test_telegram_footer_link_is_available_in_both_languages(checked_page, studio_url):
    page = checked_page
    page.goto(f"{studio_url}/#home")
    link = page.locator('.site-footer a[href="https://t.me/audisplit"]')
    expect(link).to_have_attribute("href", "https://t.me/audisplit")
    expect(link).to_have_attribute("target", "_blank")
    expect(link).to_contain_text("Rejoindre sur Telegram")
    page.locator("#languageButton").click()
    page.locator('[data-language-choice="en"]').click()
    expect(link).to_contain_text("Join us on Telegram")


@pytest.mark.parametrize(("language", "title", "detail"), [
    (
        "fr",
        f"Version finalisée {main.APP_VERSION}",
        f"Toutes les nouveautés, améliorations et corrections de la version {main.APP_VERSION}",
    ),
    (
        "en",
        f"Finalized version {main.APP_VERSION}",
        f"All version {main.APP_VERSION} features, improvements, and fixes",
    ),
])
def test_release_details_modal_describes_the_final_release(language, title, detail, checked_page, studio_url):
    page = checked_page
    page.add_init_script(f"localStorage.setItem('audiosplit-language', '{language}')")
    page.goto(f"{studio_url}/#home")
    page.locator("#settingsButton").click()
    page.locator("#releaseDetailsButton").click()
    modal = page.locator("#releaseDetailsModal")
    expect(modal).to_be_visible()
    expect(modal).to_contain_text(title)
    expect(modal).to_contain_text(detail)
    expect(modal.locator(".release-feature-card")).to_have_count(8)
    expect(modal.locator(".release-patch-grid:not(.release-fix-grid) .release-details-patch")).to_have_count(17)
    expect(modal.locator(".release-fix-grid .release-details-patch")).to_have_count(7)
    expect(modal).to_contain_text("Raccourcis clavier" if language == "fr" else "Keyboard shortcuts")
    expect(modal).to_contain_text("Lissage audio réversible" if language == "fr" else "Reversible audio smoothing")


def test_network_save_errors_skip_the_secondary_openapi_probe(checked_page, studio_url):
    page = checked_page
    openapi_requests = []
    page.route("**/openapi.json", lambda route: openapi_requests.append(route.request.url) or route.continue_())
    page.goto(f"{studio_url}/#home")
    message = page.evaluate("""async () => {
      const { StudioUiError, userFacingError, reportBrowserError } = await import('/static/js/ui-errors.js');
      const error = new StudioUiError('network');
      reportBrowserError(error, 'project');
      return userFacingError(error, 'status.actionError');
    }""")
    assert "AudioSplit Studio" in message or "AudioSplit" in message
    page.wait_for_timeout(100)
    assert openapi_requests == []


@pytest.mark.parametrize(("language", "scope", "active_note", "apply_label", "remove_label"), [
    ("fr", "Toutes les pistes", "Lissage actif sur toutes les pistes", "Lisser toutes les pistes", "Retirer le lissage"),
    ("en", "All tracks", "Smoothing is active on every track", "Smooth all tracks", "Remove smoothing"),
])
def test_smooth_tracks_applies_to_every_track_and_can_be_removed(language, scope, active_note, apply_label, remove_label, checked_page, studio_url, browser_wav_bytes):
    page = checked_page
    page.add_init_script(f"localStorage.setItem('audiosplit-language', '{language}')")
    page.goto(f"{studio_url}/#home")
    page.locator("#fileInput").set_input_files({"name": "Smooth.wav", "mimeType": "audio/wav", "buffer": browser_wav_bytes})
    page.locator("#separateButton").click()
    page.locator("#acceptAnalysisButton").click(timeout=15_000)
    expect(page.locator("#mixer")).to_be_visible()
    page.locator("#smoothTracksButton").click()
    modal = page.locator("#smoothTracksModal")
    expect(modal).to_be_visible()
    expect(modal).to_contain_text(scope)
    page.locator("#smoothIntensity").fill("60")
    modal.get_by_role("button", name=apply_label).click()
    expect(modal).to_contain_text(active_note)
    expect(modal.get_by_role("button", name=remove_label)).to_be_visible()
    modal.locator(".smooth-tracks-close").click()
    expect(modal).to_be_hidden()
    page.locator("#playButton").click()
    expect(page.locator("#stopButton")).to_be_visible()
    page.locator("#smoothTracksButton").click()
    modal = page.locator("#smoothTracksModal")
    page.locator("#smoothIntensity").fill("30")
    modal.get_by_role("button", name=remove_label).click()
    expect(modal.get_by_role("button", name=apply_label)).to_be_visible()
    expect(modal).not_to_contain_text(active_note)
    modal.locator(".smooth-tracks-close").click()
    expect(modal).to_be_hidden()
    page.locator("#stopButton").click()


def test_older_settings_markup_does_not_block_the_library_or_other_modals(checked_page, studio_url):
    page = checked_page

    def serve_cached_settings(route):
        response = route.fetch()
        html = "\n".join(line for line in response.text().splitlines() if 'id="diagnosticsButton"' not in line)
        route.fulfill(response=response, body=html)

    page.route("**/components/settings-page.html*", serve_cached_settings)
    page.goto(f"{studio_url}/#projects")
    expect(page.locator("#libraryModal")).to_be_visible()
    page.locator("#newFolderName").fill("Compatible studio")
    page.locator("#createFolderButton").click()
    expect(page.locator("#libraryWorkspace")).to_contain_text("Compatible studio")
    page.locator("#settingsButton").click()
    expect(page.locator("#diagnosticsButton")).to_have_count(0)
    page.locator("#clearCacheButton").click()
    expect(page.locator("#interactionModal").get_by_role("dialog")).to_be_visible()


def test_older_server_keeps_settings_open_and_skips_diagnostics_routes(checked_page, studio_url):
    page = checked_page
    requests = []
    page.on("request", lambda request: requests.append(request.url))
    page.route("**/openapi.json", lambda route: route.fulfill(json={
        "info": {"title": "AudioSplit Studio", "version": "1.7.14"}, "paths": {},
    }))
    page.goto(f"{studio_url}/#projects")
    expect(page.locator("#libraryModal")).to_be_visible()
    with page.expect_response("**/openapi.json"):
        page.evaluate("window.dispatchEvent(new ErrorEvent('error', { error: new Error('test') }))")
    page.locator("#settingsButton").click()
    page.locator("#diagnosticsButton").click()
    expect(page.locator("#diagnosticsAvailability")).to_contain_text("Redémarrez AudioSplit Studio")
    expect(page.locator("#settingsPage")).to_be_visible()
    expect(page.locator("#diagnosticsModal")).to_have_count(0)
    assert not any("/api/diagnostics" in url or "diagnostics-modal.html" in url for url in requests)


def test_diagnostics_preview_and_download_hide_paths_by_default(checked_page, studio_url, tmp_path):
    page = checked_page
    page.goto(f"{studio_url}/#projects")
    expect(page.locator("#libraryModal")).to_be_visible()
    private_path = r"C:\Users\studio-test\Desktop\private mix\track.wav"
    with page.expect_response(re.compile(r"/api/diagnostics/browser$")) as recorded:
        page.evaluate("path => window.dispatchEvent(new ErrorEvent('error', { error: new Error(`Cannot open \"${path}\"`) }))", private_path)
    assert recorded.value.status == 204

    page.locator("#settingsButton").click()
    page.locator("#diagnosticsButton").click()
    dialog = page.get_by_role("dialog", name="Journaux techniques")
    expect(dialog).to_be_visible()
    redact = dialog.locator("#diagnosticsRedact")
    preview = dialog.locator("#diagnosticsPreview")
    expect(redact).to_be_checked()
    expect(preview).to_contain_text('Cannot open "[path]"')
    expect(preview).not_to_contain_text("studio-test")
    redact.uncheck()
    expect(preview).to_contain_text(private_path)
    redact.check()
    expect(preview).to_contain_text('Cannot open "[path]"')

    with page.expect_download() as download:
        dialog.locator("#diagnosticsDownload").click()
    assert download.value.suggested_filename == "audiosplit-diagnostics-redacted.txt"
    target = tmp_path / "shared-log.txt"
    download.value.save_as(target)
    shared = target.read_text(encoding="utf-8")
    assert "[path]" in shared and "studio-test" not in shared
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
