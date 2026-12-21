import { describe, expect, it } from 'vitest';
import { encodePalette, suggestedFileName } from '../src/domain/paletteExporter';

const sampleColors = [
  { red: 200, green: 90, blue: 50 },
  { red: 58, green: 124, blue: 165 }
];

describe('paletteExporter', () => {
  it('sanitizes filenames across formats', () => {
    expect(suggestedFileName('  Studio: Ceramics / 2026?  ', 'ase')).toBe('Studio_Ceramics_2026.ase');
    expect(suggestedFileName('///', 'gpl')).toBe('colorscan-palette.gpl');
    expect(suggestedFileName('My Palette', 'hex')).toBe('My_Palette.hex');
  });

  it('encodes HEX list as uppercase 6-char lines', () => {
    const bytes = encodePalette('Studio', sampleColors, 'hex');
    const text = new TextDecoder().decode(bytes);
    expect(text).toBe('C85A32\n3A7CA5\n');
  });

  it('encodes GIMP Palette (.gpl) with padded RGB columns and hex labels', () => {
    const bytes = encodePalette('Studio\nWarm', sampleColors, 'gpl');
    const text = new TextDecoder().decode(bytes);
    expect(text).toBe(
      'GIMP Palette\n' +
        'Name: Studio Warm\n' +
        'Columns: 0\n' +
        '# Exported from ColorScan\n' +
        '200  90  50\t#C85A32\n' +
        ' 58 124 165\t#3A7CA5\n'
    );
  });

  it('encodes valid big-endian Adobe Swatch Exchange (.ase) binary', () => {
    const bytes = encodePalette('Set', sampleColors, 'ase');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    // Signature "ASEF", version 1.0, 4 blocks (group start + 2 colors + group end).
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('ASEF');
    expect(view.getUint16(4, false)).toBe(1);
    expect(view.getUint16(6, false)).toBe(0);
    expect(view.getUint32(8, false)).toBe(4);

    // Group start block 0xC001 with UTF-16BE "Set" + null terminator.
    expect(view.getUint16(12, false)).toBe(0xc001);
    const groupBodyLen = view.getUint32(14, false);
    expect(groupBodyLen).toBe(2 + 6 + 2);
    expect(view.getUint16(18, false)).toBe(4);

    // First color block right after group start.
    const c1Offset = 12 + 6 + groupBodyLen;
    expect(view.getUint16(c1Offset, false)).toBe(0x0001);
    const c1Len = view.getUint32(c1Offset + 2, false);
    const c1NameChars = view.getUint16(c1Offset + 6, false);
    expect(c1NameChars).toBe(8); // "#C85A32" + null terminator
    const modelOffset = c1Offset + 8 + c1NameChars * 2;
    expect(String.fromCharCode(...bytes.slice(modelOffset, modelOffset + 4))).toBe('RGB ');
    expect(view.getFloat32(modelOffset + 4, false)).toBeCloseTo(200 / 255, 5);
    expect(view.getFloat32(modelOffset + 8, false)).toBeCloseTo(90 / 255, 5);
    expect(view.getFloat32(modelOffset + 12, false)).toBeCloseTo(50 / 255, 5);
    expect(view.getUint16(modelOffset + 16, false)).toBe(2);

    // Ends with group end block 0xC002 of length 0.
    const tailOffset = bytes.length - 6;
    expect(view.getUint16(tailOffset, false)).toBe(0xc002);
    expect(view.getUint32(tailOffset + 2, false)).toBe(0);
    expect(c1Offset + 6 + c1Len).toBeLessThan(tailOffset);
  });

  it('throws when exporting an empty palette', () => {
    expect(() => encodePalette('Empty', [], 'hex')).toThrow();
  });
});
