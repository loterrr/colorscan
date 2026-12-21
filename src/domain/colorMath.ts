export interface RgbColor {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
}

export interface HslColor {
  readonly hue: number;
  readonly saturation: number;
  readonly lightness: number;
}

export interface HsvColor {
  readonly hue: number;
  readonly saturation: number;
  readonly value: number;
}

export interface ColorFormats {
  readonly rgb: RgbColor;
  readonly hex: string;
  readonly hsl: HslColor;
  readonly hsv: HsvColor;
  readonly rgbText: string;
  readonly hslText: string;
  readonly hsvText: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function toHexByte(channel: number): string {
  return channel.toString(16).toUpperCase().padStart(2, '0');
}

export function colorFromRgb(red: number, green: number, blue: number): ColorFormats {
  const rgb: RgbColor = {
    red: clamp(Math.round(red), 0, 255),
    green: clamp(Math.round(green), 0, 255),
    blue: clamp(Math.round(blue), 0, 255)
  };

  const r = rgb.red / 255;
  const g = rgb.green / 255;
  const b = rgb.blue / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let rawHue = 0;
  if (delta !== 0) {
    if (max === r) {
      rawHue = 60 * (((g - b) / delta) % 6);
    } else if (max === g) {
      rawHue = 60 * ((b - r) / delta + 2);
    } else {
      rawHue = 60 * ((r - g) / delta + 4);
    }
  }
  const positiveHue = rawHue < 0 ? rawHue + 360 : rawHue;
  const hue = Math.round(positiveHue) % 360;

  const lightness = (max + min) / 2;
  const hslSat = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  const hsvSat = max === 0 ? 0 : delta / max;

  const hsl: HslColor = {
    hue,
    saturation: clamp(Math.round(hslSat * 100), 0, 100),
    lightness: clamp(Math.round(lightness * 100), 0, 100)
  };

  const hsv: HsvColor = {
    hue,
    saturation: clamp(Math.round(hsvSat * 100), 0, 100),
    value: clamp(Math.round(max * 100), 0, 100)
  };

  const hex = `#${toHexByte(rgb.red)}${toHexByte(rgb.green)}${toHexByte(rgb.blue)}`;

  return {
    rgb,
    hex,
    hsl,
    hsv,
    rgbText: `rgb(${rgb.red}, ${rgb.green}, ${rgb.blue})`,
    hslText: `hsl(${hsl.hue}, ${hsl.saturation}%, ${hsl.lightness}%)`,
    hsvText: `hsv(${hsv.hue}, ${hsv.saturation}%, ${hsv.value}%)`
  };
}

export function parseHexColor(input: string): RgbColor | null {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(input.trim());
  if (!match) return null;
  const value = match[1];
  return {
    red: parseInt(value.slice(0, 2), 16),
    green: parseInt(value.slice(2, 4), 16),
    blue: parseInt(value.slice(4, 6), 16)
  };
}
