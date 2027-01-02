import io
import json
import shutil
import zipfile
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.api.routes import projects as project_routes, separation as separation_routes
from app.errors import StudioError
from app.services.project_store import validate_project_state
from app.services.project_validation import migrate_project_manifest, normalize_project_timeline_state


def project_directory(storage, project):
    return storage.library / project["folderId"] / "projects" / project["id"]


def file_contents(directory):
    return {path.relative_to(directory): path.read_bytes() for path in directory.rglob("*") if path.is_file()}


def test_project_state_accepts_guitar_and_piano_controls():
    validate_project_state({
        "settings": {"guitar": {"volume": 82, "pan": -12}, "piano": {"volume": 100, "pan": 15}},
        "effects": {"guitar": {"reverb": 20}, "piano": {"eqHigh": 2}},
        "automation": {"guitar": {"points": [{"time": 0, "pan": 30}]}, "piano": {"points": []}},
    })


def test_project_state_accepts_vocal_pitch_echo_effects_and_automation():
    validate_project_state({
        "effects": {"vocals": {"vocalHighEcho": 42, "vocalLowEcho": 28}},
        "automation": {"vocals": {
            "points": [],
            "activeLane": "vocalHighEcho",
            "activeEffects": ["vocalHighEcho", "vocalLowEcho"],
            "lanes": {
                "vocalHighEcho": [{"time": 0, "value": 42}, {"time": 10, "value": 0}],
                "vocalLowEcho": [{"time": 0, "value": 0}],
            },
        }},
    })


def test_project_state_validates_persisted_non_ripple_timeline_edits():
    validate_project_state({
        "timelineSilenceRanges": {
            "vocals": [
                {"startSeconds": 0.25, "endSeconds": 1.5},
                {"startSeconds": 3, "endSeconds": 4},
            ],
        },
    })
    with pytest.raises(HTTPException):
        validate_project_state({"timelineSilenceRanges": {
            "vocals": [{"startSeconds": 2, "endSeconds": 1}],
        }})


def test_project_state_validates_region_fades_per_audio_channel():
    fade_region = [
        {"regionId": "region-a", "startSeconds": 1, "endSeconds": 4, "channel": 0, "fadeInSeconds": 0.25, "fadeOutSeconds": 0},
        {"regionId": "region-a", "startSeconds": 1, "endSeconds": 4, "channel": 1, "fadeInSeconds": 0, "fadeOutSeconds": 0.5},
    ]
    validate_project_state({"timelineFades": {"vocals": fade_region}})
    with pytest.raises(HTTPException):
        validate_project_state({"timelineFades": {"vocals": [
            {**fade_region[0], "fadeOutSeconds": 3},
        ]}})
    with pytest.raises(HTTPException):
        validate_project_state({"timelineFades": {"vocals": [
            {**fade_region[0], "channel": 8},
        ]}})
    with pytest.raises(HTTPException):
        validate_project_state({"timelineSilenceRanges": {
            "unexpected-track": [{"startSeconds": 0, "endSeconds": 1}],
        }})


def test_project_timeline_schema_migrates_v1_and_omits_runtime_marker_ids():
    legacy = {
        "schemaVersion": 1,
        "markers": [{"time": 1, "label": "legacy shape"}],
        "timelineSilenceRanges": {"vocals": [{"startSeconds": 0.1, "endSeconds": 0.2}]},
        "namedMarkers": {"vocals": [{"id": "marker-18", "timeSeconds": 0.12, "label": "Verse", "color": ""}]},
    }
    migrated = migrate_project_manifest(legacy)
    assert migrated["schemaVersion"] == 2
    assert "markers" not in migrated
    assert migrated["timelineSelections"] == {}
    assert migrated["loopMarkers"] == {}
    assert migrated["timelineSilenceRanges"] == legacy["timelineSilenceRanges"]
    assert migrated["namedMarkers"]["vocals"] == [{"timeSeconds": 0.12, "label": "Verse", "color": ""}]
    assert legacy["schemaVersion"] == 1 and "markers" in legacy


