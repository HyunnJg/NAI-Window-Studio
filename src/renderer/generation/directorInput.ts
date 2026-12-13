import ExifReader from 'exifreader';
import {
  DIRECTOR_INPUT_BYTES,
  DIRECTOR_INPUT_PIXELS,
} from '../../directorTools';
import { tx } from '../../interfaceLanguage';
import { imageFormat } from '../../workspaceReference';

const sizeError = '32 MiB 및 16메가픽셀 이하의 이미지를 선택해 주세요.';
const formatError = 'PNG, JPEG 또는 WebP 이미지를 선택해 주세요.';

/* eslint-disable no-bitwise -- VP8L and VP8 pack dimensions and flags into bit fields. */
function webpDimensions(header: Uint8Array, view: DataView) {
  switch (String.fromCharCode(...header.subarray(12, 16))) {
    case 'VP8X': {
      const side = (i: number) =>
        1 + header[i] + 256 * header[i + 1] + 65536 * header[i + 2];
      return [side(24), side(27)];
    }
    case 'VP8L': {
      if (header[20] !== 0x2f) throw Error(tx(formatError));
      const bits = view.getUint32(21, true);
      return [1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)];
    }
    case 'VP8 ':
      if (header[23] !== 0x9d || header[24] !== 1 || header[25] !== 0x2a)
        throw Error(tx(formatError));
      return [
        view.getUint16(26, true) & 0x3fff,
        view.getUint16(28, true) & 0x3fff,
      ];
    default:
      throw Error(tx(formatError));
  }
}
/* eslint-enable no-bitwise */

// Check container dimensions before asking Chromium to decode the full frame.
export default async function prepareDirectorInput(blob: Blob) {
  if (blob.size > DIRECTOR_INPUT_BYTES) throw Error(tx(sizeError));
  const header = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
  const format = imageFormat(header);
  const view = new DataView(header.buffer);
  let width: number;
  let height: number;
  try {
    if (
      format === 'png' &&
      view.getUint32(8) === 13 &&
      view.getUint32(12) === 0x49484452
    ) {
      width = view.getUint32(16);
      height = view.getUint32(20);
    } else if (format === 'jpeg') {
      const tags = ExifReader.load(await blob.arrayBuffer(), {
        expanded: true,
        includeTags: { file: ['Image Width', 'Image Height'] },
      });
      width = Number(tags.file?.['Image Width']?.value);
      height = Number(tags.file?.['Image Height']?.value);
    } else if (format === 'webp') {
      [width, height] = webpDimensions(header, view);
    } else {
      throw Error();
    }
  } catch {
    throw Error(tx(formatError));
  }
  if (!(width > 0 && height > 0)) throw Error(tx(formatError));
  if (width * height > DIRECTOR_INPUT_PIXELS) throw Error(tx(sizeError));
  if (format === 'png') return { png: blob, width, height };

  const bitmap = await createImageBitmap(blob).catch(() => {
    throw Error(tx(formatError));
  });
  try {
    if (bitmap.width * bitmap.height !== width * height)
      throw Error(tx(formatError));
    // Use the decoded orientation and preserve alpha when converting to the request format.
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (!context) throw Error(tx(formatError));
    context.drawImage(bitmap, 0, 0);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    if (png.size > DIRECTOR_INPUT_BYTES) throw Error(tx(sizeError));
    return { png, width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}
