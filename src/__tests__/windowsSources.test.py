"""Build a tiny source bundle and exercise refusal paths without shipping real artifacts."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("sources", ROOT / "tools/package-windows-sources.py")
sources = importlib.util.module_from_spec(SPEC)
sys.dont_write_bytecode = True
SPEC.loader.exec_module(sources)


class WindowsSourcesTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        work = Path(temp.name)
        repo = work / "repo"
        (repo / "release/app").mkdir(parents=True)
        self.package = work / "package"
        self.base = work / "base.zip"
        self.out = work / "output.zip"
        self.enterContext(patch.object(sources, "ROOT", repo))
        self.enterContext(patch.object(sys, "argv", [
            "sources", str(self.base), str(self.package), str(self.out)]))
        (repo / "package.json").write_text(json.dumps({"devDependencies": {"electron": "45.4.1"}}))
        (repo / "release/app/package.json").write_text(json.dumps({
            "version": "1.0.0",
            "dependencies": {"sharp": "0.35.5", "sdsnative": "file:../../src/native"}}))
        sources.git("init", "-q")
        sources.git("add", ".")
        sources.git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
                    "commit", "-qm", "fixture")
        self.commit = sources.git("rev-parse", "HEAD").decode().strip()
        addon = "resources/app.asar.unpacked/node_modules/"
        paths = ["ffmpeg.dll"] + [addon + "@img/" + name for name in
                                   ("a.dll", "b.dll", "c.node", "versions.json")]
        hashes = {}
        for name in paths + [addon + "sdsnative/build/Release/sdnative.node"]:
            file = self.package / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(b"binary")
            if name in paths:
                hashes[name] = sources.sha(file)
        hashes[addon + "exiftool-vendored.exe/bin/exiftool.exe"] = "obsolete"
        with ZipFile(self.base, "w") as archive:
            rows = []
            for name in ["libvips/libexif.tar", "sources/exiftool.tar", "build-inputs/perl-launcher.zip"]:
                archive.writestr(name, b"source")
                rows.append(dict(path=name, bytes=6, sha256=hashlib.sha256(b"source").hexdigest()))
            archive.writestr("BINARY-SHA256.json", json.dumps(hashes))
            archive.writestr("SOURCE-MANIFEST.json", json.dumps(dict(files=rows)))
        self.enterContext(patch.object(sources, "BASE_SHA256", sources.sha(self.base)))

    def pack(self, version="1.0.0", renderer=None):
        app = self.package.parent / "app"
        app.mkdir(exist_ok=True)
        (app / "package.json").write_text(json.dumps(dict(version=version)))
        for name, commit in [("main", self.commit), ("renderer", renderer or self.commit)]:
            folder = app / "dist" / name
            folder.mkdir(parents=True, exist_ok=True)
            (folder / "bundle-licenses.json").write_text(json.dumps(dict(sourceCommit=commit)))
        subprocess.run(["node", "-e", "require('@electron/asar').createPackage(...process.argv.slice(1))",
                        str(app), str(self.package / "resources/app.asar")], cwd=ROOT, check=True)

    def test_only_current_inputs_are_included(self):
        self.pack()
        sources.main()
        with ZipFile(self.out) as result:
            manifest = json.loads(result.read("SOURCE-MANIFEST.json"))
            self.assertEqual(manifest["commit"], self.commit)
            self.assertEqual([row["path"] for row in manifest["files"]],
                             [sources.APP, "libvips/libexif.tar"])
            self.assertEqual(len(json.loads(result.read("BINARY-SHA256.json"))), 5)

    def test_untracked_input_or_stale_package(self):
        stray = sources.ROOT / "extra.js"
        stray.touch()
        with self.assertRaisesRegex(ValueError, "untracked"):
            sources.main()
        stray.unlink()
        for version, renderer in [("1.0.0", "old"), ("0.9.0", self.commit)]:
            self.pack(version, renderer)
            with self.assertRaisesRegex(ValueError, "Rebuild"):
                sources.main()
        self.assertFalse(self.out.exists())

    def test_retired_binary_or_changed_hash(self):
        stale = self.package / "resources/app.asar.unpacked/old.exe"
        stale.touch()
        with self.assertRaisesRegex(ValueError, "native components"):
            sources.main()
        stale.unlink()
        (self.package / "ffmpeg.dll").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "ffmpeg.dll"):
            sources.main()
        self.assertFalse(self.out.exists())


if __name__ == "__main__":
    unittest.main()
