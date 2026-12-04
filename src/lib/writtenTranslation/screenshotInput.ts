export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
export const MAX_SCREENSHOT_PIXELS = 40_000_000;
export const MAX_SCREENSHOT_SIDE = 16_384;
const IMAGE_TYPES = ['image/png', 'image/jpeg'] as const;
type ScreenshotMime = typeof IMAGE_TYPES[number];

type Dimensions = { width: number; height: number };

function fail(reason: string): never {
  throw new Error(`Invalid screenshot: ${reason}`);
}

function dimensionsOf(bytes: Uint8Array, mime: ScreenshotMime): Dimensions {
  if (mime === 'image/png') {
    if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47
      || bytes[4] !== 0x0d || bytes[5] !== 0x0a || bytes[6] !== 0x1a || bytes[7] !== 0x0a
      || bytes[8] !== 0 || bytes[9] !== 0 || bytes[10] !== 0 || bytes[11] !== 13
      || bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) {
      return fail('PNG signature or header is invalid');
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }

  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return fail('JPEG signature is invalid');
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return fail('JPEG marker sequence is invalid');
    while (at < bytes.length && bytes[at] === 0xff) at++;
    if (at >= bytes.length) break;
    const marker = bytes[at++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (at + 2 > bytes.length) break;
    const length = (bytes[at] << 8) | bytes[at + 1];
    if (length < 2 || at + length > bytes.length) return fail('JPEG segment is truncated');
    const isStartOfFrame = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker);
    if (isStartOfFrame) {
      if (length < 7) return fail('JPEG frame header is truncated');
      return { height: (bytes[at + 3] << 8) | bytes[at + 4], width: (bytes[at + 5] << 8) | bytes[at + 6] };
    }
    at += length;
  }
  return fail('JPEG dimensions are missing');
}

function validateDimensions({ width, height }: Dimensions): Dimensions {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width > MAX_SCREENSHOT_SIDE || height > MAX_SCREENSHOT_SIDE || width * height > MAX_SCREENSHOT_PIXELS) {
    return fail('image dimensions exceed the supported limit');
  }
  return { width, height };
}

async function verifyBrowserDecode(blob: Blob, expected: Dimensions, mime: ScreenshotMime): Promise<void> {
  // A JPEG decoder applies EXIF orientation; a quarter-turn exchanges the two validated axes.
  const matchesHeader = (width: number, height: number) =>
    (width === expected.width && height === expected.height)
    || (mime === 'image/jpeg' && width === expected.height && height === expected.width);
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(blob);
      if (!matchesHeader(bitmap.width, bitmap.height)) fail('decoded dimensions do not match the image header');
    } catch { return fail('image could not be decoded'); }
    finally { bitmap?.close(); }
    return;
  }

  if (typeof Image === 'undefined' || typeof URL.createObjectURL !== 'function') return fail('image decoding is unavailable');
  const url = URL.createObjectURL(blob);
  try {
    await new Promise<void>((resolve, reject) => {
      const image = new Image();
      image.onload = () => matchesHeader(image.naturalWidth, image.naturalHeight)
        ? resolve() : reject(new Error('decoded dimensions do not match the image header'));
      image.onerror = () => reject(new Error('image could not be decoded'));
      image.src = url;
    });
  } catch { return fail('image could not be decoded'); }
  finally { URL.revokeObjectURL(url); }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const blockSize = 0x8000;
  for (let at = 0; at < bytes.length; at += blockSize) {
    binary += String.fromCharCode(...bytes.subarray(at, Math.min(at + blockSize, bytes.length)));
  }
  return btoa(binary);
}

async function readBlobBytes(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  if (typeof FileReader === 'undefined') return fail('file reading is unavailable');
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Invalid screenshot: file could not be read'));
    reader.onload = () => reader.result instanceof ArrayBuffer
      ? resolve(reader.result) : reject(new Error('Invalid screenshot: file could not be read'));
    reader.readAsArrayBuffer(file);
  });
}

/** Validate a user-provided PNG/JPEG and return a bounded inline data URL. */
export async function screenshotDataUrl(file: Blob): Promise<string> {
  if (!(file instanceof Blob)) return fail('input is not a file or blob');
  if (file.size < 1 || file.size > MAX_SCREENSHOT_BYTES) return fail('file must be at most 5 MiB');
  const bytes = new Uint8Array(await readBlobBytes(file));
  const mime: ScreenshotMime = bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png'
    : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg'
      : fail('only PNG and JPEG images are supported');
  if (file.type && file.type.toLowerCase() !== mime) return fail('file type does not match its signature');
  const dimensions = validateDimensions(dimensionsOf(bytes, mime));
  await verifyBrowserDecode(file, dimensions, mime);
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

function clipboardBlobs(source: ClipboardEvent | DataTransfer): Blob[] {
  if ('clipboardData' in source && source.clipboardData) return clipboardBlobs(source.clipboardData);
  if ('items' in source) {
    const files: Blob[] = [];
    for (const item of Array.from((source as DataTransfer).items)) {
      if (item.kind !== 'file' || !IMAGE_TYPES.some(type => item.type.toLowerCase() === type)) continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
    return files;
  }
  if ('files' in source && (source as unknown as DataTransfer).files) return Array.from((source as unknown as DataTransfer).files);
  return [];
}

/** Read an explicit paste event, DataTransfer, ClipboardItem, or the clipboard after a user click. */
export async function readClipboardScreenshot(source?: ClipboardEvent | DataTransfer | ClipboardItem | Clipboard): Promise<string | null> {
  let blobs: Blob[];
  if (source && 'read' in source && typeof source.read === 'function') {
    const items = await source.read();
    for (const item of items) {
      const imageType = item.types.find(type => IMAGE_TYPES.some(allowed => allowed === type.toLowerCase()));
      if (imageType) return screenshotDataUrl(await item.getType(imageType));
    }
    return null;
  }
  if (source) {
    // A ClipboardItem's image blobs are asynchronous; handle it directly.
    if ('types' in source && 'getType' in source) {
      const item = source as unknown as ClipboardItem;
      const imageType = item.types.find(type => IMAGE_TYPES.some(allowed => allowed === type.toLowerCase()));
      return imageType ? screenshotDataUrl(await item.getType(imageType)) : null;
    }
    blobs = clipboardBlobs(source as ClipboardEvent | DataTransfer);
  } else {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (!clipboard?.read) return null;
    const items = await clipboard.read();
    for (const item of items) {
      const imageType = item.types.find(type => IMAGE_TYPES.some(allowed => allowed === type.toLowerCase()));
      if (imageType) return screenshotDataUrl(await item.getType(imageType));
    }
    return null;
  }
  return blobs.length ? screenshotDataUrl(blobs[0]) : null;
}

export function canStartScreenSnip(): boolean {
  return typeof window !== 'undefined' && window.electron?.osInfo?.platform === 'win32'
    && typeof window.electron.invoke === 'function';
}

/** Open Windows' built-in region snipper; capture completion is always a user paste. */
export async function startScreenSnip(): Promise<void> {
  if (!canStartScreenSnip()) throw new Error('Windows screen snipping is unavailable. You can press Win+Shift+S and then paste the screenshot.');
  const result = await window.electron.invoke('screenshot:start-screen-snip');
  if (!result?.ok) throw new Error(result?.code === 'unavailable'
    ? 'Windows Snipping Tool could not be opened. You can press Win+Shift+S and then paste the screenshot.'
    : 'Windows screen snipping is unavailable. You can press Win+Shift+S and then paste the screenshot.');
}
