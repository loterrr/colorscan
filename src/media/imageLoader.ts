import { colorFromRgb, type ColorFormats } from '../domain/colorMath';
import { mapContainPoint } from '../domain/coordinateMapper';

const MAX_DIMENSION = 2048;

export interface LoadedImage {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  name: string;
}

export async function loadImageFile(file: File | Blob): Promise<LoadedImage> {
  const name = file instanceof File && file.name ? file.name : 'pasted-image';
  const source = await decodeImageSource(file);

  const naturalWidth = source instanceof ImageBitmap ? source.width : source.naturalWidth;
  const naturalHeight = source instanceof ImageBitmap ? source.height : source.naturalHeight;
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    if (source instanceof ImageBitmap) source.close();
    throw new Error('Could not read image dimensions.');
  }

  const longest = Math.max(naturalWidth, naturalHeight);
  const scale = longest > MAX_DIMENSION ? MAX_DIMENSION / longest : 1;
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    if (source instanceof ImageBitmap) source.close();
    throw new Error('Canvas 2D context is unavailable.');
  }

  ctx.drawImage(source, 0, 0, width, height);
  if (source instanceof ImageBitmap) source.close();

  return { canvas, ctx, width, height, name };
}

export function renderLoadedImage(target: HTMLCanvasElement, image: LoadedImage): void {
  const rect = target.getBoundingClientRect();
  const cssW = Math.max(1, Math.round(rect.width));
  const cssH = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  target.width = Math.round(cssW * dpr);
  target.height = Math.round(cssH * dpr);

  const ctx = target.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0B0C0E';
  ctx.fillRect(0, 0, cssW, cssH);

  const scale = Math.min(cssW / image.width, cssH / image.height);
  const drawW = image.width * scale;
  const drawH = image.height * scale;
  const offsetX = (cssW - drawW) / 2;
  const offsetY = (cssH - drawH) / 2;
  ctx.drawImage(image.canvas, offsetX, offsetY, drawW, drawH);
}

export function sampleLoadedImage(
  image: LoadedImage,
  tapX: number,
  tapY: number,
  viewWidth: number,
  viewHeight: number
): ColorFormats | null {
  const pt = mapContainPoint(tapX, tapY, viewWidth, viewHeight, image.width, image.height);
  if (!pt) return null;
  const data = image.ctx.getImageData(pt.x, pt.y, 1, 1).data;
  return colorFromRgb(data[0], data[1], data[2]);
}

async function decodeImageSource(file: File | Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file);
    } catch {
      // Fall through to HTMLImageElement for formats createImageBitmap rejects.
    }
  }

  return new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode the selected image.'));
    };
    img.src = url;
  });
}