def test_project_timeline_normalization_keeps_valid_entries_and_drops_bad_tracks_or_records():
    normalized = normalize_project_timeline_state({
        "timelineSelections": {
            "vocals": {"startSeconds": 1, "endSeconds": 3},
            "unknown": {"startSeconds": 0, "endSeconds": 1},
            "bass": {"startSeconds": 2, "endSeconds": 1},
        },
        "namedMarkers": {"vocals": [
            {"id": "temporary", "timeSeconds": 1, "label": "Verse"},
            {"timeSeconds": float("nan"), "label": "Bad"},
        ], "unknown": [{"timeSeconds": 1, "label": "Bad track"}]},
        "timelineSilenceRanges": {"vocals": [
            {"startSeconds": 1, "endSeconds": 2},
            {"startSeconds": 1.5, "endSeconds": 3},
            {"startSeconds": "bad", "endSeconds": 4},
        ]},
        "timelineFades": {"vocals": [
            {"regionId": "region-a", "startSeconds": 0, "endSeconds": 4, "channel": 0, "fadeInSeconds": 1, "fadeOutSeconds": 0, "fadeCurve": "linear"},
            {"regionId": "region-a", "startSeconds": 0, "endSeconds": 4, "channel": 0, "fadeInSeconds": 1, "fadeOutSeconds": 0, "fadeCurve": "linear"},
        ]},
    })
    assert normalized["timelineSelections"] == {"vocals": {"startSeconds": 1, "endSeconds": 3}}
    assert normalized["namedMarkers"]["vocals"] == [{"timeSeconds": 1, "label": "Verse", "color": ""}]
    assert normalized["timelineSilenceRanges"]["vocals"] == [{"startSeconds": 1, "endSeconds": 3}]
    assert normalized["timelineFades"] == {}


def test_project_timeline_schema_rejects_unknown_future_versions():
    with pytest.raises(HTTPException):
        migrate_project_manifest({"schemaVersion": 3})
    assert migrate_project_manifest({"timelineSelections": {}})["schemaVersion"] == 2


