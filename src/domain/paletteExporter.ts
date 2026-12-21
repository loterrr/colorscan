import { colorFromRgb, type RgbColor } from './colorMath';

export type PaletteExportFormat = 'ase' | 'gpl' | 'hex';

export interface PaletteFormatMeta {
  readonly format: PaletteExportFormat;
  readonly extension: PaletteExportFormat;
  readonly mimeType: string;
  readonly label: string;
  readonly compatibleApps: string;
}

export const PALETTE_EXPORT_FORMATS: readonly PaletteFormatMeta[] = [
  {
    format: 'ase',
    extension: 'ase',
    mimeType: 'application/octet-stream',
    label: 'Adobe Swatch (.ase)',
    compatibleApps: 'Photoshop, Illustrator, Affinity, Clip Studio'
  },
  {
    format: 'gpl',
    extension: 'gpl',
    mimeType: 'text/plain',
    label: 'GIMP Palette (.gpl)',
    compatibleApps: 'GIMP, Krita, Inkscape, Aseprite, Blender'
  },
  {
    format: 'hex',
    extension: 'hex',
    mimeType: 'text/plain',
    label: 'HEX List (.hex)',
    compatibleApps: 'Lospec, Coolors, Aseprite, plain text'
  }
];

export function formatMeta(format: PaletteExportFormat): PaletteFormatMeta {
  return PALETTE_EXPORT_FORMATS.find((item) => item.format === format) ?? PALETTE_EXPORT_FORMATS[0];
}

export function suggestedFileName(name: string, format: PaletteExportFormat): string {
  const sanitized = name
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001F\s]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_.]+|[_.]+$/g, '');
  const base = sanitized || 'colorscan-palette';
  return `${base}.${format}`;
}

export function encodePalette(
  name: string,
  colors: readonly RgbColor[],
  format: PaletteExportFormat
): Uint8Array {
  if (colors.length === 0) {
    throw new Error('Cannot export an empty palette.');
  }
  const cleanName = sanitizeLabel(name) || 'ColorScan Palette';
  const encoder = new TextEncoder();

  switch (format) {
    case 'ase':
      return encodeAse(cleanName, colors);
    case 'gpl':
      return encoder.encode(encodeGpl(cleanName, colors));
    case 'hex':
      return encoder.encode(encodeHex(colors));
  }
}

function sanitizeLabel(raw: string): string {
  return raw.replace(/[\r\n\u0000]/g, ' ').trim();
}

function encodeUtf16Be(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < text.length; i += 1) {
    view.setUint16(i * 2, text.charCodeAt(i), false);
  }
  return out;
}

function encodeAse(name: string, colors: readonly RgbColor[]): Uint8Array {
  const chunks: Uint8Array[] = [];

  // Header: "ASEF", version 1.0, block count = group start + colors + group end.
  const header = new Uint8Array(12);
  const headerView = new DataView(header.buffer);
  header.set([0x41, 0x53, 0x45, 0x46], 0);
  headerView.setUint16(4, 1, false);
  headerView.setUint16(6, 0, false);
  headerView.setUint32(8, colors.length + 2, false);
  chunks.push(header);

  const groupNameBytes = encodeUtf16Be(name);
  const groupBodyLength = 2 + groupNameBytes.length + 2;
  const groupStart = new Uint8Array(6 + groupBodyLength);
  const groupView = new DataView(groupStart.buffer);
  groupView.setUint16(0, 0xc001, false);
  groupView.setUint32(2, groupBodyLength, false);
  groupView.setUint16(6, groupNameBytes.length / 2 + 1, false);
  groupStart.set(groupNameBytes, 8);
  groupView.setUint16(8 + groupNameBytes.length, 0, false);
  chunks.push(groupStart);

  for (const color of colors) {
    const label = colorFromRgb(color.red, color.green, color.blue).hex;
    const labelBytes = encodeUtf16Be(label);
    const bodyLength = 2 + labelBytes.length + 2 + 4 + 12 + 2;
    const block = new Uint8Array(6 + bodyLength);
    const view = new DataView(block.buffer);
    let offset = 0;
    view.setUint16(offset, 0x0001, false);
    offset += 2;
    view.setUint32(offset, bodyLength, false);
    offset += 4;
    view.setUint16(offset, labelBytes.length / 2 + 1, false);
    offset += 2;
    block.set(labelBytes, offset);
    offset += labelBytes.length;
    view.setUint16(offset, 0, false);
    offset += 2;
    // "RGB " model tag.
    block.set([0x52, 0x47, 0x42, 0x20], offset);
    offset += 4;
    view.setFloat32(offset, color.red / 255, false);
    offset += 4;
    view.setFloat32(offset, color.green / 255, false);
    offset += 4;
    view.setFloat32(offset, color.blue / 255, false);
    offset += 4;
    view.setUint16(offset, 2, false);
    chunks.push(block);
  }

  const groupEnd = new Uint8Array(6);
  const endView = new DataView(groupEnd.buffer);
  endView.setUint16(0, 0xc002, false);
  endView.setUint32(2, 0, false);
  chunks.push(groupEnd);

  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const merged = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    merged.set(chunk, cursor);
    cursor += chunk.length;
  }
  return merged;
}

function encodeGpl(name: string, colors: readonly RgbColor[]): string {
  const lines = ['GIMP Palette', `Name: ${name}`, 'Columns: 0', '# Exported from ColorScan'];
  for (const color of colors) {
    const { rgb, hex } = colorFromRgb(color.red, color.green, color.blue);
    const r = String(rgb.red).padStart(3, ' ');
    const g = String(rgb.green).padStart(3, ' ');
    const b = String(rgb.blue).padStart(3, ' ');
    lines.push(`${r} ${g} ${b}\t${hex}`);
  }
  return `${lines.join('\n')}\n`;
}

function encodeHex(colors: readonly RgbColor[]): string {
  return `${colors.map((c) => colorFromRgb(c.red, c.green, c.blue).hex.slice(1)).join('\n')}\n`;
}
