"""通常のディレクトリ内で出力ファイルを置き換える。"""

from contextlib import contextmanager
import os
import stat
from uuid import uuid4


class OutputPathError(ValueError):
    pass


def check_output(path, root):
    parts = path.parent.relative_to(root).parts
    if ".." in parts:
        raise OutputPathError(f"出力先は指定されたディレクトリ内に置いてください: {path}")
    if root.resolve(strict=True) != root or not stat.S_ISDIR(root.lstat().st_mode):
        raise OutputPathError(f"出力先の根には通常のディレクトリが必要です: {root}")
    parent = root
    for part in parts:
        parent /= part
        info = parent.lstat()
        if stat.S_ISLNK(info.st_mode):
            raise OutputPathError(f"シンボリックリンクには出力できません: {parent}")
        if not stat.S_ISDIR(info.st_mode):
            raise OutputPathError(f"出力先の親には通常のディレクトリが必要です: {parent}")
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(info.st_mode):
        raise OutputPathError(f"シンボリックリンクには出力できません: {path}")
    if not stat.S_ISREG(info.st_mode):
        raise OutputPathError(f"出力先には通常ファイルが必要です: {path}")
    return info


@contextmanager
def atomic_output(path, root, mode="wb", **options):
    existing = check_output(path, root)
    temporary = path.with_name(f".output-{uuid4().hex}")
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o666)
    try:
        with os.fdopen(fd, mode, **options) as file:
            yield file
            if existing:
                if os.chmod in os.supports_fd:
                    os.chmod(file.fileno(), existing.st_mode & 0o777)
                else:
                    temporary.chmod(existing.st_mode & 0o777)
        check_output(path, root)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)
