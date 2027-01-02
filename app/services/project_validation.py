"""Validation for persisted project and folder manifests."""

import json
import math
import re

from pathlib import Path

from fastapi import HTTPException

from .separation_engines import SUPPORTED_ENGINES

PROJECT_SCHEMA_VERSION = 2
PROJECT_TRACKS = {"vocals", "accompaniment", "drums", "bass", "guitar", "piano", "other"}
FADE_CURVES = {"linear", "exponential", "equal-power"}


def _finite_number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def normalize_project_timeline_state(payload: dict) -> dict:
    """Keep valid per-track timeline metadata and discard malformed entries."""
    normalized = dict(payload)

    selections = {}
    raw_selections = payload.get("timelineSelections")
    if isinstance(raw_selections, dict):
        for track, selection in raw_selections.items():
            if track not in PROJECT_TRACKS or not isinstance(selection, dict):
                continue
            start, end = selection.get("startSeconds"), selection.get("endSeconds")
            if _finite_number(start) and _finite_number(end) and start >= 0 and end > start:
                selections[track] = {"startSeconds": start, "endSeconds": end}
    normalized["timelineSelections"] = selections

    named_markers = {}
    raw_named = payload.get("namedMarkers")
    if isinstance(raw_named, dict):
        for track, items in raw_named.items():
            if track not in PROJECT_TRACKS or not isinstance(items, list):
                continue
            kept = []
            for item in items[:10_000]:
                if not isinstance(item, dict):
                    continue
                time_value, label, color = item.get("timeSeconds"), item.get("label"), item.get("color", "")
                if not _finite_number(time_value) or time_value < 0 or not isinstance(label, str):
                    continue
                if color is not None and not isinstance(color, str):
                    continue
                kept.append({"timeSeconds": time_value, "label": label[:60], "color": color or ""})
            if kept:
                named_markers[track] = kept
    normalized["namedMarkers"] = named_markers

    loop_markers = {}
    raw_loops = payload.get("loopMarkers")
    if isinstance(raw_loops, dict):
        for track, items in raw_loops.items():
            if track not in PROJECT_TRACKS or not isinstance(items, list):
                continue
            kept = []
            for item in items[:10_000]:
                if not isinstance(item, dict):
                    continue
                start, end = item.get("startSeconds"), item.get("endSeconds")
                label, color, active = item.get("label"), item.get("color", ""), item.get("active", True)
                if (not _finite_number(start) or not _finite_number(end) or start < 0 or end <= start
                        or not isinstance(label, str) or (color is not None and not isinstance(color, str))
                        or not isinstance(active, bool)):
                    continue
                kept.append({"startSeconds": start, "endSeconds": end, "label": label[:60],
                             "color": color or "", "active": active})
            if kept:
                loop_markers[track] = kept
    normalized["loopMarkers"] = loop_markers

    silence_ranges = {}
    raw_silences = payload.get("timelineSilenceRanges")
    if isinstance(raw_silences, dict):
        for track, items in raw_silences.items():
            if track not in PROJECT_TRACKS or not isinstance(items, list):
                continue
            ranges = []
            for item in items[:10_000]:
                if not isinstance(item, dict):
                    continue
                start, end = item.get("startSeconds"), item.get("endSeconds")
                if _finite_number(start) and _finite_number(end) and start >= 0 and end > start:
                    ranges.append({"startSeconds": start, "endSeconds": end})
            merged = []
            for region in sorted(ranges, key=lambda value: value["startSeconds"]):
                if merged and region["startSeconds"] <= merged[-1]["endSeconds"]:
                    merged[-1]["endSeconds"] = max(merged[-1]["endSeconds"], region["endSeconds"])
                else:
                    merged.append(region)
            if merged:
                silence_ranges[track] = merged
    normalized["timelineSilenceRanges"] = silence_ranges

    fades = {}
    raw_fades = payload.get("timelineFades")
    if isinstance(raw_fades, dict):
        for track, items in raw_fades.items():
            if track not in PROJECT_TRACKS or not isinstance(items, list):
                continue
            kept = []
            bounds_by_region = {}
            channels = set()
            invalid_regions = set()
            for item in items[:10_000]:
                if not isinstance(item, dict):
                    continue
                region_id, channel = item.get("regionId"), item.get("channel")
                start, end = item.get("startSeconds"), item.get("endSeconds")
                fade_in, fade_out = item.get("fadeInSeconds"), item.get("fadeOutSeconds")
                curve = item.get("fadeCurve", "equal-power")
                if (not isinstance(region_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", region_id)
                        or isinstance(channel, bool) or not isinstance(channel, int) or not 0 <= channel < 8
                        or any(not _finite_number(value) for value in (start, end, fade_in, fade_out))
                        or start < 0 or end <= start or fade_in < 0 or fade_out < 0
                        or fade_in + fade_out > end - start or fade_in + fade_out == 0
                        or not isinstance(curve, str) or curve not in FADE_CURVES):
                    continue
                previous = bounds_by_region.setdefault(region_id, (start, end))
                channel_key = (region_id, channel)
                if previous != (start, end) or channel_key in channels:
                    invalid_regions.add(region_id)
                    continue
                channels.add(channel_key)
                kept.append({"regionId": region_id, "startSeconds": start, "endSeconds": end,
                             "channel": channel, "fadeInSeconds": fade_in, "fadeOutSeconds": fade_out,
                             "fadeCurve": curve})
            kept = [fade for fade in kept if fade["regionId"] not in invalid_regions]
            if kept:
                fades[track] = sorted(kept, key=lambda fade: (fade["startSeconds"], fade["endSeconds"], fade["regionId"], fade["channel"]))
    normalized["timelineFades"] = fades
    return normalized


def migrate_project_manifest(payload: dict) -> dict:
    """Return a validated canonical manifest without changing the source mapping."""
    version = payload.get("schemaVersion", 1)
    if isinstance(version, bool) or not isinstance(version, int) or version not in {1, PROJECT_SCHEMA_VERSION}:
        raise HTTPException(400, "Project uses an unsupported schema version.")
    migrated = dict(payload)
    # The former generic `markers` field had a different shape and was already
    # intentionally omitted by project reads and archive imports.
    migrated.pop("markers", None)
    migrated["schemaVersion"] = PROJECT_SCHEMA_VERSION
    return normalize_project_timeline_state(migrated)


def validate_project_state(payload: dict) -> None:
    """Reject malformed or oversized mixer state before it reaches a manifest."""
    allowed_tracks = {"vocals", "accompaniment", "drums", "bass", "guitar", "piano", "other"}
    try:
        serialized_size = len(json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8"))
    except (TypeError, ValueError):
        raise HTTPException(400, "Project state contains values that cannot be saved.") from None
    if serialized_size > 2_000_000:
        raise HTTPException(413, "Project mixer settings are too large.")

    settings = payload.get("settings", {})
    effects = payload.get("effects", {})
    automation = payload.get("automation", {})
    smoothing = payload.get("smoothing", {})
    silence_ranges = payload.get("timelineSilenceRanges", {})
    timeline_fades = payload.get("timelineFades", {})
    timeline_selections = payload.get("timelineSelections", {})
    named_markers = payload.get("namedMarkers", {})
    loop_markers = payload.get("loopMarkers", {})
    if not all(isinstance(value, dict) for value in (settings, effects, automation, smoothing, silence_ranges, timeline_fades, timeline_selections, named_markers, loop_markers)):
        raise HTTPException(400, "Project settings, effects, automation, and smoothing must be JSON objects.")

    for track, selection in timeline_selections.items():
        if (track not in PROJECT_TRACKS or not isinstance(selection, dict)
                or set(selection) != {"startSeconds", "endSeconds"}
                or not _finite_number(selection.get("startSeconds"))
                or not _finite_number(selection.get("endSeconds"))
                or selection["startSeconds"] < 0 or selection["endSeconds"] <= selection["startSeconds"]):
            raise HTTPException(400, "Project contains invalid timeline selections.")

    for track, ranges in silence_ranges.items():
        if track not in allowed_tracks or not isinstance(ranges, list) or len(ranges) > 10_000:
            raise HTTPException(400, "Project contains invalid timeline edits.")
        previous_end = -1.0
        for region in ranges:
            if not isinstance(region, dict) or set(region) != {"startSeconds", "endSeconds"}:
                raise HTTPException(400, "Project contains invalid timeline edit bounds.")
            start, end = region.get("startSeconds"), region.get("endSeconds")
            if (isinstance(start, bool) or isinstance(end, bool)
                    or not isinstance(start, (int, float)) or not isinstance(end, (int, float))
                    or not math.isfinite(start) or not math.isfinite(end)
                    or start < previous_end or start < 0 or end <= start):
                raise HTTPException(400, "Project contains invalid timeline edit bounds.")
            previous_end = end

    for track, fades in timeline_fades.items():
        if track not in allowed_tracks or not isinstance(fades, list) or len(fades) > 10_000:
            raise HTTPException(400, "Project contains invalid timeline fades.")
        regions: dict[str, tuple[float, float]] = {}
        channels: set[tuple[str, int]] = set()
        for fade in fades:
            expected = {"regionId", "startSeconds", "endSeconds", "channel", "fadeInSeconds", "fadeOutSeconds"}
            allowed_extra = {"fadeCurve"}
            if not isinstance(fade, dict) or not expected.issubset(fade.keys()) or not set(fade.keys()).issubset(expected | allowed_extra):
                raise HTTPException(400, "Project contains invalid timeline fade fields.")
            region_id = fade.get("regionId")
            channel = fade.get("channel")
            if (not isinstance(region_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", region_id)
                    or isinstance(channel, bool) or not isinstance(channel, int) or not 0 <= channel < 8):
                raise HTTPException(400, "Project contains an invalid timeline fade channel or region ID.")
            numeric = [fade.get(key) for key in ("startSeconds", "endSeconds", "fadeInSeconds", "fadeOutSeconds")]
            if any(isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) for value in numeric):
                raise HTTPException(400, "Project contains invalid timeline fade times.")
            start, end, fade_in, fade_out = numeric
            if (start < 0 or end <= start or fade_in < 0 or fade_out < 0
                    or fade_in + fade_out > end - start or fade_in + fade_out == 0):
                raise HTTPException(400, "Project contains out-of-range timeline fades.")
            previous_bounds = regions.setdefault(region_id, (start, end))
            if previous_bounds != (start, end) or (region_id, channel) in channels:
                raise HTTPException(400, "Project contains conflicting region/channel fades.")
            channels.add((region_id, channel))

    track_order = payload.get("trackOrder")
    if track_order is not None:
        if not isinstance(track_order, list) or len(track_order) > len(allowed_tracks):
            raise HTTPException(400, "Project contains an invalid track order.")
        if (len(set(track_order)) != len(track_order)
            or any(not isinstance(t, str) or t not in allowed_tracks for t in track_order)):
            raise HTTPException(400, "Project contains an invalid track order.")

    track_visibility = payload.get("trackVisibility")
    if track_visibility is not None:
        if not isinstance(track_visibility, dict):
            raise HTTPException(400, "Project track visibility must be an object.")
        for visible in track_visibility.values():
            if not isinstance(visible, bool):
                raise HTTPException(400, "Project track visibility values must be booleans.")

    if set(smoothing) - {"enabled", "intensity", "preserveClarity", "preserveTransients"}:
        raise HTTPException(400, "Project contains unknown smoothing settings.")
    if "enabled" in smoothing and not isinstance(smoothing["enabled"], bool):
        raise HTTPException(400, "Invalid smoothing enabled value in project settings.")
    if "intensity" in smoothing:
        intensity = smoothing["intensity"]
        if isinstance(intensity, bool) or not isinstance(intensity, (int, float)) or not 0 <= intensity <= 100:
            raise HTTPException(400, "Invalid smoothing intensity in project settings.")
    for key in ("preserveClarity", "preserveTransients"):
        if key in smoothing and not isinstance(smoothing[key], bool):
            raise HTTPException(400, f"Invalid {key} value in project smoothing settings.")

    for track, values in settings.items():
        if track not in allowed_tracks or not isinstance(values, dict):
            raise HTTPException(400, "Project contains invalid track settings.")
        if set(values) - {"volume", "pan", "muted", "solo"}:
            raise HTTPException(400, "Project contains unknown track settings.")
        for key, low, high in (("volume", 0, 150), ("pan", -100, 100)):
            value = values.get(key)
            if value is not None:
                if isinstance(value, bool):
                    raise HTTPException(400, f"Invalid {key} value in project settings.")
                try:
                    numeric = float(value)
                except (TypeError, ValueError):
                    raise HTTPException(400, f"Invalid {key} value in project settings.") from None
                if not (-float("inf") < numeric < float("inf")) or not low <= numeric <= high:
                    raise HTTPException(400, f"Invalid {key} value in project settings.")
        if "muted" in values and not isinstance(values["muted"], bool):
            raise HTTPException(400, "Invalid mute value in project settings.")
        if "solo" in values and not isinstance(values["solo"], bool):
            raise HTTPException(400, "Invalid solo value in project settings.")

    effect_keys = {"saturation", "bassBoost", "compressor", "eqLow", "eqMid", "eqHigh", "reverb", "delay", "vocalHighEcho", "vocalLowEcho", "highPass", "lowPass", "width", "ducking", "chorus", "flanger", "phaser", "tremolo", "bitcrusher", "gate", "deEsser", "limiter", "exciter"}
    automation_effects = {"eq", "filters", "compressor", "reverb", "delay", "vocalHighEcho", "vocalLowEcho", "width", "ducking", "saturation", "bassBoost", "chorus", "flanger", "phaser", "tremolo", "bitcrusher", "gate", "deEsser", "limiter", "exciter"}
    for track, values in effects.items():
        if track not in allowed_tracks or not isinstance(values, dict):
            raise HTTPException(400, "Project contains invalid track effects.")
        for key, value in values.items():
            if key not in effect_keys or isinstance(value, bool) or not isinstance(value, (int, float)):
                raise HTTPException(400, "Project contains an invalid effect value.")
            low, high = (-12, 12) if key in {"eqLow", "eqMid", "eqHigh"} else (0, 200) if key == "width" else (0, 100)
            if not (-float("inf") < value < float("inf")) or not low <= value <= high:
                raise HTTPException(400, "Project contains an out-of-range effect value.")

    for track, state in automation.items():
        if track not in allowed_tracks or not isinstance(state, dict) or not isinstance(state.get("points", []), list):
            raise HTTPException(400, "Project contains invalid pan automation.")
        if set(state) - {"points", "selected", "lanes", "activeLane", "activeEffects", "spatial3d"}:
            raise HTTPException(400, "Project contains unknown pan automation settings.")
        spatial = state.get("spatial3d")
        if spatial is not None:
            options = {"speed": (0.5, 4), "intensity": (0.6, 1.8), "gainDb": (-6, 6),
                       "stereoFocus": (0, 1), "transition": (0, 1)}
            if (not isinstance(spatial, dict) or spatial.get("enabled") is not True
                    or set(spatial) - {"enabled", "phase", "waypoints", "bends", *options}):
                raise HTTPException(400, "Project contains invalid spatial audio settings.")
            phase = spatial.get("phase")
            if isinstance(phase, bool):
                raise HTTPException(400, "Project contains invalid spatial audio settings.")
            try:
                phase = float(phase)
            except (TypeError, ValueError):
                raise HTTPException(400, "Project contains invalid spatial audio settings.") from None
            if not math.isfinite(phase) or not 0 <= phase <= 1:
                raise HTTPException(400, "Project contains invalid spatial audio settings.")
            for option, (low, high) in options.items():
                if option not in spatial:
                    continue
                value = spatial[option]
                if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
                    raise HTTPException(400, "Project contains invalid spatial audio settings.")
            waypoints = spatial.get("waypoints")
            if waypoints is not None:
                if not isinstance(waypoints, list) or not 1 <= len(waypoints) <= 5:
                    raise HTTPException(400, "Project contains invalid spatial audio waypoints.")
                for waypoint in waypoints:
                    if not isinstance(waypoint, dict) or set(waypoint) != {"x", "y", "z"}:
                        raise HTTPException(400, "Project contains invalid spatial audio waypoints.")
                    for axis in ("x", "y", "z"):
                        coordinate = waypoint.get(axis)
                        if isinstance(coordinate, bool):
                            raise HTTPException(400, "Project contains invalid spatial audio waypoints.")
                        try:
                            coordinate = float(coordinate)
                        except (TypeError, ValueError):
                            raise HTTPException(400, "Project contains invalid spatial audio waypoints.") from None
                        if not math.isfinite(coordinate) or not -1 <= coordinate <= 1:
                            raise HTTPException(400, "Project contains invalid spatial audio waypoints.")
            bends = spatial.get("bends")
            if bends is not None:
                if not isinstance(bends, list) or not isinstance(waypoints, list) or len(bends) != len(waypoints):
                    raise HTTPException(400, "Project contains invalid spatial audio curve settings.")
                for bend in bends:
                    if not isinstance(bend, dict) or set(bend) != {"x", "y", "z"}:
                        raise HTTPException(400, "Project contains invalid spatial audio curve settings.")
                    for axis in ("x", "y", "z"):
                        coordinate = bend.get(axis)
                        if isinstance(coordinate, bool):
                            raise HTTPException(400, "Project contains invalid spatial audio curve settings.")
                        try:
                            coordinate = float(coordinate)
                        except (TypeError, ValueError):
                            raise HTTPException(400, "Project contains invalid spatial audio curve settings.") from None
                        if not math.isfinite(coordinate) or not -0.7 <= coordinate <= 0.7:
                            raise HTTPException(400, "Project contains invalid spatial audio curve settings.")
        active_lane = state.get("activeLane", "pan")
        if not isinstance(active_lane, str) or active_lane not in {"pan", "volume", *effect_keys}:
            raise HTTPException(400, "Project contains an invalid active automation lane.")
        active_effects = state.get("activeEffects", [])
        if not isinstance(active_effects, list) or any(not isinstance(effect, str) or effect not in automation_effects for effect in active_effects) or len(active_effects) != len(set(active_effects)):
            raise HTTPException(400, "Project contains invalid active automation effects.")
        points = state.get("points", [])
        if len(points) > 10_000:
            raise HTTPException(400, "Project contains too many automation points.")
        previous_time = None
        for point in points:
            if not isinstance(point, dict) or set(point) != {"time", "pan"}:
                raise HTTPException(400, "Project contains an invalid automation point.")
            if isinstance(point.get("time"), bool) or isinstance(point.get("pan"), bool):
                raise HTTPException(400, "Project contains an invalid automation point.")
            try:
                time_value, pan_value = float(point["time"]), float(point["pan"])
            except (KeyError, TypeError, ValueError):
                raise HTTPException(400, "Project contains an invalid automation point.") from None
            if not (0 <= time_value < float("inf") and -100 <= pan_value <= 100):
                raise HTTPException(400, "Project contains an out-of-range automation point.")
            if previous_time is not None and time_value <= previous_time:
                raise HTTPException(400, "Automation points must be ordered by time.")
            previous_time = time_value
        selected = state.get("selected", 0)
        if isinstance(selected, bool) or not isinstance(selected, int) or (points and not 0 <= selected < len(points)) or (not points and selected != 0):
            raise HTTPException(400, "Project contains an invalid automation selection.")
        lanes = state.get("lanes", {})
        lane_keys = {"volume", *effect_keys}
        if not isinstance(lanes, dict) or set(lanes) - lane_keys:
            raise HTTPException(400, "Project contains invalid parameter automation.")
        for parameter, lane_points in lanes.items():
            if not isinstance(lane_points, list) or len(lane_points) > 10_000:
                raise HTTPException(400, "Project contains too many parameter automation points.")
            low, high = (-12, 12) if parameter in {"eqLow", "eqMid", "eqHigh"} else (0, 200)
            previous_time = None
            for point in lane_points:
                if not isinstance(point, dict) or set(point) != {"time", "value"} or isinstance(point.get("time"), bool) or isinstance(point.get("value"), bool):
                    raise HTTPException(400, "Project contains an invalid parameter automation point.")
                try:
                    time_value, value = float(point["time"]), float(point["value"])
                except (KeyError, TypeError, ValueError):
                    raise HTTPException(400, "Project contains an invalid parameter automation point.") from None
                if not (0 <= time_value < float("inf") and low <= value <= high):
                    raise HTTPException(400, "Project contains an out-of-range parameter automation point.")
                if previous_time is not None and time_value <= previous_time:
                    raise HTTPException(400, "Parameter automation points must be ordered by time.")
                previous_time = time_value

    # Optional fields written by the frontend (track-state.savePayload).
    # They are absent from legacy manifests and must remain optional.
    timeline_offsets = payload.get("timelineOffsets")
    if timeline_offsets is not None:
        if not isinstance(timeline_offsets, dict):
            raise HTTPException(400, "Project timeline offsets must be an object.")
        for track, offset in timeline_offsets.items():
            if track not in allowed_tracks:
                raise HTTPException(400, "Project timeline offsets contain an invalid track.")
            if (isinstance(offset, bool) or not isinstance(offset, (int, float))
                    or not math.isfinite(offset) or offset < 0):
                raise HTTPException(400, "Project timeline offsets contain an invalid offset.")

    mono_mode = payload.get("monoMode")
    if mono_mode is not None and not isinstance(mono_mode, bool):
        raise HTTPException(400, "Project mono mode must be a boolean.")

    if named_markers is not None:
        for track, markers in named_markers.items():
            if track not in allowed_tracks:
                raise HTTPException(400, "Project named markers contain an invalid track.")
            if not isinstance(markers, list) or len(markers) > 10_000:
                raise HTTPException(400, "Project named markers contain too many entries.")
            for marker in markers:
                if not isinstance(marker, dict) or set(marker) - {"timeSeconds", "label", "color"}:
                    raise HTTPException(400, "Project named markers contain invalid fields.")
                time_seconds = marker.get("timeSeconds")
                if (isinstance(time_seconds, bool) or not isinstance(time_seconds, (int, float))
                        or not math.isfinite(time_seconds) or time_seconds < 0):
                    raise HTTPException(400, "Project named markers contain an invalid time.")
                label = marker.get("label")
                if not isinstance(label, str):
                    raise HTTPException(400, "Project named markers contain an invalid label.")
                color = marker.get("color")
                if color is not None and not isinstance(color, str):
                    raise HTTPException(400, "Project named markers contain an invalid color.")

    if loop_markers is not None:
        if not isinstance(loop_markers, dict):
            raise HTTPException(400, "Project loop markers must be an object.")
        for track, loops in loop_markers.items():
            if track not in allowed_tracks:
                raise HTTPException(400, "Project loop markers contain an invalid track.")
            if not isinstance(loops, list) or len(loops) > 10_000:
                raise HTTPException(400, "Project loop markers contain too many entries.")
            for loop in loops:
                if not isinstance(loop, dict) or set(loop) - {"startSeconds", "endSeconds", "label", "color", "active"}:
                    raise HTTPException(400, "Project loop markers contain invalid fields.")
                start_seconds = loop.get("startSeconds")
                end_seconds = loop.get("endSeconds")
                if (isinstance(start_seconds, bool) or isinstance(end_seconds, bool)
                        or not isinstance(start_seconds, (int, float)) or not isinstance(end_seconds, (int, float))
                        or not math.isfinite(start_seconds) or not math.isfinite(end_seconds)
                        or start_seconds < 0 or end_seconds <= start_seconds):
                    raise HTTPException(400, "Project loop markers contain invalid times.")
                label = loop.get("label")
                if not isinstance(label, str):
                    raise HTTPException(400, "Project loop markers contain an invalid label.")
                color = loop.get("color")
                if color is not None and not isinstance(color, str):
                    raise HTTPException(400, "Project loop markers contain an invalid color.")
                active = loop.get("active")
                if active is not None and not isinstance(active, bool):
                    raise HTTPException(400, "Project loop markers contain an invalid active flag.")


def strip_transient_automation_fields(payload: dict) -> dict:
    """Drop UI-only automation metadata before persisting project state."""
    if not isinstance(payload, dict):
        return payload
    automation = payload.get("automation")
    if not isinstance(automation, dict):
        return payload
    allowed = {"points", "selected", "lanes", "activeLane", "activeEffects", "spatial3d"}
    cleaned = {
        track: ({key: value for key, value in state.items() if key in allowed} if isinstance(state, dict) else state)
        for track, state in automation.items()
    }
    return {**payload, "automation": cleaned}


def validate_mix_transform(payload: dict | None) -> dict:
    """Validate persisted tempo and pitch settings independently of audio files."""
    if payload is None:
        payload = {}
    if not isinstance(payload, dict) or set(payload) - {"tempoRatio", "pitchSemitones", "pitchTrack", "sourceBpm", "targetBpm", "sourceKey", "targetKey"}:
        raise HTTPException(400, "Project contains invalid tempo or pitch settings.")
    values = {}
    for key, default, low, high in (("tempoRatio", 1, 0.5, 2), ("pitchSemitones", 0, -12, 12)):
        value = payload.get(key, default)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not low <= value <= high:
            raise HTTPException(400, f"Project contains an invalid {key} value.")
        values[key] = float(value) if key == "tempoRatio" else int(value)
    for key in ("sourceBpm", "targetBpm"):
        value = payload.get(key)
        if value is not None and (isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 40 <= value <= 240):
            raise HTTPException(400, f"Project contains an invalid {key} value.")
        values[key] = float(value) if value is not None else None
    valid_keys = {f"{note} {mode}" for note in ("C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B") for mode in ("major", "minor")}
    for key in ("sourceKey", "targetKey"):
        value = payload.get(key)
        if value is not None and (not isinstance(value, str) or value not in valid_keys):
            raise HTTPException(400, f"Project contains an invalid {key} value.")
        values[key] = value
    pitch_track = payload.get("pitchTrack")
    if pitch_track is not None and (not isinstance(pitch_track, str) or pitch_track not in {"vocals", "accompaniment", "drums", "bass", "other"}):
        raise HTTPException(400, "Project contains an invalid pitchTrack value.")
    values["pitchTrack"] = pitch_track
    return values


def safe_id(value: str) -> bool:
    return isinstance(value, str) and bool(re.fullmatch(r"[0-9a-f]{32}", value))


def validate_folder_manifest(payload: dict, folder_dir: Path) -> None:
    folder_id, name, created_at = payload.get("id"), payload.get("name"), payload.get("createdAt")
    if not isinstance(folder_id, str) or not safe_id(folder_id) or folder_id != folder_dir.name:
        raise HTTPException(500, "Local folder metadata has an invalid identifier.")
    if not isinstance(name, str) or not name.strip() or len(name) > 80:
        raise HTTPException(500, "Local folder metadata has an invalid name.")
    if not isinstance(created_at, str) or not created_at:
        raise HTTPException(500, "Local folder metadata has an invalid creation date.")


def validate_project_manifest(payload: dict, project_dir: Path, folder_id: str) -> dict:
    payload = migrate_project_manifest(payload)
    project_id = payload.get("id")
    if not isinstance(project_id, str) or not safe_id(project_id) or project_id != project_dir.name:
        raise HTTPException(500, "Local project metadata has an invalid identifier.")
    if payload.get("folderId") != folder_id:
        raise HTTPException(500, "Local project metadata has an invalid folder reference.")
    name, source_name = payload.get("name"), payload.get("sourceName", "")
    if not isinstance(name, str) or not name.strip() or len(name) > 120:
        raise HTTPException(500, "Local project metadata has an invalid name.")
    if not isinstance(source_name, str) or len(source_name) > 1024:
        raise HTTPException(500, "Local project metadata has an invalid source filename.")
    mode, engine, stems = payload.get("mode"), payload.get("engine"), payload.get("stems")
    if not isinstance(mode, str) or mode not in {"simple", "detailed", "six_stems"} or not isinstance(engine, str) or engine not in SUPPORTED_ENGINES:
        raise HTTPException(500, "Local project metadata has invalid separation settings.")
    expected_stems = {
        "simple": {"vocals", "accompaniment"},
        "detailed": {"vocals", "drums", "bass", "other"},
        "six_stems": {"vocals", "drums", "bass", "guitar", "piano", "other"},
    }[mode]
    if not isinstance(stems, list) or any(not isinstance(stem, str) for stem in stems) or len(stems) != len(expected_stems) or set(stems) != expected_stems:
        raise HTTPException(500, "Local project metadata has an invalid stem list.")
    for field in ("createdAt", "updatedAt"):
        if not isinstance(payload.get(field), str) or not payload[field]:
            raise HTTPException(500, f"Local project metadata has an invalid {field} value.")
    try:
        validate_project_state({key: payload.get(key, {}) for key in (
            "settings", "effects", "automation", "smoothing", "timelineSelections",
            "namedMarkers", "loopMarkers", "timelineSilenceRanges", "timelineFades",
        )})
        validate_mix_transform(payload.get("transform", {}))
    except HTTPException as exc:
        raise HTTPException(500, "Local project mixer settings are invalid.") from exc
    return payload