def test_timeline_metadata_round_trips_create_update_archive_import(client, upload_audio, storage, wav_bytes):
    folder = client.post("/api/library/folders", json={"name": "Timeline round trip"}).json()
    separated = upload_audio(filename="timeline-round-trip.wav")
    assert separated.status_code == 200, separated.text
    job = separated.json()
    create_payload = {
        "jobId": job["jobId"], "name": "Timeline project", "sourceName": "timeline-round-trip.wav",
        "mode": "simple", "engine": "mdx",
        "timelineSelections": {"vocals": {"startSeconds": 0.01, "endSeconds": 0.08}},
        "namedMarkers": {"vocals": [{"id": "runtime-marker-id", "timeSeconds": 0.03, "label": "Verse"}]},
        "loopMarkers": {"vocals": [{"id": "runtime-loop-id", "startSeconds": 0.02, "endSeconds": 0.07, "label": "Loop", "active": True}]},
        "timelineFades": {"vocals": [{
            "regionId": "vocal-region", "startSeconds": 0, "endSeconds": 0.1, "channel": 0,
            "fadeInSeconds": 0.02, "fadeOutSeconds": 0, "fadeCurve": "linear",
        }]},
    }
    created = client.post(f"/api/library/folders/{folder['id']}/projects", json=create_payload)
    assert created.status_code == 200, created.text
    project_id = created.json()["id"]
    endpoint = f"/api/library/projects/{project_id}"
    saved = client.get(endpoint).json()
    assert saved["schemaVersion"] == 2
    assert saved["timelineSelections"] == create_payload["timelineSelections"]
    assert saved["namedMarkers"]["vocals"] == [{"timeSeconds": 0.03, "label": "Verse", "color": ""}]
    assert saved["loopMarkers"]["vocals"] == [{
        "startSeconds": 0.02, "endSeconds": 0.07, "label": "Loop", "color": "", "active": True,
    }]
    assert "id" not in saved["namedMarkers"]["vocals"][0]
    assert "id" not in saved["loopMarkers"]["vocals"][0]
    duplicate = client.post(endpoint + "/duplicate", json={"name": "Timeline project copy"})
    assert duplicate.status_code == 200, duplicate.text
    copied = client.get(f"/api/library/projects/{duplicate.json()['id']}").json()
    assert copied["timelineSelections"] == saved["timelineSelections"]
    assert copied["namedMarkers"] == saved["namedMarkers"]
    assert copied["loopMarkers"] == saved["loopMarkers"]

    updated = client.put(endpoint, json={
        "name": "Timeline project updated",
        "timelineSelections": {"vocals": {"startSeconds": 0.02, "endSeconds": 0.09}, "unknown": {"startSeconds": 0, "endSeconds": 1}},
        "namedMarkers": {"vocals": [
            {"id": "fresh-runtime-id", "timeSeconds": 0.04, "label": "Chorus"},
            {"timeSeconds": "invalid", "label": "Drop this only"},
        ]},
    })
    assert updated.status_code == 200, updated.text
    archive = client.get(endpoint + "/archive")
    assert archive.status_code == 200, archive.text
    imported = client.post(
        f"/api/library/folders/{folder['id']}/projects/import",
        files={"file": ("timeline-project.zip", archive.content, "application/zip")},
    )
    assert imported.status_code == 200, imported.text
    restored = client.get(f"/api/library/projects/{imported.json()['id']}")
    assert restored.status_code == 200, restored.text
    restored_project = restored.json()
    assert restored_project["schemaVersion"] == 2
    assert restored_project["timelineSelections"] == {"vocals": {"startSeconds": 0.02, "endSeconds": 0.09}}
    assert restored_project["namedMarkers"]["vocals"] == [{"timeSeconds": 0.04, "label": "Chorus", "color": ""}]
    assert restored_project["loopMarkers"] == saved["loopMarkers"]
    assert restored_project["timelineFades"] == saved["timelineFades"]
    assert client.get(restored_project["audio"]["vocals"]).content == wav_bytes
    assert client.get(restored_project["audio"]["accompaniment"]).content == wav_bytes
    assert (project_directory(storage, {"folderId": folder["id"], "id": project_id}) / "source.wav").read_bytes() == wav_bytes


def test_v1_project_read_is_normalized_without_rewriting_manifest(client, storage, saved_project, wav_bytes):
    path = project_directory(storage, saved_project) / "project.json"
    original = json.loads(path.read_text(encoding="utf-8"))
    original["schemaVersion"] = 1
    original["markers"] = [{"legacy": True}]
    path.write_text(json.dumps(original), encoding="utf-8")
    source_before = (path.parent / "source.wav").read_bytes()

    response = client.get(f"/api/library/projects/{saved_project['id']}")
    assert response.status_code == 200, response.text
    assert response.json()["schemaVersion"] == 2
    assert response.json()["timelineSelections"] == {}
    assert "markers" not in response.json()
    on_disk = json.loads(path.read_text(encoding="utf-8"))
    assert on_disk["schemaVersion"] == 1 and on_disk["markers"] == [{"legacy": True}]
    assert (path.parent / "source.wav").read_bytes() == source_before == wav_bytes

    saved = client.put(f"/api/library/projects/{saved_project['id']}", json={"name": "Migrated on save"})
    assert saved.status_code == 200, saved.text
    persisted = json.loads(path.read_text(encoding="utf-8"))
    assert persisted["schemaVersion"] == 2 and "markers" not in persisted
    assert (path.parent / "source.wav").read_bytes() == source_before


