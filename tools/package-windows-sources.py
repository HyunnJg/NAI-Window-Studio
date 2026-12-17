"""Rebuild the Windows source attachment when Electron and sharp are unchanged."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
BASE_SHA256 = "a78f9d7ed2914b048a8688dc7ac98f5275e09f8cd2a4926b7d7321df83d4f905"
APP = "SDStudio-source.zip"


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def git(*args):
    return subprocess.check_output(["git", "-c", "core.autocrlf=false", *args], cwd=ROOT)


def keep(name):
    # Only valid for the pinned 3.1.26 archive. libvips includes its own libexif.
    if name.startswith("build-inputs/"):
        return not name.startswith(("build-inputs/perl-launcher", "build-inputs/strawberry-"))
    return name.startswith("libvips/") or name in {
        "sources/electron-45.4.1.tar.gz", "sources/sharp-0.35.5.tar.gz"
    }


def verify_binaries(package, old):
    binaries = {name: digest for name, digest in old.items()
                if "/exiftool-vendored.exe/" not in name}
    folder = package / "resources/app.asar.unpacked"
    actual = {file.relative_to(package).as_posix() for file in folder.rglob("*")
              if file.suffix.lower() in {".exe", ".node", ".dll"}}
    expected = {name for name in binaries if name.startswith("resources/")
                and name.endswith((".node", ".dll"))}
    expected.add("resources/app.asar.unpacked/node_modules/sdsnative/build/Release/sdnative.node")
    if len(binaries) != 5 or actual != expected:
        raise ValueError("Review Windows native components before reusing sources")
    for name, digest in binaries.items():
        if sha(package / name) != digest:
            raise ValueError(f"New sources required for {name}")
    return binaries


def verify_build(package, version, commit):
    # Read metadata only. No JS from the packaged app is executed.
    archive = (package / "resources/app.asar").resolve()
    script = '''
        const asar = require('@electron/asar');
        const { normalize } = require('node:path');
        const read = name => JSON.parse(asar.extractFile(process.argv[1], normalize(name)));
        console.log(JSON.stringify([
          read('package.json').version,
          read('dist/main/bundle-licenses.json').sourceCommit,
          read('dist/renderer/bundle-licenses.json').sourceCommit,
        ]));
    '''
    built = json.loads(subprocess.check_output(["node", "-e", script, str(archive)],
                                              cwd=Path(__file__).resolve().parents[1]))
    if built != [version, commit, commit]:
        raise ValueError("Rebuild the Windows package from the clean source commit")


def make_archive(app, commit):
    git("archive", "--format=zip", "-o", str(app), commit)
    with ZipFile(app) as archive:
        for item in git("ls-tree", "-rz", commit).split(b"\0"):
            if not item:
                continue
            meta, name = item.split(b"\t", 1)
            data = archive.read(name.decode())
            header = f"blob {len(data)}\0".encode()
            if hashlib.sha1(header + data).hexdigest() != meta.split()[2].decode():
                raise ValueError(f"Git archive mismatch for {name!r}")
        manifest = json.loads(archive.read("release/app/package.json"))
        if (manifest["dependencies"] != {"sharp": "0.35.5", "sdsnative": "file:../../src/native"}
                or json.loads(archive.read("package.json"))["devDependencies"]["electron"] != "45.4.1"):
            raise ValueError("Review new dependencies before reusing sources")
        return manifest["version"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", type=Path, help="3.1.26 Windows corresponding sources ZIP")
    parser.add_argument("package", type=Path, help="win-unpacked built from HEAD")
    parser.add_argument("output", type=Path, help="new output ZIP")
    args = parser.parse_args()
    if sha(args.base) != BASE_SHA256:
        raise ValueError("Expected published v3.1.26 source attachment")
    commit = git("rev-parse", "HEAD").decode().strip()
    if git("status", "--porcelain", "--untracked-files=normal"):
        raise ValueError("Expected a clean Git checkout including untracked files")
    with tempfile.TemporaryDirectory() as temp, ZipFile(args.base) as old:
        app = Path(temp) / APP
        binaries = verify_binaries(args.package, json.loads(old.read("BINARY-SHA256.json")))
        version = make_archive(app, commit)
        verify_build(args.package, version, commit)
        files = [row for row in json.loads(old.read("SOURCE-MANIFEST.json"))["files"]
                 if keep(row["path"])]
        files.insert(0, dict(path=APP, bytes=app.stat().st_size, sha256=sha(app),
                             url=f"https://github.com/HyunnJg/NAI-Window-Studio/tree/{commit}"))
        manifest = dict(commit=commit, version=version, submodules={}, files=files)
        result = Path(temp) / "sources.zip"
        with ZipFile(result, "w") as out:
            out.write(app, APP)
            for row in files[1:]:
                name = row["path"]
                with old.open(name) as source, out.open(name, "w") as dest:
                    shutil.copyfileobj(source, dest)
            out.writestr("BINARY-SHA256.json", json.dumps(binaries, indent=2, sort_keys=True))
            out.writestr("SOURCE-MANIFEST.json", json.dumps(manifest, indent=2, sort_keys=True))
            out.writestr("README.ko.md", f"""# NAI Window Studio {version} Windows x64 대응 소스

`{APP}`는 커밋 `{commit}`의 추적 파일이다. 압축을 풀고 docs/DEVELOPMENT.md에 따라
`npm ci --include=optional`, `npm run verify:desktop`, `npm run package:windows`를 실행한다.
외부 소스와 빌드 자료는 SOURCE-MANIFEST.json, 설치 폴더 기준 해시는 BINARY-SHA256.json에 있다.
Electron의 FFmpeg와 sharp의 libvips 재빌드 절차는 docs/licenses/WINDOWS_RC2_SOURCES.md의
해당 항목을 참고한다. 구버전의 보충 ZIP과 ExifTool은 이 빌드에 사용하지 않는다.
""")
        with ZipFile(result) as check:
            for row in files:
                with check.open(row["path"]) as stream:
                    if hashlib.file_digest(stream, "sha256").hexdigest() != row["sha256"]:
                        raise ValueError(f"Source hash mismatch for {row['path']}")
        with result.open("rb") as source, args.output.open("xb") as dest:
            shutil.copyfileobj(source, dest)
        print(f"{version} {commit} · {len(files)} sources · {len(binaries)} binary hashes")


if __name__ == "__main__":
    main()
