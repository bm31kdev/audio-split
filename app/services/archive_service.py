"""Shared ZIP archive helpers for project and folder export/import.

Centralise la création d'archives ZIP à l'export et la validation/extraction
à l'import, afin d'éviter la duplication entre les routes projets et dossiers.
"""

from __future__ import annotations

import json
import os
import shutil
import stat
import tempfile
import zipfile
from pathlib import Path

from fastapi import HTTPException
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from ..config import MIN_FREE_DISK_BYTES
from .runtime import remove_temp_file


def create_zip_archive(
    *,
    entries: list[tuple[Path, str]] | None = None,
    inline_entries: list[tuple[str, bytes]] | None = None,
    manifest_name: str,
    manifest_bytes: bytes,
    max_bytes: int,
    temp_dir: Path,
    prefix: str,
    suffix: str,
    expected_members: list[str] | None = None,
    too_large_detail: str = "This archive is too large to export as one archive.",
    disk_full_detail: str = "There is not enough temporary disk space to export this archive.",
    integrity_failed_detail: str = "The archive could not be verified after export.",
) -> Path:
    """Crée un ZIP temporaire (manifest + fichiers disque + octets en mémoire) avec vérification de taille et d'intégrité.

    Nettoie systématiquement le fichier temporaire en cas d'erreur.
    """
    if entries is None:
        entries = []
    if inline_entries is None:
        inline_entries = []
    archive_size = (
        len(manifest_bytes)
        + sum(path.stat().st_size for path, _ in entries)
        + len(b"".join(data for _, data in inline_entries))
    )
    if archive_size > max_bytes:
        raise HTTPException(413, too_large_detail)
    if shutil.disk_usage(temp_dir).free < archive_size + MIN_FREE_DISK_BYTES:
        raise HTTPException(507, disk_full_detail)

    with tempfile.NamedTemporaryFile(prefix=prefix, suffix=suffix, delete=False) as temporary_archive:
        archive_path = Path(temporary_archive.name)
    try:
        with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_STORED, allowZip64=True) as archive:
            archive.writestr(manifest_name, manifest_bytes)
            for name, data in inline_entries:
                archive.writestr(name, data)
            for path, member in entries:
                archive.write(path, arcname=member)
        if archive_path.stat().st_size > max_bytes:
            raise HTTPException(413, too_large_detail)
        expected = expected_members or [manifest_name] + [name for name, _ in inline_entries] + [member for _, member in entries]
        with zipfile.ZipFile(archive_path, "r") as archive:
            if archive.namelist() != expected or archive.testzip() is not None:
                raise HTTPException(500, integrity_failed_detail)
    except BaseException:
        remove_temp_file(archive_path)
        raise
    return archive_path


def zip_file_response(archive_path: Path, filename: str, media_type: str) -> FileResponse:
    """Retourne une FileResponse qui supprime l'archive temporaire après envoi."""
    return FileResponse(
        archive_path,
        media_type=media_type,
        filename=filename,
        background=BackgroundTask(remove_temp_file, archive_path),
    )


def validate_zip_structure(
    archive: zipfile.ZipFile,
    *,
    entity_type: str,
    max_entries: int,
    max_unpacked_bytes: int,
    max_single_file_bytes: int | None = None,
    unpacked_limit_detail: str = "Unpacked archive exceeds the size limit.",
    single_file_limit_detail: str = "A file in the archive exceeds the size limit.",
) -> list[zipfile.ZipInfo]:
    """Valide la structure d'un ZIP entrant et retourne la liste des entrées."""
    entries = archive.infolist()
    if not entries or len(entries) > max_entries:
        raise HTTPException(400, f"{entity_type.capitalize()} archive contains an invalid file list.")
    names = [entry.filename for entry in entries]
    if len(names) != len(set(names)) or any(
        "\\" in name or name.startswith("/") or any(part in {"", ".", ".."} for part in name.split("/"))
        for name in names
    ):
        raise HTTPException(400, f"{entity_type.capitalize()} archive contains unsafe file paths.")
    if any(entry.is_dir() or stat.S_ISLNK((entry.external_attr >> 16) & 0xFFFF) for entry in entries):
        raise HTTPException(400, f"{entity_type.capitalize()} archive cannot contain directories or symbolic links.")
    if any(entry.flag_bits & 0x1 for entry in entries):
        raise HTTPException(400, f"Encrypted {entity_type} archives are not supported.")
    if any(entry.compress_type not in {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED} for entry in entries):
        raise HTTPException(400, f"{entity_type.capitalize()} archive uses an unsupported compression method.")
    unpacked_bytes = sum(entry.file_size for entry in entries)
    if any(entry.file_size < 0 for entry in entries) or unpacked_bytes > max_unpacked_bytes:
        raise HTTPException(413, unpacked_limit_detail)
    if max_single_file_bytes is not None:
        if any(entry.file_size < 0 or entry.file_size > max_single_file_bytes for entry in entries):
            raise HTTPException(413, single_file_limit_detail)
    return entries


def read_zip_manifest(
    archive: zipfile.ZipFile,
    manifest_name: str,
    max_manifest_bytes: int,
    *,
    entity_type: str,
    invalid_detail: str,
) -> dict:
    """Lit et valide un manifest JSON depuis une archive ZIP."""
    manifest_entry = next((entry for entry in archive.infolist() if entry.filename == manifest_name), None)
    if not manifest_entry or manifest_entry.file_size > max_manifest_bytes:
        raise HTTPException(400, f"{entity_type.capitalize()} archive has no valid {manifest_name} manifest.")
    try:
        metadata = json.loads(archive.read(manifest_entry).decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(400, invalid_detail) from exc
    if not isinstance(metadata, dict):
        raise HTTPException(400, invalid_detail)
    return metadata


def copy_zip_member_to_staging(archive: zipfile.ZipFile, member: str, target: Path) -> int:
    """Copie un membre ZIP vers un fichier de staging, retourne le nombre d'octets copiés."""
    target.parent.mkdir(parents=True, exist_ok=True)
    copied = 0
    with archive.open(member, "r") as source_stream, target.open("xb") as target_stream:
        while chunk := source_stream.read(1024 * 1024):
            copied += len(chunk)
            target_stream.write(chunk)
        target_stream.flush()
        os.fsync(target_stream.fileno())
    return copied
