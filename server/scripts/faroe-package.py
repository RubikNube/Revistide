"""Rebuild a bundled regional quiz from its editable map and manifest."""

import argparse
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("region", nargs="?", choices=("faroe", "mv", "gb"), default="faroe")
    parser.add_argument("--photos", type=Path, help="directory with all prepared package images")
    args = parser.parse_args()

    packages = Path(__file__).resolve().parents[1] / "data" / "packages"
    source = packages / args.region
    archive = source.with_suffix(".zip")
    files = {name: (source / name).read_bytes() for name in ("manifest.json", "map.svg")}
    manifest = json.loads(files["manifest.json"])
    photos = {
        item["image"]
        for layer in manifest["layers"]
        for item in layer["items"]
        if "image" in item
    }
    if args.photos:
        files.update({name: (args.photos / name).read_bytes() for name in photos})
    elif photos:
        with ZipFile(archive) as existing:
            files.update({name: existing.read(name) for name in photos})

    temporary = archive.with_suffix(".zip.tmp")
    with ZipFile(temporary, "w") as package:
        for name, data in sorted(files.items()):
            package.writestr(ZipInfo(name), data, ZIP_DEFLATED)
    temporary.replace(archive)


if __name__ == "__main__":
    main()
