import { describe, expect, it } from 'vitest';
import { colorFromRgb, parseHexColor } from '../src/domain/colorMath';

describe('colorMath', () => {
  it('converts primary red accurately', () => {
    const result = colorFromRgb(255, 0, 0);
    expect(result.hex).toBe('#FF0000');
    expect(result.rgbText).toBe('rgb(255, 0, 0)');
    expect(result.hslText).toBe('hsl(0, 100%, 50%)');
    expect(result.hsvText).toBe('hsv(0, 100%, 100%)');
  });

  it('converts primary green and blue accurately', () => {
    const green = colorFromRgb(0, 255, 0);
    expect(green.hex).toBe('#00FF00');
    expect(green.hslText).toBe('hsl(120, 100%, 50%)');
    expect(green.hsvText).toBe('hsv(120, 100%, 100%)');

    const blue = colorFromRgb(0, 0, 255);
    expect(blue.hex).toBe('#0000FF');
    expect(blue.hslText).toBe('hsl(240, 100%, 50%)');
    expect(blue.hsvText).toBe('hsv(240, 100%, 100%)');
  });

  it('converts secondary colors accurately', () => {
    expect(colorFromRgb(0, 255, 255).hslText).toBe('hsl(180, 100%, 50%)');
    expect(colorFromRgb(255, 0, 255).hslText).toBe('hsl(300, 100%, 50%)');
    expect(colorFromRgb(255, 255, 0).hslText).toBe('hsl(60, 100%, 50%)');
  });

  it('assigns zero hue and saturation to achromatic colors', () => {
    const black = colorFromRgb(0, 0, 0);
    expect(black.hex).toBe('#000000');
    expect(black.hslText).toBe('hsl(0, 0%, 0%)');
    expect(black.hsvText).toBe('hsv(0, 0%, 0%)');

    const white = colorFromRgb(255, 255, 255);
    expect(white.hex).toBe('#FFFFFF');
    expect(white.hslText).toBe('hsl(0, 0%, 100%)');
    expect(white.hsvText).toBe('hsv(0, 0%, 100%)');

    const gray = colorFromRgb(128, 128, 128);
    expect(gray.hex).toBe('#808080');
    expect(gray.hslText).toBe('hsl(0, 0%, 50%)');
    expect(gray.hsvText).toBe('hsv(0, 0%, 50%)');
  });

  it('converts studio palette colors deterministically', () => {
    const terracotta = colorFromRgb(200, 90, 50);
    expect(terracotta.hex).toBe('#C85A32');
    expect(terracotta.rgbText).toBe('rgb(200, 90, 50)');
    expect(terracotta.hslText).toBe('hsl(16, 60%, 49%)');
    expect(terracotta.hsvText).toBe('hsv(16, 75%, 78%)');

    const steelBlue = colorFromRgb(58, 124, 165);
    expect(steelBlue.hex).toBe('#3A7CA5');
    expect(steelBlue.rgbText).toBe('rgb(58, 124, 165)');
    expect(steelBlue.hslText).toBe('hsl(203, 48%, 44%)');
    expect(steelBlue.hsvText).toBe('hsv(203, 65%, 65%)');
  });

  it('wraps hue near 360 to zero', () => {
    const nearRed = colorFromRgb(255, 0, 1);
    expect(nearRed.hsl.hue).toBe(0);
    expect(nearRed.hsv.hue).toBe(0);
  });

  it('clamps out-of-range channels and parses valid hex strings', () => {
    const clamped = colorFromRgb(-5, 300, 12.4);
    expect(clamped.hex).toBe('#00FF0C');
    expect(clamped.rgb).toEqual({ red: 0, green: 255, blue: 12 });

    expect(parseHexColor('#3a7ca5')).toEqual({ red: 58, green: 124, blue: 165 });
    expect(parseHexColor('3A7CA5')).toEqual({ red: 58, green: 124, blue: 165 });
    expect(parseHexColor('#FFF')).toBeNull();
    expect(parseHexColor('not-a-hex')).toBeNull();
  });
});
