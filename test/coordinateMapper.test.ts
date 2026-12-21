import { describe, expect, it } from 'vitest';
import { mapContainPoint, mapCoverPoint } from '../src/domain/coordinateMapper';

describe('coordinateMapper', () => {
  it('maps centered point accurately for contain fit', () => {
    expect(mapContainPoint(200, 100, 400, 200, 1000, 500)).toEqual({ x: 500, y: 250 });
  });

  it('returns null in letterbox top/bottom margins', () => {
    // 2:1 image inside a 400x400 square renders at y in [100, 300].
    expect(mapContainPoint(200, 50, 400, 400, 1000, 500)).toBeNull();
    expect(mapContainPoint(200, 350, 400, 400, 1000, 500)).toBeNull();
    expect(mapContainPoint(0, 100, 400, 400, 1000, 500)).toEqual({ x: 0, y: 0 });
  });

  it('returns null in pillarbox left/right margins', () => {
    // 1:2 portrait image inside a 400x400 square renders at x in [100, 300].
    expect(mapContainPoint(50, 200, 400, 400, 500, 1000)).toBeNull();
    expect(mapContainPoint(350, 200, 400, 400, 500, 1000)).toBeNull();
    expect(mapContainPoint(299.9, 399.9, 400, 400, 500, 1000)).toEqual({ x: 499, y: 999 });
  });

  it('returns null for invalid bounds', () => {
    expect(mapContainPoint(10, 10, 0, 100, 100, 100)).toBeNull();
    expect(mapCoverPoint(10, 10, 100, 100, 0, 100)).toBeNull();
  });

  it('maps cover-cropped landscape video into portrait viewport', () => {
    // 1920x1080 video in 360x640 viewport crops horizontally; center maps to (960, 540).
    expect(mapCoverPoint(180, 320, 360, 640, 1920, 1080)).toEqual({ x: 960, y: 540 });
    // Left edge lies inside the cropped horizontal window (> 0, < 960).
    const leftEdge = mapCoverPoint(0, 320, 360, 640, 1920, 1080);
    expect(leftEdge).not.toBeNull();
    expect(leftEdge!.x).toBeGreaterThan(500);
    expect(leftEdge!.x).toBeLessThan(700);
    expect(leftEdge!.y).toBe(540);
  });

  it('maps cover-cropped portrait video into landscape viewport and mirrors front camera', () => {
    const unmirrored = mapCoverPoint(0, 0, 800, 400, 600, 1200, false);
    const mirrored = mapCoverPoint(0, 0, 800, 400, 600, 1200, true);
    expect(unmirrored).not.toBeNull();
    expect(mirrored).not.toBeNull();
    expect(unmirrored!.x).toBe(0);
    expect(mirrored!.x).toBe(599);
    expect(mirrored!.y).toBe(unmirrored!.y);
  });
});