def test_six_stem_project_saves_loads_and_exports_archive(client, upload_audio, monkeypatch, wav_bytes, fake_audio_tools):
    config = separation_routes.ENGINE_REGISTRY.get("htdemucs_6s")
    monkeypatch.setitem(config, "selectable", True)
    separated = upload_audio(mode="six_stems", engine="htdemucs_6s")
    assert separated.status_code == 200, separated.text
    job = separated.json()
    for url in job["stems"].values():
        assert client.get(url).status_code == 200
    folder = client.post("/api/library/folders", json={"name": "Six tracks"}).json()
    saved = client.post(f"/api/library/folders/{folder['id']}/projects", json={
        "jobId": job["jobId"], "name": "Six stem song", "sourceName": "song.wav",
        "mode": "six_stems", "engine": "htdemucs_6s",
        "settings": {"guitar": {"volume": 80}, "piano": {"pan": -20}},
        "timelineFades": {"vocals": [
            {"regionId": "vocal-region-1", "startSeconds": 0, "endSeconds": 1, "channel": 0, "fadeInSeconds": 0.2, "fadeOutSeconds": 0},
            {"regionId": "vocal-region-1", "startSeconds": 0, "endSeconds": 1, "channel": 1, "fadeInSeconds": 0, "fadeOutSeconds": 0.3},
        ]},
        "timelineSilenceRanges": {"vocals": [{"startSeconds": 0.25, "endSeconds": 0.75}]},
    })
    assert saved.status_code == 200, saved.text
    project = client.get(f"/api/library/projects/{saved.json()['id']}")
    assert project.status_code == 200, project.text
    assert project.json()["mode"] == "six_stems"
    assert set(project.json()["stems"]) == {"vocals", "drums", "bass", "guitar", "piano", "other"}
    assert project.json()["settings"]["guitar"]["volume"] == 80
    assert project.json()["timelineSilenceRanges"] == {
        "vocals": [{"startSeconds": 0.25, "endSeconds": 0.75}],
    }
    assert project.json()["timelineFades"]["vocals"][0]["channel"] == 0
    assert project.json()["timelineFades"]["vocals"][1]["fadeOutSeconds"] == 0.3
    refined = client.post("/api/separations/refine", json={"projectId": saved.json()["id"]})
    assert refined.status_code == 200, refined.text
    assert set(refined.json()["stems"]) == set(project.json()["stems"])
    assert fake_audio_tools[-1][fake_audio_tools[-1].index("--name") + 1] == "htdemucs_6s"
    updated = client.put(f"/api/library/projects/{saved.json()['id']}", json={
        "jobId": refined.json()["jobId"], "engine": "htdemucs_6s", "name": "Six stem song",
    })
    assert updated.status_code == 200, updated.text
    assert updated.json()["mode"] == "six_stems"
    assert set(updated.json()["stems"]) == set(project.json()["stems"])
    assert updated.json()["timelineFades"] == project.json()["timelineFades"]
    transformed = client.post("/api/transforms", json={"projectId": saved.json()["id"], "tempoRatio": 1})
    assert transformed.status_code == 200, transformed.text
    assert set(transformed.json()["stems"]) == set(project.json()["stems"])
    assert client.get(transformed.json()["stems"]["guitar"]).content == wav_bytes
    archive = client.get(f"/api/library/projects/{saved.json()['id']}/archive")
    assert archive.status_code == 200
    with zipfile.ZipFile(io.BytesIO(archive.content)) as bundle:
        assert "stems/guitar.wav" in bundle.namelist()
        assert "stems/piano.wav" in bundle.namelist()
        manifest_path = next(name for name in bundle.namelist() if name.endswith("project.json"))
        archived_manifest = json.loads(bundle.read(manifest_path))
        assert archived_manifest["timelineSilenceRanges"] == {
            "vocals": [{"startSeconds": 0.25, "endSeconds": 0.75}],
        }
        assert archived_manifest["timelineFades"] == project.json()["timelineFades"]


