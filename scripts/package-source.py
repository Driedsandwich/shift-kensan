"""追跡済みの通常ファイルとそのハッシュ一覧を配布用ZIPにまとめる。"""

import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
from tempfile import TemporaryDirectory
from unicodedata import category
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

MANIFEST = Path("SOURCE-MANIFEST.json")
DENIED_PARTS = {
    ".git", ".vercel", ".ssh", ".aws", ".gnupg", "node_modules", "dist", "__pycache__",
}
DENIED_SUFFIXES = (".pem", ".key", ".p12", ".pfx")


def check_name(name):
    parts = re.split(r"[/\\]", name)
    if (
        "\\" in name
        or any(category(char) == "Cc" for char in name)
        or any(part in {"", ".", ".."} or re.match(r"^[A-Za-z]:", part) for part in parts)
    ):
        raise ValueError(f"配布できない名前が含まれています: {name!r}")
    return name


def checked_path(root, relative):
    path = root
    for part in relative.parts[:-1]:
        path = path / part
        if not stat.S_ISDIR(path.lstat().st_mode):
            raise ValueError(f"通常のディレクトリが必要です: {relative}")
    path = root / relative
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError(f"通常ファイルが必要です: {relative}")
    path.resolve(strict=True).relative_to(root)
    return path


def tracked_files(root):
    records = subprocess.check_output(["git", "ls-files", "--stage", "-z"], cwd=root)
    files = []
    for record in records.split(b"\0"):
        if not record:
            continue
        metadata, name = record.split(b"\t", 1)
        mode, _, stage = metadata.split(b" ")
        relative = Path(check_name(os.fsdecode(name)))
        if mode not in {b"100644", b"100755"} or stage != b"0":
            raise ValueError(f"通常ファイルとして追跡されていません: {relative}")
        for part in relative.parts:
            lower = part.casefold()
            if lower.startswith(".env") or lower in DENIED_PARTS or lower.endswith(DENIED_SUFFIXES):
                raise ValueError(f"配布できない名前が含まれています: {relative}")
        checked_path(root, relative)
        if relative != MANIFEST:
            files.append(relative)
    return sorted(files)


def read_file(root, relative):
    path = checked_path(root, relative)
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    with os.fdopen(os.open(path, flags), "rb") as file:
        mode = os.fstat(file.fileno()).st_mode
        if not stat.S_ISREG(mode):
            raise ValueError(f"通常ファイルが必要です: {relative}")
        return file.read(), mode


def package(root):
    archive = root.parent / "shift-kensan-source.zip"
    files = [
        (relative, check_name(f"{root.name}/{relative.as_posix()}"))
        for relative in tracked_files(root)
    ]
    manifest_name = check_name(f"{root.name}/{MANIFEST.as_posix()}")
    for directory, name in [(root, MANIFEST), (archive.parent, Path(archive.name))]:
        try:
            checked_path(directory, name)
        except FileNotFoundError:
            pass

    with TemporaryDirectory(dir=archive.parent) as zip_dir, TemporaryDirectory(dir=root) as manifest_dir:
        zip_path = Path(zip_dir) / archive.name
        manifest_path = Path(manifest_dir) / MANIFEST
        entries = []
        with ZipFile(zip_path, "w", ZIP_DEFLATED) as output:
            for relative, name in files:
                data, mode = read_file(root, relative)
                info = ZipInfo(name)
                info.external_attr = mode << 16
                output.writestr(info, data, compress_type=ZIP_DEFLATED)
                entries.append({
                    "path": relative.as_posix(),
                    "bytes": len(data),
                    "sha256": hashlib.sha256(data).hexdigest(),
                })
            manifest = json.dumps({"files": entries}, ensure_ascii=False, indent=2) + "\n"
            output.writestr(manifest_name, manifest)
        manifest_path.write_text(manifest, encoding="utf-8")
        manifest_path.replace(root / MANIFEST)
        zip_path.replace(archive)
    print(f"{len(files) + 1} files: {archive}")


if __name__ == "__main__":
    try:
        package(Path(__file__).resolve().parents[1])
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"配布用ZIPを作成できません: {error}") from None
