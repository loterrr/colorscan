export interface PixelPoint {
  readonly x: number;
  readonly y: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function mapContainPoint(
  tapX: number,
  tapY: number,
  viewWidth: number,
  viewHeight: number,
  sourceWidth: number,
  sourceHeight: number
): PixelPoint | null {
  if (viewWidth <= 0 || viewHeight <= 0 || sourceWidth <= 0 || sourceHeight <= 0) {
    return null;
  }

  const scale = Math.min(viewWidth / sourceWidth, viewHeight / sourceHeight);
  const renderedWidth = sourceWidth * scale;
  const renderedHeight = sourceHeight * scale;
  const offsetX = (viewWidth - renderedWidth) / 2;
  const offsetY = (viewHeight - renderedHeight) / 2;

  const relX = tapX - offsetX;
  const relY = tapY - offsetY;
  if (relX < 0 || relX >= renderedWidth || relY < 0 || relY >= renderedHeight) {
    return null;
  }

  return {
    x: clamp(Math.floor((relX / renderedWidth) * sourceWidth), 0, sourceWidth - 1),
    y: clamp(Math.floor((relY / renderedHeight) * sourceHeight), 0, sourceHeight - 1)
  };
}

export function mapCoverPoint(
  tapX: number,
  tapY: number,
  viewWidth: number,
  viewHeight: number,
  sourceWidth: number,
  sourceHeight: number,
  isMirrored = false
): PixelPoint | null {
  if (viewWidth <= 0 || viewHeight <= 0 || sourceWidth <= 0 || sourceHeight <= 0) {
    return null;
  }

  const scale = Math.max(viewWidth / sourceWidth, viewHeight / sourceHeight);
  const renderedWidth = sourceWidth * scale;
  const renderedHeight = sourceHeight * scale;
  const offsetX = (viewWidth - renderedWidth) / 2;
  const offsetY = (viewHeight - renderedHeight) / 2;

  const uprightNormX = clamp((tapX - offsetX) / renderedWidth, 0, 1);
  const uprightNormY = clamp((tapY - offsetY) / renderedHeight, 0, 1);
  const nx = isMirrored ? 1 - uprightNormX : uprightNormX;

  return {
    x: clamp(Math.floor(nx * sourceWidth), 0, sourceWidth - 1),
    y: clamp(Math.floor(uprightNormY * sourceHeight), 0, sourceHeight - 1)
  };
}