def test_folder_archive_contains_every_saved_project_and_audio(client, saved_project, upload_audio, wav_bytes):
    folder_id = saved_project["folderId"]
    separated = upload_audio(filename="second.wav")
    assert separated.status_code == 200, separated.text
    job = separated.json()
    second = client.post(f"/api/library/folders/{folder_id}/projects", json={
        "jobId": job["jobId"], "name": "Second song", "sourceName": "second.wav",
        "mode": "simple", "engine": "mdx",
    })
    assert second.status_code == 200, second.text

    response = client.get(f"/api/library/folders/{folder_id}/archive")
    assert response.status_code == 200, response.text
    with zipfile.ZipFile(io.BytesIO(response.content)) as bundle:
        names = set(bundle.namelist())
        assert "folder.json" in names
        for project_id in (saved_project["id"], second.json()["id"]):
            assert f"projects/{project_id}/project.json" in names
            assert f"projects/{project_id}/source.wav" in names
            assert f"projects/{project_id}/stems/vocals.wav" in names
            assert f"projects/{project_id}/stems/no_vocals.wav" in names
            assert bundle.read(f"projects/{project_id}/source.wav") == wav_bytes

    library = client.get("/api/library").json()
    folder = next(item for item in library["folders"] if item["id"] == folder_id)
    assert {project["id"] for project in folder["projects"]} == {saved_project["id"], second.json()["id"]}


def test_folder_archive_import_restores_all_projects_and_rejects_bad_zip(client, saved_project, upload_audio, wav_bytes):
    folder_id = saved_project["folderId"]
    separated = upload_audio(filename="folder-import.wav")
    assert separated.status_code == 200, separated.text
    second = client.post(f"/api/library/folders/{folder_id}/projects", json={
        "jobId": separated.json()["jobId"], "name": "Another song", "sourceName": "folder-import.wav",
        "mode": "simple", "engine": "mdx",
    })
    assert second.status_code == 200, second.text

    archive = client.get(f"/api/library/folders/{folder_id}/archive")
    assert archive.status_code == 200, archive.text
    imported = client.post("/api/library/folders/import", files={"file": ("folder.zip", archive.content, "application/zip")})
    assert imported.status_code == 200, imported.text
    restored_folder = imported.json()
    assert restored_folder["name"] == "Test mixes"
    assert restored_folder["projectCount"] == 2
    assert restored_folder["id"] != folder_id
    projects = client.get("/api/library").json()["folders"]
    restored = next(item for item in projects if item["id"] == restored_folder["id"])
    assert {project["name"] for project in restored["projects"]} == {"Test song", "Another song"}
    for project in restored["projects"]:
        opened = client.get(f"/api/library/projects/{project['id']}")
        assert opened.status_code == 200
        assert client.get(opened.json()["audio"]["vocals"]).content == wav_bytes

    before_ids = {folder["id"] for folder in projects}
    rejected = client.post("/api/library/folders/import", files={"file": ("broken.zip", b"not a zip", "application/zip")})
    assert rejected.status_code == 400
    after_ids = {folder["id"] for folder in client.get("/api/library").json()["folders"]}
    assert after_ids == before_ids


def make_archive(metadata, audio, *, include_accompaniment=True):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("project.json", json.dumps(metadata))
        archive.writestr("source.wav", audio)
        archive.writestr("stems/vocals.wav", audio)
        if include_accompaniment:
            archive.writestr("stems/no_vocals.wav", audio)
    return buffer.getvalue()


