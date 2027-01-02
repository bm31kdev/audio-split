from __future__ import annotations

import json
import os
import shutil
import stat
import tempfile
import threading
from collections.abc import Callable
from contextlib import suppress
from pathlib import Path

from fastapi import HTTPException

from ..config import LIBRARY, MAX_MANIFEST_BYTES
from ..errors import ErrorCode, StudioError
from .separation_engines import normalize_engine
from .project_validation import (
    safe_id,
    strip_transient_automation_fields,  # noqa: F401 (re-exported)
    validate_folder_manifest,
    validate_mix_transform,  # noqa: F401 (re-exported)
    validate_project_manifest,
    validate_project_state,  # noqa: F401 (re-exported)
)

_MANIFEST_LOCK = threading.RLock()


def is_direct_storage_path(path: Path) -> bool:
    """Refuse paths redirected through a symbolic link or Windows junction."""
    try:
        if path.resolve() != path.absolute():
            return False
        try:
            info = path.lstat()
        except FileNotFoundError:
            return True
        reparse_flag = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
        return not stat.S_ISLNK(info.st_mode) and not (
            getattr(info, "st_file_attributes", 0) & reparse_flag
        )
    except (OSError, RuntimeError):
        return False


def require_direct_storage_path(path: Path) -> None:
    if not is_direct_storage_path(path):
        raise StudioError(ErrorCode.DISK, messages=(
            "Le stockage est inaccessible ou redirigé. Vérifiez le dossier local d’AudioSplit Studio.",
            "Storage is inaccessible or redirected. Check the local AudioSplit Studio folder.",
        ), technical=f"Could not verify local storage path: {path}")


def is_storage_file(path: Path) -> bool:
    return is_direct_storage_path(path) and path.is_file()


def clear_directory_children(directory: Path, allowed_name: Callable[[str], bool]) -> int:
    """Remove generated cache directories and leave unrelated files untouched."""
    require_direct_storage_path(directory)
    if not directory.exists():
        directory.mkdir(parents=True, exist_ok=True)
        return 0
    removed = 0
    for child in directory.iterdir():
        if not allowed_name(child.name) or not is_direct_storage_path(child) or not child.is_dir():
            continue
        if remove_direct_child_directory(directory, child):
            removed += 1
    return removed


def remove_direct_child_directory(parent: Path, child: Path, *, ignore_errors: bool = False) -> bool:
    """Remove a verified direct child directory without following redirects."""
    require_direct_storage_path(parent)
    require_direct_storage_path(child)
    if child.parent != parent or not child.is_dir():
        return False
    shutil.rmtree(child, ignore_errors=ignore_errors)
    return True


def localized(language: str, french: str, english: str) -> str:
    """Return the API message matching the interface language."""
    return english if language.lower().startswith("en") else french


def _read_json_file(path: Path) -> tuple[dict, bytes]:
    require_direct_storage_path(path)
    with path.open("rb") as source:
        encoded = source.read(MAX_MANIFEST_BYTES + 1)
    if len(encoded) > MAX_MANIFEST_BYTES:
        raise ValueError("metadata exceeds the size limit")
    payload = json.loads(encoded.decode("utf-8"))
    if not isinstance(payload, dict):
        raise ValueError("metadata is not a JSON object")
    return payload, encoded


def read_json(path: Path, *, validate: Callable[[dict], None] | None = None, recover: bool = True) -> dict:
    failure = None
    with _MANIFEST_LOCK:
        require_direct_storage_path(path)
        candidates = (path, path.with_suffix(path.suffix + ".bak")) if recover else (path,)
        for candidate in candidates:
            try:
                payload, encoded = _read_json_file(candidate)
                if validate is not None:
                    validate(payload)
            except (FileNotFoundError, ValueError, HTTPException) as exc:
                failure = exc
                continue
            if candidate != path:
                # Restore only a validated backup and preserve its exact bytes.
                temporary = _write_manifest_temp(path, encoded, ".tmp")
                try:
                    os.replace(temporary, path)
                finally:
                    with suppress(OSError):
                        temporary.unlink(missing_ok=True)
            return payload
    raise StudioError(ErrorCode.FILE, status=500, messages=(
        "Les données du projet et leur copie de secours sont illisibles.",
        "The project data and its backup are unreadable.",
    ), technical=f"Could not read the local manifest: {path}") from failure


