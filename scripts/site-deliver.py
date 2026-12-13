#!/usr/bin/env python3
"""Local rehearsal of static release validation, switching and rollback."""
import fcntl
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import xml.etree.ElementTree as ET

def release_name(value):
    if not re.fullmatch(r"[0-9]{8}T[0-9]{6}Z?-[a-f0-9]{7,40}", value):
        raise ValueError("Invalid release")
    return value

def validate(folder, count):
    files = list(folder.rglob("*"))
    if any(p.is_symlink() or not (p.is_file() or p.is_dir()) for p in files):
        raise ValueError("Only regular files and directories")
    if sum(p.is_file() for p in files) != int(count):
        raise ValueError("File count differs")
    for lang in ("de", "en"):
        if not (folder / lang / "index.html").is_file():
            raise ValueError("Missing landing page")
    tree = ET.parse(folder / "sitemap.xml")
    if tree.getroot().tag != "{http://www.sitemaps.org/schemas/sitemap/0.9}urlset":
        raise ValueError("Invalid sitemap")

def switch(root, name):
    target = root / "releases" / release_name(name)
    if not target.is_dir() or target.is_symlink():
        raise ValueError("Unknown release")
    link = root / ".current-next"
    if link.is_symlink():
        link.unlink()
    os.symlink("releases/" + name, link)
    os.replace(link, root / "current")

def publish(source, root, name, count):
    release_name(name)
    releases = root / "releases"
    releases.mkdir(exist_ok=True)
    target = releases / name
    if target.exists():
        raise ValueError("Release already exists")
    with tempfile.TemporaryDirectory(prefix=".incoming-", dir=root) as staging:
        stage = Path(staging) / "content"
        stage.mkdir()
        shutil.copytree(source, stage, dirs_exist_ok=True, symlinks=True)
        validate(stage, count)
        os.rename(stage, target)
    switch(root, name)
    # Keep the active release and the newest two others, including after rollback.
    others = sorted((p for p in releases.iterdir() if p.is_dir() and not p.is_symlink() and p.name != name and re.fullmatch(r"[0-9]{8}T[0-9]{6}Z?-[a-f0-9]{7,40}",p.name)), reverse=True)
    for old in others[2:]:
        shutil.rmtree(old)

def main():
    args = sys.argv[1:]
    root = Path(args[2] if args[0] == "publish" else args[1]).resolve()
    root.mkdir(parents=True, exist_ok=True)
    with (root / ".publish.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args[0] == "publish" and len(args) == 5:
            publish(Path(args[1]), root, args[3], args[4])
        elif args[0] == "rollback" and len(args) == 3:
            switch(root, args[2])
        else:
            raise ValueError("Invalid arguments")

if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
