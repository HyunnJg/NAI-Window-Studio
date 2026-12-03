import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { validConversion } from '../imageConversion';
import type {
  ConversionOptions,
  ConversionSource,
  ConversionFolder,
} from '../imageConversion';
import type { ProjectService } from './projects/projectService';
import {
  alphaSignatureBits,
  hasNaiAlphaSignature,
  inspectPNG,
  PNG_IMPORT_LIMITS,
  readAlphaRecord,
} from '../renderer/metadata/pngMetadata';
import crc32 from '../pngCRC';

class ConversionError extends Error {}

const textTypes = ['tEXt', 'iTXt', 'zTXt'];
const xmpKey = Buffer.from('XML:com.adobe.xmp\0');
const envelope = /<sdstudio:pngText>([A-Za-z0-9+/=]+)<\/sdstudio:pngText>/;
const emptyXmp =
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"></rdf:RDF></x:xmpmeta>';
const description = (tag: string) =>
  '<rdf:Description rdf:about="" xmlns:sdstudio="urn:sdstudio:metadata:1">' +
  tag +
  '</rdf:Description>';
const isXmp = (chunk: Buffer) =>
  chunk.subarray(8, 8 + xmpKey.length).equals(xmpKey);

function textChunk(type: string, bytes: Uint8Array) {
  const chunk = Buffer.alloc(bytes.length + 12);
  chunk.writeUInt32BE(bytes.length);
  chunk.write(type, 4, 4, 'ascii');
  chunk.set(bytes, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

async function rgba(image: sharp.Sharp) {
  const { data, info } = await image
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    width: info.width,
    height: info.height,
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
  };
}

function addGenerationText(chunks: Buffer[], record: Record<string, unknown>) {
  const keys = new Set(
    chunks.map((c) => c.toString('latin1', 8, c.indexOf(0, 8))),
  );
  for (const key of ['Comment', 'Description', 'Source', 'Software']) {
    const value = record[key];
    if (value === undefined || keys.has(key)) continue;
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    chunks.push(
      textChunk('iTXt', Buffer.from(key + '\0\0\0\0\0' + text, 'utf8')),
    );
  }
  if (
    chunks.reduce((sum, chunk) => sum + chunk.length - 12, 0) >
    PNG_IMPORT_LIMITS.metadata
  )
    throw new ConversionError('생성 정보가 너무 커서 모두 보존할 수 없습니다.');
}

// Preserve original PNG keywords, compression and encoding, including post-IDAT text.
function replaceText(png: Buffer, chunks: Buffer[], keepXmp: boolean) {
  const parts = [png.subarray(0, 8)];
  for (let pos = 8; pos < png.length;) {
    const end = pos + png.readUInt32BE(pos) + 12;
    const type = png.toString('ascii', pos + 4, pos + 8);
    if (type === 'IHDR') {
      parts.push(png.subarray(pos, end), ...chunks);
      pos = end;
      continue;
    }
    if (
      !textTypes.includes(type) ||
      (keepXmp && png.subarray(pos + 8, pos + 8 + xmpKey.length).equals(xmpKey))
    )
      parts.push(png.subarray(pos, end));
    pos = end;
  }
  return Buffer.concat(parts);
}

function unpackText(encoded: string): Buffer[] {
  const data = Buffer.from(encoded, 'base64');
  const chunks = [];
  for (let pos = 0; pos < data.length;) {
    if (
      chunks.length >= PNG_IMPORT_LIMITS.chunks ||
      data.length >
        PNG_IMPORT_LIMITS.metadata + PNG_IMPORT_LIMITS.chunks * 12 ||
      data.length - pos < 12
    )
      throw new ConversionError('XMP의 PNG 텍스트를 복원할 수 없습니다.');
    const end = pos + data.readUInt32BE(pos) + 12;
    if (
      end > data.length ||
      !textTypes.includes(data.toString('ascii', pos + 4, pos + 8)) ||
      data.readUInt32BE(end - 4) !== crc32(data.subarray(pos + 4, end - 4))
    )
      throw new ConversionError('XMP의 PNG 텍스트가 손상됐습니다.');
    chunks.push(data.subarray(pos, end));
    pos = end;
  }
  return chunks;
}

export async function convertImage(input: Buffer, options: ConversionOptions) {
  if (!validConversion(options))
    throw new ConversionError('변환 설정을 확인하세요.');
  if (input.length > PNG_IMPORT_LIMITS.bytes)
    throw new ConversionError('입력은 장당 32 MiB까지 지원합니다.');
  const source = sharp(input, {
    limitInputPixels: PNG_IMPORT_LIMITS.pixels,
  });
  const meta = await source.metadata();
  let image = source.clone().autoOrient();
  // The PNG loader can expose only the first frame of APNG.
  let animatedPNG = false;
  if (meta.format === 'png') {
    for (let offset = 8; offset + 12 <= input.length;) {
      const type = input.toString('ascii', offset + 4, offset + 8);
      if (type === 'IDAT') break;
      if (type === 'acTL') {
        animatedPNG = true;
        break;
      }
      offset += 12 + input.readUInt32BE(offset);
    }
  }
  if (
    !['png', 'jpeg', 'webp'].includes(meta.format) ||
    (meta.pages ?? 1) > 1 ||
    animatedPNG
  )
    throw new ConversionError('정지 이미지 PNG, JPG, WebP를 선택하세요.');
  let alphaRecord: Record<string, unknown> | undefined;
  if (meta.hasAlpha && meta.width * meta.height >= alphaSignatureBits) {
    const prefix = source.clone().extract({
      left: 0,
      top: 0,
      width: Math.ceil(alphaSignatureBits / meta.height),
      height: Math.min(meta.height, alphaSignatureBits),
    });
    if (hasNaiAlphaSignature(await rgba(prefix))) {
      if (options.keepMetadata) {
        alphaRecord = await readAlphaRecord(
          await rgba(source.clone()),
          new AbortController().signal,
        );
      } else {
        // Scrub the payload as well as its header. Keep opaque and transparent endpoints.
        const pixels = await rgba(image);
        for (let i = 3; i < pixels.data.length; i += 4) {
          pixels.data[i] = pixels.data[i] >= 254 ? 255 : pixels.data[i] & 0xfe;
        }
        image = sharp(
          Buffer.from(
            pixels.data.buffer,
            pixels.data.byteOffset,
            pixels.data.byteLength,
          ),
          { raw: { width: pixels.width, height: pixels.height, channels: 4 } },
        );
      }
    }
  }
  if (options.width || options.height) {
    const { width, height } = meta.autoOrient;
    const scale = Math.min(
      (options.width ?? Infinity) / width,
      (options.height ?? Infinity) / height,
    );
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    if (w > 16384 || h > 16384 || w * h > PNG_IMPORT_LIMITS.pixels)
      throw new ConversionError(
        '출력 크기를 줄여 주세요. 한 변은 16384 px, 전체는 16 Mi 픽셀까지입니다.',
      );
    image = image.resize({ width: w, height: h, fit: 'fill' });
  }
  let chunks: Buffer[] = [];
  let keepEncoderXmp = true;
  if (options.keepMetadata) {
    image = image.keepMetadata();
    const xmp = meta.xmpAsString ?? '';
    if (options.format === 'jpg' && Buffer.byteLength(xmp) > 65000)
      throw new ConversionError(
        'JPG에 담기에는 메타데이터가 큽니다. PNG나 WebP를 선택하세요.',
      );
    const match = xmp.match(envelope);
    if (meta.format === 'png')
      chunks = inspectPNG(input).texts.map(({ type, bytes }) =>
        textChunk(type, bytes),
      );
    else if (match) chunks = unpackText(match[1]);
    if (alphaRecord) addGenerationText(chunks, alphaRecord);
    if (options.format !== 'png' && (meta.format === 'png' || alphaRecord)) {
      if (chunks.some((c) => !isXmp(c)) || (chunks.length && !xmp)) {
        const tag =
          '<sdstudio:pngText>' +
          Buffer.concat(chunks).toString('base64') +
          '</sdstudio:pngText>';
        const base = xmp || emptyXmp;
        if (!base.includes('</rdf:RDF>'))
          throw new ConversionError(
            '기존 XMP와 PNG 텍스트를 함께 보존할 수 없습니다.',
          );
        const combined = envelope.test(base)
          ? base.replace(envelope, tag)
          : base.replace('</rdf:RDF>', description(tag) + '</rdf:RDF>');
        if (options.format === 'jpg' && Buffer.byteLength(combined) > 65000)
          throw new ConversionError(
            'JPG에 담기에는 메타데이터가 큽니다. PNG나 WebP를 선택하세요.',
          );
        image = image.withXmp(combined);
      }
    } else if (options.format === 'png' && meta.format !== 'png' && match) {
      const original = xmp.replace(description(match[0]), '');
      keepEncoderXmp = !chunks.some(isXmp) && original !== emptyXmp;
      if (keepEncoderXmp) image = image.withXmp(original);
    }
  }
  if (options.format === 'jpg')
    return image
      .flatten({ background: '#fff' })
      .jpeg({ quality: options.quality })
      .toBuffer();
  if (options.format === 'webp')
    return image
      .webp({
        quality: options.quality,
        effort: options.method,
        lossless: options.lossless,
      })
      .toBuffer();
  const png = await image
    .png({ compressionLevel: options.compression })
    .toBuffer();
  return options.keepMetadata && (meta.format === 'png' || chunks.length)
    ? replaceText(png, chunks, meta.format !== 'png' && keepEncoderXmp)
    : png;
}

export async function writeConverted(
  folder: string,
  name: string,
  format: string,
  data: Buffer,
) {
  const stem =
    path
      .parse(path.win32.basename(name))
      .name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .slice(0, 120)
      .replace(/[ .]+$/g, '') || 'image';
  const safe = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(stem)
    ? '_' + stem
    : stem;
  for (let n = 1; ; n++) {
    const file = safe + (n === 1 ? '' : ' (' + n + ')') + '.' + format;
    const dest = path.join(folder, file);
    const handle = await fs.open(dest, 'wx', 0o600).catch((error) => {
      if (error.code === 'EEXIST') return undefined;
      throw error;
    });
    if (!handle) continue;
    try {
      await handle.writeFile(data);
    } catch (error) {
      await handle.close();
      await fs.unlink(dest);
      throw error;
    }
    await handle.close();
    return file;
  }
}

export default function registerImageConversion(
  ipc: Pick<IpcMain, 'handle'>,
  store: Pick<ProjectService, 'image'>,
  profile: string,
  trusted: (event: IpcMainInvokeEvent) => boolean,
  chooseFolder: () => Promise<string | undefined>,
) {
  let destination: ConversionFolder | undefined;
  let busy = false;
  const guard = (event: IpcMainInvokeEvent) => {
    if (!trusted(event))
      throw new ConversionError('작업실에서 다시 열어 주세요.');
  };
  const errorReply = (error: unknown) => ({
    ok: false,
    message:
      error instanceof ConversionError
        ? error.message
        : '파일을 읽거나 저장할 수 없습니다. 형식, 크기와 폴더 권한을 확인하세요.',
  });
  async function directory(selected: string) {
    const folder = await fs.realpath(selected);
    const rel = path.relative(await fs.realpath(profile), folder);
    if (!(
      rel === '..' ||
      rel.startsWith('..' + path.sep) ||
      path.isAbsolute(rel)
    ))
      throw new ConversionError('앱 데이터 폴더 밖의 저장 위치를 선택하세요.');
    return folder;
  }
  ipc.handle('workspace-convert-folder', async (event) => {
    try {
      guard(event);
      const selected = await chooseFolder();
      guard(event);
      if (!selected) return { ok: true, value: null };
      destination = { token: randomUUID(), path: await directory(selected) };
      return { ok: true, value: destination };
    } catch (error) {
      return errorReply(error);
    }
  });
  ipc.handle(
    'workspace-convert-image',
    async (
      event,
      token,
      source: ConversionSource,
      options: ConversionOptions,
    ) => {
      try {
        guard(event);
        if (!destination || token !== destination.token)
          throw new ConversionError('저장 폴더를 다시 선택하세요.');
        if (busy)
          throw new ConversionError('다른 이미지 변환이 진행 중입니다.');
        if (
          !validConversion(options) ||
          !source ||
          typeof source.name !== 'string' ||
          !source.name.length
        )
          throw new ConversionError('입력과 변환 설정을 확인하세요.');
        busy = true;
        try {
          const selected = destination.path;
          const input =
            'bytes' in source
              ? source.bytes
              : await store.image(source.projectId, source.imageId);
          if (!(input instanceof Uint8Array))
            throw new ConversionError('이미지 파일을 확인하세요.');
          const data = await convertImage(
            Buffer.from(input.buffer, input.byteOffset, input.byteLength),
            options,
          );
          guard(event);
          if ((await directory(selected)) !== selected)
            throw new ConversionError('저장 폴더 위치가 변경됐습니다.');
          return {
            ok: true,
            value: await writeConverted(
              selected,
              source.name,
              options.format,
              data,
            ),
          };
        } finally {
          busy = false;
        }
      } catch (error) {
        return errorReply(error);
      }
    },
  );
}
