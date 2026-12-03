export type ImageFormat = 'webp' | 'jpg' | 'png';

export interface ConversionOptions {
  format: ImageFormat;
  quality: number;
  method: number;
  lossless: boolean;
  compression: number;
  keepMetadata: boolean;
  width?: number;
  height?: number;
}

export const conversionDefaults: ConversionOptions = {
  format: 'webp',
  quality: 85,
  method: 4,
  lossless: false,
  compression: 6,
  keepMetadata: false,
};

export type ConversionSource =
  | { name: string; bytes: Uint8Array }
  | { projectId: string; imageId: string; name: string };

export type ConversionReply<T> =
  { ok: true; value: T } | { ok: false; message: string };
export interface ConversionFolder {
  token: string;
  path: string;
}
export interface ConversionClient {
  folder(): Promise<ConversionReply<ConversionFolder | null>>;
  convert(
    token: string,
    source: ConversionSource,
    options: ConversionOptions,
  ): Promise<ConversionReply<string>>;
}

export function validConversion(options: ConversionOptions): boolean {
  const integer = (n: number, min: number, max: number) =>
    Number.isInteger(n) && n >= min && n <= max;
  return (
    !!options &&
    ['webp', 'jpg', 'png'].includes(options.format) &&
    integer(options.quality, 1, 100) &&
    integer(options.method, 0, 6) &&
    integer(options.compression, 0, 9) &&
    typeof options.lossless === 'boolean' &&
    typeof options.keepMetadata === 'boolean' &&
    [options.width, options.height].every(
      (n) => n === undefined || integer(n, 1, 16384),
    )
  );
}

export function convertedFilename(base: string, format: string, number = 1) {
  const dot = base.lastIndexOf('.');
  const stem = (dot > 0 ? base.slice(0, dot) : base)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .slice(0, 120)
    .replace(/[ .]+$/g, '') || 'image';
  const safe = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(stem)
    ? '_' + stem
    : stem;
  return safe + (number === 1 ? '' : ' (' + number + ')') + '.' + format;
}
