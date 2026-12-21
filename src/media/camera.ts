import { colorFromRgb, type ColorFormats } from '../domain/colorMath';
import { mapCoverPoint } from '../domain/coordinateMapper';

export type CameraFacing = 'environment' | 'user';
export type CameraErrorKind = 'insecure-context' | 'permission-denied' | 'hardware-unavailable';

export interface CameraStartResult {
  ok: boolean;
  error?: CameraErrorKind;
  message?: string;
  hasMultipleCameras?: boolean;
}

export class CameraController {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private readonly sampleCanvas: HTMLCanvasElement;
  private readonly sampleCtx: CanvasRenderingContext2D | null;
  private facing: CameraFacing = 'environment';

  constructor() {
    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = 1;
    this.sampleCanvas.height = 1;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
  }

  get currentFacing(): CameraFacing {
    return this.facing;
  }

  get isMirrored(): boolean {
    return this.facing === 'user';
  }

  get isActive(): boolean {
    return this.stream !== null;
  }

  async start(video: HTMLVideoElement, facing: CameraFacing = this.facing): Promise<CameraStartResult> {
    this.stop();
    this.video = video;
    this.facing = facing;

    if (!window.isSecureContext) {
      return {
        ok: false,
        error: 'insecure-context',
        message: 'Live camera requires HTTPS (or localhost). Open a photo instead.'
      };
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return {
        ok: false,
        error: 'hardware-unavailable',
        message: 'Camera API is unavailable in this browser. Open a photo instead.'
      };
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false
      });

      this.stream = stream;
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      await video.play();

      const hasMultipleCameras = await this.detectMultipleCameras();
      return { ok: true, hasMultipleCameras };
    } catch (err) {
      this.stop();
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        return {
          ok: false,
          error: 'permission-denied',
          message: 'Camera permission was denied. Allow camera access in your browser settings or pick a photo.'
        };
      }
      return {
        ok: false,
        error: 'hardware-unavailable',
        message: 'No camera is available on this device. Pick or drop a photo to sample colors.'
      };
    }
  }

  async flip(video: HTMLVideoElement): Promise<CameraStartResult> {
    const previous = this.facing;
    const next: CameraFacing = previous === 'environment' ? 'user' : 'environment';
    const result = await this.start(video, next);
    if (!result.ok && result.error === 'hardware-unavailable') {
      return this.start(video, previous);
    }
    return result;
  }

  sampleAt(tapX: number, tapY: number, viewWidth: number, viewHeight: number): ColorFormats | null {
    const video = this.video;
    if (!video || !this.stream || !this.sampleCtx || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    const pt = mapCoverPoint(
      tapX,
      tapY,
      viewWidth,
      viewHeight,
      video.videoWidth,
      video.videoHeight,
      this.isMirrored
    );
    if (!pt) return null;

    try {
      this.sampleCtx.drawImage(video, pt.x, pt.y, 1, 1, 0, 0, 1, 1);
      const data = this.sampleCtx.getImageData(0, 0, 1, 1).data;
      return colorFromRgb(data[0], data[1], data[2]);
    } catch {
      return null;
    }
  }

  stop(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
  }

  private async detectMultipleCameras(): Promise<boolean> {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
      return false;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter((device) => device.kind === 'videoinput').length > 1;
    } catch {
      return false;
    }
  }
}
