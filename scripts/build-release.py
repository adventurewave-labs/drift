#!/usr/bin/env python3
"""Build reproducible Drift downloads from a clean release checkout."""

import argparse
import hashlib
from pathlib import Path
import re
import shutil
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def write_bundle(root, archive_path, paths):
    with ZipFile(archive_path, "w", compression=ZIP_DEFLATED) as archive:
        for path in sorted(paths):
            entry = ZipInfo(path.relative_to(root).as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag", help="a version such as v0.1.0")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r"v\d+\.\d+\.\d+", args.tag):
        parser.error("tag must have the form vMAJOR.MINOR.PATCH")

    root = Path(__file__).resolve().parents[1]
    args.output.mkdir(parents=True, exist_ok=True)
    subprocess.run(["node", "build-site.mjs"], cwd=root, check=True)
    offline = args.output / f"drift-{args.tag}-offline.zip"
    landing = args.output / f"drift-{args.tag}-landing.zip"
    write_bundle(root, offline, [root / "Drift.html", root / "LICENSE"])
    write_bundle(root, landing, [file for file in (root / "docs").rglob("*") if file.is_file()])
    assets = [offline, landing]
    for relative in ("LICENSE", "docs/assets/drift-bloom.webp", "docs/assets/drift-social.jpg"):
        source = root / relative
        destination = args.output / source.name
        shutil.copyfile(source, destination)
        assets.append(destination)

    manifest = "".join(
        f"{hashlib.sha256(asset.read_bytes()).hexdigest()}  {asset.name}\n"
        for asset in sorted(assets)
    )
    (args.output / "SHA256SUMS").write_text(manifest, encoding="utf-8")


if __name__ == "__main__":
    main()