def test_save_and_reload_preserves_automation_and_tempo(client, saved_project, wav_bytes):
    endpoint = f"/api/library/projects/{saved_project['id']}"
    spatial = {
        "enabled": True, "phase": 0, "gainDb": 3.5, "stereoFocus": 0.9, "transition": 0.75,
        "speed": 1.5, "intensity": 1.3,
        "waypoints": [{"x": -0.4, "y": 0.1, "z": -0.1}, {"x": 0.4, "y": -0.1, "z": -0.1}],
    }
    curve = {
        "points": [{"time": 0, "pan": -50}, {"time": 0.1, "pan": 50}],
        "selected": 1, "activeLane": "reverb", "activeEffects": ["reverb"],
        "lanes": {"volume": [{"time": 0, "value": 75}, {"time": 0.1, "value": 80}]},
        "spatial3d": spatial,
    }
    settings = {"vocals": {"volume": "90", "pan": "-15", "muted": False, "solo": True}}
    effects = {"vocals": {"reverb": 25}}
    response = client.put(endpoint, json={
        "name": "Mix saved from Studio", "settings": settings, "effects": effects,
        "automation": {"vocals": {**curve, "timelineZoom": 2}},
        "transform": {"tempoRatio": 1.2, "pitchSemitones": 2, "pitchTrack": "accompaniment", "sourceBpm": 100, "targetBpm": 120},
    })
    assert response.status_code == 200, response.text
    saved = client.get(endpoint).json()
    assert saved["name"] == "Mix saved from Studio"
    assert saved["automation"]["vocals"] == curve
    assert saved["settings"] == settings and saved["effects"] == effects
    assert saved["transform"]["pitchTrack"] == "accompaniment"
    assert saved["transform"]["tempoRatio"] == 1.2
    assert client.get(saved["audio"]["vocals"]).content == wav_bytes

    del curve["spatial3d"]
    assert client.put(endpoint, json={"automation": {"vocals": curve}}).status_code == 200
    assert "spatial3d" not in client.get(endpoint).json()["automation"]["vocals"]


def test_automation_curves_accept_values_up_to_200(client, saved_project):
    endpoint = f"/api/library/projects/{saved_project['id']}"
    percentage_lanes = {
        "volume", "saturation", "bassBoost", "compressor", "reverb", "delay",
        "highPass", "lowPass", "width", "ducking", "chorus", "flanger", "phaser",
        "tremolo", "bitcrusher", "gate", "deEsser", "limiter", "exciter",
    }
    lanes = {name: [{"time": 0, "value": 200}] for name in percentage_lanes}
    lanes.update({"eqLow": [{"time": 0, "value": -12}], "eqMid": [{"time": 0, "value": 12}], "eqHigh": [{"time": 0, "value": 0}]})

    response = client.put(endpoint, json={"automation": {"vocals": {"points": [], "lanes": lanes}}})

    assert response.status_code == 200, response.text
    assert client.get(endpoint).json()["automation"]["vocals"]["lanes"] == lanes


def test_automation_curve_rejects_values_above_200_without_changing_project(client, storage, saved_project):
    endpoint = f"/api/library/projects/{saved_project['id']}"
    before = file_contents(storage.library)

    response = client.put(endpoint, json={"automation": {"vocals": {
        "points": [], "lanes": {"bassBoost": [{"time": 0, "value": 200.1}]},
    }}})

    assert response.status_code == 400
    assert file_contents(storage.library) == before


@pytest.mark.parametrize("invalid", [
    {"name": " "},
    {"settings": {"vocals": {"volume": 200}}},
    {"settings": {"vocals": {"muted": "false"}}},
    {"effects": {"vocals": {"reverb": 101}}},
    {"automation": {"vocals": {"points": [{"time": 0.1, "pan": 20}, {"time": 0, "pan": 20}]}}},
    {"automation": {"vocals": {"spatial3d": {"enabled": True, "phase": 0, "gainDb": 7}}}},
    {"transform": {"tempoRatio": 0.3}},
])
def test_invalid_project_update_does_not_change_disk(client, storage, saved_project, invalid):
    before = file_contents(storage.library)
    endpoint = f"/api/library/projects/{saved_project['id']}"
    assert client.put(endpoint, json=invalid).status_code == 400
    assert file_contents(storage.library) == before
    assert client.get(endpoint).json()["name"] == saved_project["name"]


def test_saving_an_unavailable_job_leaves_the_library_intact(client, storage, saved_project):
    before = file_contents(storage.library)
    response = client.post(
        f"/api/library/folders/{saved_project['folderId']}/projects",
        json={"jobId": uuid4().hex, "name": "Missing job"},
    )
    assert response.status_code == 404
    assert file_contents(storage.library) == before


