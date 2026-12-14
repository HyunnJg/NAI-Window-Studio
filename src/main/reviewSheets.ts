import sharp from 'sharp';
import { imageFormat, REFERENCE_LIMITS } from '../workspaceReference';
import type { ReviewSource } from '../vibeReview';

// Draw only digits, without relying on fonts installed on the host.
const digits = [
  'M10 2Q2 2 2 15T10 28T18 15T10 2',
  'M4 7L10 2V28M4 28H16',
  'M2 9C3 -2 19 0 17 10Q16 15 2 28H18',
  'M2 6C7 -1 17 1 17 8Q17 15 9 15C23 15 19 35 2 26',
  'M14 28V2L1 20H19',
  'M17 2H4L3 14C22 5 23 35 2 26',
  'M16 3Q2 -1 2 19C2 32 18 31 18 20S3 10 2 19',
  'M2 2H18L6 28',
  'M10 14C0 10 2 2 10 2S20 10 10 14C-1 18 0 28 10 28S21 18 10 14',
  'M4 27Q18 31 18 11C18 -2 2 -1 2 10S17 20 18 11',
];
function label(number: number, baseline: boolean) {
  const text = [...String(number)].map((digit, i) => {
    const d = digits[Number(digit)];
    return `<path transform="translate(${i * 23 + 12} 7)" d="${d}"/>`;
  }).join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${String(number).length * 23 + 18}" height="46">
    <rect width="100%" height="100%" rx="6" fill="${baseline ? '#006a60' : '#192535'}"/>
    <g fill="none" stroke="white" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">${text}</g></svg>`);
}

async function tile(bytes: Uint8Array, width: number, height: number) {
  if (!imageFormat(bytes)) throw Error();
  const image = sharp(bytes, { limitInputPixels: REFERENCE_LIMITS.sourcePixels, failOn: 'error' });
  if (((await image.metadata()).pages ?? 1) !== 1) throw Error();
  // Rebuild visible pixels. Never copy alpha bits, EXIF or prompt chunks.
  return image.rotate().flatten({ background: '#ffffff' })
    .resize(width - 12, height - 58, { fit: 'contain', background: '#ffffff' })
    .png().toBuffer();
}

export async function reviewSheets(
  sources: ReviewSource[], read: (source: ReviewSource) => Promise<Uint8Array>,
  signal: AbortSignal,
) {
  const [base, ...targets] = sources;
  const closeUp = targets.length <= 2;
  const height = 840;
  const width = closeUp ? (targets.length === 1 ? 704 : 512) : 344;
  const left = closeUp ? width : 512;
  const reference = await tile(await read(base), left, height);
  const pages: Buffer[] = [];
  for (let start = 0; start < targets.length; start += 6) {
    const group = targets.slice(start, start + 6);
    const columns = Math.min(group.length, 3);
    const row = group.length > 3 ? height / 2 : height;
    const overlays = [
      { input: reference, left: 6, top: 52 },
      { input: label(base.number, true), left: 6, top: 3 },
    ];
    for (const [i, source] of group.entries()) {
      signal.throwIfAborted();
      const x = left + (i % columns) * width + 6;
      const y = Math.floor(i / columns) * row;
      const input = await tile(await read(source), width, row);
      overlays.push({ input, left: x, top: y + 52 },
        { input: label(source.number, false), left: x, top: y + 3 });
    }
    signal.throwIfAborted();
    const page = await sharp({ create: { width: left + columns * width, height,
      channels: 3, background: '#e6ebf1' } })
      .composite(overlays).jpeg({ quality: 88, chromaSubsampling: '4:4:4' }).toBuffer();
    pages.push(page);
  }
  return pages;
}