def write_json_atomic(path: Path, payload: dict, keep_backup: bool = True) -> None:
    """Flush complete primary and backup files before replacing either on disk."""
    encoded = json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False).encode("utf-8")
    if len(encoded) > MAX_MANIFEST_BYTES:
        raise HTTPException(413, "The project manifest exceeds the supported size.")
    with _MANIFEST_LOCK:
        require_direct_storage_path(path)
        temporary = _write_manifest_temp(path, encoded, ".tmp")
        try:
            if keep_backup:
                try:
                    _, previous = _read_json_file(path)
                except (FileNotFoundError, ValueError):
                    # A missing or corrupt primary must never overwrite a good backup.
                    previous = None
                if previous is not None:
                    backup = path.with_suffix(path.suffix + ".bak")
                    require_direct_storage_path(backup)
                    backup_temporary = _write_manifest_temp(path, previous, ".bak.tmp")
                    try:
                        os.replace(backup_temporary, backup)
                    finally:
                        with suppress(OSError):
                            backup_temporary.unlink(missing_ok=True)
            os.replace(temporary, path)
        finally:
            with suppress(OSError):
                temporary.unlink(missing_ok=True)


def _write_manifest_temp(path: Path, encoded: bytes, suffix: str) -> Path:
    fd, filename = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=suffix)
    temporary = Path(filename)
    try:
        with os.fdopen(fd, "wb") as target:
            target.write(encoded)
            target.flush()
            os.fsync(target.fileno())
    except BaseException:
        with suppress(OSError):
            temporary.unlink(missing_ok=True)
        raise
    return temporary


def read_folder_manifest(folder: Path) -> dict:
    return read_json(folder / "folder.json", validate=lambda payload: validate_folder_manifest(payload, folder))


def read_project_manifest(directory: Path, *, expected_id: str | None = None, recover: bool = True) -> dict:
    project_id = Path(expected_id) if expected_id is not None else directory
    manifest = read_json(
        directory / "project.json", recover=recover,
        validate=lambda payload: validate_project_manifest(payload, project_id, directory.parent.parent.name),
    )
    manifest = validate_project_manifest(manifest, project_id, directory.parent.parent.name)
    # Old Fast/Studio projects keep loading while the app uses canonical IDs internally.
    manifest["engine"] = normalize_engine(manifest["engine"])
    return manifest


def has_manifest(path: Path) -> bool:
    return is_storage_file(path) or is_storage_file(path.with_suffix(path.suffix + ".bak"))


def folder_path(folder_id: str) -> Path:
    if not safe_id(folder_id):
        raise HTTPException(404, "Folder not found.")
    require_direct_storage_path(LIBRARY)
    path = LIBRARY / folder_id
    if not is_direct_storage_path(path) or not has_manifest(path / "folder.json"):
        raise HTTPException(404, "Folder not found.")
    read_folder_manifest(path)
    return path


def project_path(project_id: str) -> Path:
    if not safe_id(project_id):
        raise HTTPException(404, "Project not found.")
    require_direct_storage_path(LIBRARY)
    for folder in LIBRARY.iterdir():
        if not safe_id(folder.name) or not is_direct_storage_path(folder):
            continue
        projects = folder / "projects"
        if not is_direct_storage_path(projects) or not projects.is_dir():
            continue
        candidate = projects / project_id
        if is_direct_storage_path(candidate) and candidate.is_dir() and has_manifest(candidate / "project.json"):
            read_project_manifest(candidate)
            return candidate
    raise HTTPException(404, "Project not found.")