def test_project_rejects_redirected_original_without_touching_its_target(storage, saved_project, tmp_path):
    project = project_directory(storage, saved_project)
    outside = tmp_path / "user-original.wav"
    outside.write_bytes(b"keep user original")
    source = project / "source.wav"
    source.unlink()
    try:
        source.symlink_to(outside)
    except (OSError, NotImplementedError) as exc:
        pytest.skip(f"Creating a Windows file symlink is unavailable: {exc}")

    with pytest.raises(StudioError):
        project_routes.project_audio(project, saved_project["stems"])
    assert outside.read_bytes() == b"keep user original"


def test_deletion_requires_exact_target_name_and_keeps_the_other_project(client, storage, saved_project):
    project_url = f"/api/library/projects/{saved_project['id']}"
    folder_url = f"/api/library/folders/{saved_project['folderId']}"
    copy_response = client.post(project_url + "/duplicate", json={"name": "Independent copy"})
    assert copy_response.status_code == 200
    duplicate = copy_response.json()
    before = file_contents(storage.library)
    assert client.request("DELETE", project_url, json={"confirmation": "wrong project"}).status_code == 409
    assert client.request("DELETE", folder_url, json={"confirmation": "wrong folder"}).status_code == 409
    assert file_contents(storage.library) == before
    assert client.request("DELETE", project_url, json={"confirmation": saved_project["name"]}).json() == {"deleted": True}
    assert client.get(project_url).status_code == 404
    assert client.get(f"/api/library/projects/{duplicate['id']}").json()["name"] == "Independent copy"


def test_legacy_archive_import_export_and_storage(client, storage, saved_project, wav_bytes):
    legacy = {"id": "first", "time": 0.05, "label": "Old marker"}
    manifest = project_directory(storage, saved_project) / "project.json"
    manifest.write_text(json.dumps({**saved_project, "markers": [legacy]}), encoding="utf-8")
    endpoint = f"/api/library/projects/{saved_project['id']}"
    assert "markers" not in client.get(endpoint).json()
    assert "markers" not in client.get("/api/library").json()["folders"][0]["projects"][0]
    archive_response = client.get(endpoint + "/archive")
    assert archive_response.status_code == 200
    with zipfile.ZipFile(io.BytesIO(archive_response.content)) as archive:
        assert "markers" not in json.loads(archive.read("project.json"))
        assert archive.read("stems/vocals.wav") == wav_bytes
    assert list(storage.scratch.iterdir()) == []
    assert json.loads(manifest.read_text(encoding="utf-8"))["markers"] == [legacy]

    source = make_archive({**saved_project, "markers": [legacy]}, wav_bytes)
    restored = client.post(
        f"/api/library/folders/{saved_project['folderId']}/projects/import",
        files={"file": ("legacy.zip", source, "application/zip")},
    )
    assert restored.status_code == 200, restored.text
    metadata = restored.json()
    assert metadata["id"] != saved_project["id"]
    assert metadata["renamed"] is True and "markers" not in metadata
    assert client.get(f"/api/library/projects/{metadata['id']}/vocals").content == wav_bytes


@pytest.mark.parametrize("expected_archive", [False, True])
def test_bad_or_incomplete_archive_leaves_existing_project_intact(client, storage, saved_project, wav_bytes, expected_archive):
    archive = make_archive(saved_project, wav_bytes, include_accompaniment=False) if expected_archive else b"not a zip file"
    before = file_contents(storage.library)
    response = client.post(
        f"/api/library/folders/{saved_project['folderId']}/projects/import",
        files={"file": ("incomplete.zip", archive, "application/zip")},
    )
    assert response.status_code == 400
    assert file_contents(storage.library) == before
    projects = project_directory(storage, saved_project).parent
    assert [item.name for item in projects.iterdir()] == [saved_project["id"]]


