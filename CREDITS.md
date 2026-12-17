# Credits and upstream provenance

SDStudio was created by **Sunho Kim**, identified as `sunho` in the original package metadata and Sunho Kim in the retained Git history.
Original project: https://github.com/sunho/SDStudio
Base revision: `f2088add103ad683a31e0590448e6e5bb4d71556` (version 3.1.11).

This development fork is maintained at https://github.com/HyunnJg/NAI-Window-Studio.
Its changes retain the original Git history and author metadata. The fork README links to the original project introduction at the base revision.
This fork is independent of the original project and NovelAI.

The desktop icon was drawn for this fork. Its vector source is `assets/desktop-icon.svg`. The README screenshot was captured in NAI Window Studio 3.1.26 for Windows. It shows the “봄빛 재봉실” demo project with six NovelAI-generated illustrations of the same character in three expressions.

The 122,870 bundled tag lookup rows match the expanded names and aliases from [DominikDoom/a1111-sd-webui-tagcomplete at 1d8d9f6](https://github.com/DominikDoom/a1111-sd-webui-tagcomplete/blob/1d8d9f64b5aaaa0b2b9cbebaa5fd45a48b193ba6/tags/danbooru.csv). Its MIT notice is included in `LICENSES/tagcomplete-MIT.txt`. The TypeScript search worker reads the same corpus directly from `release/app/data/db.csv`.

The historical Electron React Boilerplate MIT notice is preserved byte for byte in
`LICENSES/electron-react-boilerplate.txt`. It identifies the boilerplate component;
it is not a substitute for a separate SDStudio copyright notice.

The upstream application declares MIT in its [root manifest](https://github.com/sunho/SDStudio/blob/f2088add103ad683a31e0590448e6e5bb4d71556/package.json) and [desktop manifest](https://github.com/sunho/SDStudio/blob/f2088add103ad683a31e0590448e6e5bb4d71556/release/app/package.json). Its Git history and existing notices are preserved. A separate upstream application copyright notice has not been located.

HyunnJg licenses original contributions to this fork under the MIT License. The full notice is in `LICENSE`, beside this file in both the source tree and the desktop package's resources directory. The former native tag module declared ISC and remains in the repository history through [the pre-migration source](https://github.com/HyunnJg/NAI-Window-Studio/tree/b3168e6/src/native). Third-party components retain their own licenses and notices. See `docs/licenses/APP_LICENSE_STATUS.md` in the repository or `THIRD_PARTY_NOTICES/APP_LICENSE_STATUS.md` in a desktop package.
