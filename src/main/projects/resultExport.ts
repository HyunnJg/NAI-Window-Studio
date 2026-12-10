import { createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import JSZip from 'jszip';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import {
  PROJECT_LIMITS,
  ProjectError,
  projectCheck,
  projectId,
} from '../../workspaceProject';
import type { ProjectImage, ProjectReply } from '../../workspaceProject';
import { resultFilenames, validNameRule } from '../../resultNaming';
import type { GameAssetRow } from '../../gameAssetExport';
import {
  gameAssetFilename,
  missingGameAssetEmotions,
  suggestedExpressionId,
  validExpectedEmotions,
  validateGameAssetRows,
} from '../../gameAssetExport';
import type { ProjectService } from './projectService';

type Images = Pick<ProjectService, 'readManifest' | 'readPNG'>;
type Destination = (
  filename: string,
  extension: string,
) => Promise<string | undefined>;

function gameOptions(options: unknown, imageIds: string[]) {
  if (options === undefined) return undefined;
  projectCheck(
    options && typeof options === 'object' && !Array.isArray(options),
  );
  const input = options as Record<string, unknown>;
  projectCheck(
    Object.keys(input).every((key) =>
      ['format', 'rows', 'expectedEmotions'].includes(key),
    ) &&
      Object.hasOwn(input, 'format') &&
      Object.hasOwn(input, 'rows') &&
      input.format === 'game-assets' &&
      Array.isArray(input.rows),
  );
  projectCheck(validateGameAssetRows(input.rows, imageIds) === undefined);
  const expected = Object.hasOwn(input, 'expectedEmotions')
    ? input.expectedEmotions
    : [];
  projectCheck(validExpectedEmotions(expected));
  return { rows: input.rows as GameAssetRow[], expected };
}

function resultFileTag(image: ProjectImage) {
  if (image.origin === 'edited') return image.tool;
  return image.origin === 'v3-pick' ? 'v3' : image.seed;
}
function assetRecord(image: ProjectImage, row: GameAssetRow) {
  return {
    file: gameAssetFilename(row),
    characterId: row.characterId.normalize('NFC'),
    expressionId: row.expressionId.normalize('NFC'),
    variant: row.variant,
    imageId: image.id,
    sceneId: image.sceneId,
    origin: image.origin ?? 'generated',
    seed: image.origin ? null : image.seed,
    model: image.origin ? null : image.model,
    sha256: image.sha256,
    pngBytes: image.pngBytes,
  };
}
type AssetRecord = ReturnType<typeof assetRecord>;

function csvField(value: string | number | null): string {
  let cell = String(value ?? '');
  if (
    typeof value === 'string' &&
    (/^\s*[=+@-]/u.test(cell) || /^[\t\r\n]/.test(cell))
  ) {
    cell = "'" + cell;
  }
  return '"' + cell.replace(/"/g, '""') + '"';
}

function addAssetLists(
  archive: JSZip,
  assets: AssetRecord[],
  expected: string[],
) {
  const coverage = expected.length ? missingGameAssetEmotions(assets, expected) : undefined;
  const targetCoverage = coverage && {
    scope: 'exported-characters',
    expectedExpressionIds: expected.map((name) => suggestedExpressionId(name, 'en')),
    missing: coverage.flatMap(({ character, missing }) =>
      missing.map((name) => ({
        characterId: character,
        expressionId: suggestedExpressionId(name, 'en'),
      })),
    ),
  };
  archive.file(
    'assets.json',
    JSON.stringify(
      { format: 'sdstudio-game-assets', version: 1, assets, targetCoverage },
      null,
      2,
    ) + '\n',
  );
  const csv = [
    Object.keys(assets[0]).join(','),
    ...assets.map((asset) => Object.values(asset).map(csvField).join(',')),
  ];
  archive.file('assets.csv', '\uFEFF' + csv.join('\r\n') + '\r\n');

  const expressions = new Set(assets.map((asset) => asset.expressionId));
  const characters = new Map<string, Map<string, number>>();
  for (const { characterId, expressionId } of assets) {
    const counts = characters.get(characterId) ?? new Map<string, number>();
    counts.set(expressionId, (counts.get(expressionId) ?? 0) + 1);
    characters.set(characterId, counts);
  }
  const report = [
    '# 게임용 이미지 목록',
    '',
    `PNG ${assets.length}장 · 캐릭터 ${characters.size}명 · 표정 ${expressions.size}개`,
    '',
    '다른 캐릭터에서만 보이는 표정은 이번 ZIP에 포함된 결과를 기준으로 집계했습니다.',
    '',
    '| 캐릭터 | 포함된 표정 (장수) | 이번 ZIP에서 다른 캐릭터에만 있는 표정 |',
    '| --- | --- | --- |',
  ];
  for (const [character, counts] of characters) {
    const present = [...counts].map(
      ([expression, count]) => `${expression} (${count})`,
    );
    const missing = [...expressions].filter(
      (expression) => !counts.has(expression),
    );
    const examples = missing.slice(0, 8).join(', ') || '없음';
    const rest = missing.length > 8 ? ` 외 ${missing.length - 8}개` : '';
    report.push(
      `| ${character} | ${present.join(', ')} | ${examples}${rest} |`,
    );
  }
  if (coverage) {
    report.push(
      '',
      '## 목표 표정 점검',
      '',
      '이번 ZIP에 한 장 이상 담긴 인물만 점검합니다. 표정은 한글·영문 기본 ID로 확인합니다.',
      '',
      `선택한 표정: ${expected.join(', ')}`,
      '',
      '| 캐릭터 | 빠진 목표 표정 |',
      '| --- | --- |',
    );
    for (const { character, missing } of coverage)
      report.push(`| ${character} | ${missing.join(', ') || '없음'} |`);
  }
  archive.file('ASSETS.md', report.join('\n') + '\n');
}

export default function registerResultExport(
  ipc: Pick<IpcMain, 'handle'>,
  store: Images,
  profile: string,
  trusted: (event: IpcMainInvokeEvent) => boolean,
  choose: Destination,
) {
  let exporting = false;
  ipc.handle(
    'workspace-project-export-results',
    async (
      event,
      id,
      ids,
      options?: unknown,
    ): Promise<ProjectReply<boolean>> => {
      const guard = () => projectCheck(trusted(event), 'PROJECT_UNTRUSTED');
      try {
        guard();
        projectId(id);
        projectCheck(
          Array.isArray(ids) &&
            ids.length > 0 &&
            ids.length <= PROJECT_LIMITS.results,
        );
        ids.forEach(projectId);
        const selected = new Set(ids);
        projectCheck(selected.size === ids.length);
        projectCheck(!exporting, 'PROJECT_BUSY');
        exporting = true;
        try {
          const selection = async () => {
            const { project } = await store.readManifest(id);
            const hidden = new Set(project.trashedImageIds);
            const visible = project.images.filter(
              (i) => selected.has(i.id) && !hidden.has(i.id),
            );
            projectCheck(visible.length === ids.length, 'PROJECT_NOT_FOUND');
            if (
              options && typeof options === 'object' && 'format' in options &&
              (options.format === 'named' || options.format === 'zip')
            ) {
              projectCheck(
                !Array.isArray(options) && Object.keys(options).length === 2 &&
                Object.hasOwn(options, 'format') && Object.hasOwn(options, 'rule') &&
                // The in check also narrows the unknown IPC input for TypeScript.
                'rule' in options && validNameRule(options.rule) &&
                (options.format === 'zip' || options.rule !== 'default'),
              );
              const names = options.rule === 'default'
                ? undefined
                : resultFilenames(project.images, project.scenes, options.rule);
              return { images: visible, game: undefined, names, zip: options.format === 'zip' };
            }
            const game = gameOptions(
              options,
              visible.map((image) => image.id),
            );
            return { images: visible, game, names: undefined, zip: !!game };
          };
          const preview = await selection();
          const single = !preview.zip && preview.images.length === 1;
          const ext = single ? 'png' : 'zip';
          const filename = single
            ? preview.names?.get(preview.images[0].id) ?? `sdstudio-${resultFileTag(preview.images[0])}-${preview.images[0].id.slice(0, 8)}.png`
            : `sdstudio-${preview.game ? 'game-assets-' : ''}${id.slice(0, 8)}-${preview.images.length}.zip`;
          guard();
          const destination = await choose(filename, ext);
          guard();
          if (!destination) return { ok: true, value: false };
          projectCheck(path.extname(destination).toLowerCase() === `.${ext}`);
          const { images, game, names } = await selection();
          guard();
          const directory = await fs.realpath(path.dirname(destination));
          const relative = path.relative(await fs.realpath(profile), directory);
          projectCheck(
            relative === '..' ||
              relative.startsWith(`..${path.sep}`) ||
              path.isAbsolute(relative),
          );
          const temporary = await fs.mkdtemp(
            path.join(directory, '.sdstudio-export-'),
          );
          const staged = path.join(temporary, filename);
          try {
            const read = async (image: (typeof images)[number]) => {
              guard();
              const bytes = await store.readPNG(id, image.sha256);
              projectCheck(bytes.length === image.pngBytes, 'PROJECT_CORRUPT');
              return Buffer.from(
                bytes.buffer,
                bytes.byteOffset,
                bytes.byteLength,
              );
            };
            if (single) {
              await fs.writeFile(staged, await read(images[0]), {
                flag: 'wx',
                mode: 0o600,
              });
            } else {
              const archive = new JSZip();
              const byId = new Map(game?.rows.map((row) => [row.imageId, row]));
              const assets = game
                ? images.map((image) => assetRecord(image, byId.get(image.id)!))
                : undefined;
              images.forEach((image, index) => {
                async function* original() {
                  yield await read(image);
                }
                const number = String(index + 1).padStart(3, '0');
                archive.file(
                  assets?.[index].file ?? names?.get(image.id) ??
                    `${number}-${resultFileTag(image)}-${image.id}.png`,
                  Readable.from(original()),
                );
              });
              if (assets && game) addAssetLists(archive, assets, game.expected);
              await pipeline(
                archive.generateNodeStream({
                  streamFiles: true,
                  compression: 'STORE',
                }),
                createWriteStream(staged, { flags: 'wx', mode: 0o600 }),
              );
            }
            guard();
            await fs.rename(
              staged,
              path.join(directory, path.basename(destination)),
            );
            return { ok: true, value: true };
          } finally {
            await fs.rm(temporary, { recursive: true, force: true });
          }
        } finally {
          exporting = false;
        }
      } catch (error) {
        return {
          ok: false,
          code: error instanceof ProjectError ? error.code : 'PROJECT_IO',
        };
      }
    },
  );
}