def test_library_quota_failure_does_not_start_a_copy(client, storage, saved_project, monkeypatch):
    monkeypatch.setattr(project_routes, "MAX_LIBRARY_BYTES", 1)
    before = file_contents(storage.library)
    assert client.post(f"/api/library/projects/{saved_project['id']}/duplicate", json={}).status_code == 507
    assert file_contents(storage.library) == before


def test_backup_recovers_a_corrupt_project_manifest(client, storage, saved_project, wav_bytes):
    endpoint = f"/api/library/projects/{saved_project['id']}"
    assert client.put(endpoint, json={"name": "New name"}).status_code == 200
    manifest = project_directory(storage, saved_project) / "project.json"
    manifest.write_bytes(b"{")
    assert client.get(endpoint).json()["name"] == saved_project["name"]
    assert json.loads(manifest.read_text(encoding="utf-8"))["id"] == saved_project["id"]
    assert client.get(endpoint + "/vocals").content == wav_bytes


def test_startup_recovers_complete_saves_and_discards_incomplete_staging(open_client, storage, saved_project, wav_bytes):
    original = project_directory(storage, saved_project)
    recovered_id = uuid4().hex
    complete = original.parent / f".save-{recovered_id}"
    shutil.copytree(original, complete)
    (complete / "project.json").write_text(
        json.dumps({**saved_project, "id": recovered_id, "name": "Recovered mix"}), encoding="utf-8"
    )
    incomplete = original.parent / f".import-{uuid4().hex}"
    incomplete.mkdir()
    (incomplete / "source.wav").write_bytes(wav_bytes)
    with open_client() as restarted:
        library = restarted.get("/api/library").json()
        assert library["recovery"] == {"restored": 1, "discarded": 1}
        assert restarted.get(f"/api/library/projects/{recovered_id}/vocals").content == wav_bytes
        assert restarted.get(f"/api/library/projects/{saved_project['id']}/vocals").content == wav_bytes
    assert not complete.exists() and not incomplete.exists()


@pytest.mark.parametrize(("legacy", "canonical"), [("fast", "mdx"), ("studio", "htdemucs")])
def test_legacy_demucs_project_engine_names_load_and_migrate_on_write(
    client, storage, saved_project, legacy, canonical,
):
    project = project_directory(storage, saved_project)
    manifest_path = project / "project.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["engine"] = legacy
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    original_audio = (project / "source.wav").read_bytes()

    loaded = client.get(f"/api/library/projects/{saved_project['id']}")

    assert loaded.status_code == 200, loaded.text
    assert loaded.json()["engine"] == canonical
    assert json.loads(manifest_path.read_text(encoding="utf-8"))["engine"] == legacy
    assert (project / "source.wav").read_bytes() == original_audio

    renamed = client.patch(f"/api/library/projects/{saved_project['id']}", json={"name": "Legacy project"})
    assert renamed.status_code == 200, renamed.text
    assert json.loads(manifest_path.read_text(encoding="utf-8"))["engine"] == canonical


@pytest.mark.parametrize("valid_state", [
    {},
    {"trackOrder": ["vocals", "drums", "bass"]},
    {"trackOrder": ["vocals"]},
    {"trackVisibility": {"vocals": True, "drums": False}},
    {"trackOrder": ["drums", "vocals"], "trackVisibility": {"vocals": False, "drums": True}},
])
def test_project_state_accepts_track_order_and_visibility(valid_state):
    validate_project_state(valid_state)


@pytest.mark.parametrize("invalid_state", [
    {"trackOrder": "vocals"},
    {"trackOrder": ["vocals", "vocals"]},
    {"trackOrder": ["vocals", "unknown-track"]},
    {"trackOrder": [123]},
    {"trackVisibility": "vocals"},
    {"trackVisibility": {"vocals": "yes"}},
    {"trackVisibility": {"vocals": 1}},
])
def test_project_state_rejects_invalid_track_order_and_visibility(invalid_state):
    with pytest.raises(HTTPException):
        validate_project_state(invalid_state)
