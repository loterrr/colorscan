import {
  ColorScanStore,
  hasCompletedOnboarding,
  markOnboardingCompleted,
  type ColorPalette,
  type SavedColorEntry
} from '../data/storage';
import { colorFromRgb, parseHexColor, type ColorFormats } from '../domain/colorMath';
import {
  encodePalette,
  formatMeta,
  PALETTE_EXPORT_FORMATS,
  suggestedFileName,
  type PaletteExportFormat
} from '../domain/paletteExporter';
import { CameraController } from '../media/camera';
import { loadImageFile, renderLoadedImage, sampleLoadedImage, type LoadedImage } from '../media/imageLoader';
import { InstallManager, isIosSafari } from '../pwa/install';
import { icons } from './icons';

type CaptureMode = 'camera' | 'photo';
type HistoryTab = 'colors' | 'palettes';

interface EyeDropperResult {
  sRGBHex: string;
}

interface EyeDropperConstructor {
  new (): { open(): Promise<EyeDropperResult> };
}

interface AppState {
  mode: CaptureMode;
  selectedColor: ColorFormats | null;
  reticle: { x: number; y: number };
  cameraActive: boolean;
  cameraError: string | null;
  cameraErrorKind: 'insecure-context' | 'permission-denied' | 'hardware-unavailable' | null;
  hasMultipleCameras: boolean;
  loadedImage: LoadedImage | null;
  imageError: string | null;
  historyOpen: boolean;
  historyTab: HistoryTab;
  history: SavedColorEntry[];
  palettes: ColorPalette[];
  selectingForPalette: boolean;
  selectedHistoryIds: number[];
  exportOpenFor: number | null;
  exportFeedback: { message: string; isError: boolean } | null;
  onboardingOpen: boolean;
  onboardingPage: number;
  offline: boolean;
  offlineReady: boolean;
  updateReady: boolean;
}

const ONBOARDING_PAGES = [
  {
    title: 'Point, drag, sample.',
    body: 'Aim the reticle at any color in your live camera or a local photo to read HEX, RGB, HSL, and HSV values.',
    icon: () => icons.camera(36)
  },
  {
    title: 'Every saved color, kept.',
    body: 'Tap Save to keep colors in local History. Reopen any swatch to copy its values, or pick several to build a palette.',
    icon: () => icons.history(36)
  },
  {
    title: 'Take palettes anywhere.',
    body: 'Export saved palettes as .ase, .gpl, or .hex for Photoshop, Illustrator, GIMP, Krita, Blender, and code editors.',
    icon: () => icons.export(36)
  }
];

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#39;';
      default: return ch;
    }
  });
}

function copyText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  }
  fallbackCopy(text);
  return Promise.resolve();
}

function fallbackCopy(text: string): void {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    document.body.removeChild(area);
  } catch {
    // Ignore clipboard restrictions.
  }
}

export class ColorScanApp {
  private readonly store = new ColorScanStore();
  private readonly camera = new CameraController();
  private readonly installManager = new InstallManager();
  private readonly supportsEyeDropper = 'EyeDropper' in window;
  private readonly state: AppState;
  private updateSwFn: ((reload?: boolean) => Promise<void>) | null = null;

  private stageWrap!: HTMLElement;
  private viewportSurface!: HTMLElement;
  private cameraVideo!: HTMLVideoElement;
  private photoCanvas!: HTMLCanvasElement;
  private reticleEl!: HTMLElement;
  private reticleFill!: HTMLElement;
  private fallbackEl!: HTMLElement;
  private sceneMetaEl!: HTMLElement;
  private fileInput!: HTMLInputElement;
  private historyOverlay!: HTMLElement;
  private onboardingEl!: HTMLElement;
  private installDialog!: HTMLDialogElement;
  private toastEl!: HTMLElement;
  private btnModeCamera!: HTMLButtonElement;
  private btnModePhoto!: HTMLButtonElement;
  private btnFlip!: HTMLButtonElement;
  private btnEyeDropper!: HTMLButtonElement;
  private btnInstall!: HTMLButtonElement;
  private btnHistory!: HTMLButtonElement;
  private histCountEl!: HTMLElement;
  private swatchHero!: HTMLElement;
  private btnCopyHex!: HTMLButtonElement;
  private valHex!: HTMLElement;
  private valRgb!: HTMLElement;
  private valHsl!: HTMLElement;
  private valHsv!: HTMLElement;
  private btnSave!: HTMLButtonElement;
  private offlineBadge!: HTMLElement;
  private offlineDot!: HTMLElement;
  private offlineText!: HTMLElement;
  private toastTimer: number | null = null;
  private dragging = false;
  private resizeObserver: ResizeObserver | null = null;

  constructor(private readonly root: HTMLElement) {
    this.state = {
      mode: 'camera',
      selectedColor: null,
      reticle: { x: 0.5, y: 0.5 },
      cameraActive: false,
      cameraError: null,
      cameraErrorKind: null,
      hasMultipleCameras: false,
      loadedImage: null,
      imageError: null,
      historyOpen: false,
      historyTab: 'colors',
      history: [],
      palettes: [],
      selectingForPalette: false,
      selectedHistoryIds: [],
      exportOpenFor: null,
      exportFeedback: null,
      onboardingOpen: !hasCompletedOnboarding(),
      onboardingPage: 0,
      offline: !navigator.onLine,
      offlineReady: false,
      updateReady: false
    };
  }

  async mount(): Promise<void> {
    this.renderShell();
    this.bindElements();
    this.bindEvents();
    this.installManager.onChange(() => this.syncInstallUI());
    this.syncOfflineUI();
    this.syncInstallUI();
    this.syncInspector();
    this.syncModeUI();
    await this.reloadData();

    if (this.state.onboardingOpen) {
      this.renderOnboarding();
      this.onboardingEl.hidden = false;
    } else {
      void this.startCamera();
    }
  }

  setUpdateHandler(updateSw: (reload?: boolean) => Promise<void>): void {
    this.updateSwFn = updateSw;
  }

  notifyOfflineReady(): void {
    this.state.offlineReady = true;
    this.syncOfflineUI();
  }

  notifyUpdateReady(): void {
    this.state.updateReady = true;
    this.showUpdateToast();
  }

  private renderShell(): void {
    this.root.innerHTML = `
      <div class="app-shell">
        <div class="stage-wrap" id="stage-wrap">
          <div class="floating-top">
            <div class="pill-bar" role="tablist" aria-label="Capture mode">
              <button type="button" class="pill-btn" id="btn-mode-camera" aria-pressed="true">
                ${icons.camera(15)}<span>Camera</span>
              </button>
              <button type="button" class="pill-btn" id="btn-mode-photo" aria-pressed="false">
                ${icons.photo(15)}<span>Photo</span>
              </button>
            </div>
            <div class="pill-group-right">
              <button type="button" class="action-pill icon-only" id="btn-flip" title="Switch camera" aria-label="Switch camera" hidden>
                ${icons.flip(15)}
              </button>
              <button type="button" class="action-pill icon-only" id="btn-eyedropper" title="Pick screen color" aria-label="Pick screen color" ${this.supportsEyeDropper ? '' : 'hidden'}>
                ${icons.eyedropper(15)}
              </button>
              <button type="button" class="action-pill" id="btn-install" title="Install ColorScan for offline use">
                ${icons.install(15)}<span class="hide-mobile-label">Install</span>
              </button>
              <button type="button" class="action-pill" id="btn-open-history">
                ${icons.history(15)}<span>History (<span id="hist-count">0</span>)</span>
              </button>
            </div>
          </div>

          <div class="viewport-surface" id="viewport-surface">
            <video id="camera-video" playsinline muted autoplay></video>
            <canvas id="photo-canvas" hidden></canvas>
            <div class="reticle" id="reticle" hidden><span class="reticle-fill" id="reticle-fill"></span></div>
            <div class="viewport-fallback" id="viewport-fallback" hidden></div>
            <div class="scene-meta" id="scene-meta" hidden></div>
          </div>
        </div>

        <aside class="inspector" aria-label="Color inspector">
          <div class="inspector-head">
            <div class="inspector-identity">
              <div class="swatch-hero" id="swatch-hero" role="img" aria-label="No color selected"></div>
              <div>
                <button type="button" class="hex-copy-btn" id="btn-copy-hex" data-copy-format="hex" disabled title="Copy HEX">
                  <span class="hex-readout is-empty" id="val-hex">No color</span>
                </button>
                <span class="inspector-sub" id="inspector-sub">Click or drag preview to sample</span>
              </div>
            </div>
            <button type="button" class="save-btn" id="btn-save" disabled>Save</button>
          </div>

          <div class="code-table">
            <button type="button" class="code-row" data-copy-format="rgb" disabled>
              <span class="code-label">RGB</span>
              <span class="code-value" id="val-rgb">--</span>
            </button>
            <button type="button" class="code-row" data-copy-format="hsl" disabled>
              <span class="code-label">HSL</span>
              <span class="code-value" id="val-hsl">--</span>
            </button>
            <button type="button" class="code-row" data-copy-format="hsv" disabled>
              <span class="code-label">HSV</span>
              <span class="code-value" id="val-hsv">--</span>
            </button>
          </div>

          <div class="inspector-footer">
            <span class="status-badge" id="offline-badge">
              <span class="status-dot" id="offline-dot"></span>
              <span id="offline-text">Offline ready</span>
            </span>
            <button type="button" class="btn-sm" id="btn-open-guide">${icons.help(13)}<span>Guide</span></button>
          </div>
        </aside>
      </div>

      <input type="file" accept="image/*" id="file-input" hidden>

      <section class="history-overlay" id="history-overlay" hidden aria-label="History and palettes"></section>

      <section class="onboarding-screen" id="onboarding" hidden aria-label="First-launch guide"></section>

      <dialog class="app-dialog" id="install-dialog" aria-labelledby="install-title">
        <div class="dlg-head">
          <h2 class="dlg-title" id="install-title">Install ColorScan offline</h2>
          <button type="button" class="btn-sm" id="install-close">Close</button>
        </div>
        <div class="dlg-body" id="install-dialog-body"></div>
      </dialog>

      <div class="toast-line" id="toast" hidden role="status" aria-live="polite"></div>
    `;
  }

  private bindElements(): void {
    this.stageWrap = this.requireEl('stage-wrap');
    this.viewportSurface = this.requireEl('viewport-surface');
    this.cameraVideo = this.requireEl('camera-video') as HTMLVideoElement;
    this.photoCanvas = this.requireEl('photo-canvas') as HTMLCanvasElement;
    this.reticleEl = this.requireEl('reticle');
    this.reticleFill = this.requireEl('reticle-fill');
    this.fallbackEl = this.requireEl('viewport-fallback');
    this.sceneMetaEl = this.requireEl('scene-meta');
    this.fileInput = this.requireEl('file-input') as HTMLInputElement;
    this.historyOverlay = this.requireEl('history-overlay');
    this.onboardingEl = this.requireEl('onboarding');
    this.installDialog = this.requireEl('install-dialog') as HTMLDialogElement;
    this.toastEl = this.requireEl('toast');
    this.btnModeCamera = this.requireEl('btn-mode-camera') as HTMLButtonElement;
    this.btnModePhoto = this.requireEl('btn-mode-photo') as HTMLButtonElement;
    this.btnFlip = this.requireEl('btn-flip') as HTMLButtonElement;
    this.btnEyeDropper = this.requireEl('btn-eyedropper') as HTMLButtonElement;
    this.btnInstall = this.requireEl('btn-install') as HTMLButtonElement;
    this.btnHistory = this.requireEl('btn-open-history') as HTMLButtonElement;
    this.histCountEl = this.requireEl('hist-count');
    this.swatchHero = this.requireEl('swatch-hero');
    this.btnCopyHex = this.requireEl('btn-copy-hex') as HTMLButtonElement;
    this.valHex = this.requireEl('val-hex');
    this.valRgb = this.requireEl('val-rgb');
    this.valHsl = this.requireEl('val-hsl');
    this.valHsv = this.requireEl('val-hsv');
    this.btnSave = this.requireEl('btn-save') as HTMLButtonElement;
    this.offlineBadge = this.requireEl('offline-badge');
    this.offlineDot = this.requireEl('offline-dot');
    this.offlineText = this.requireEl('offline-text');
  }

  private requireEl(id: string): HTMLElement {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing required element #${id}`);
    return el;
  }

  private bindEvents(): void {
    this.btnModeCamera.addEventListener('click', () => this.switchMode('camera'));
    this.btnModePhoto.addEventListener('click', () => {
      this.switchMode('photo');
      if (!this.state.loadedImage) {
        this.fileInput.click();
      }
    });

    this.btnFlip.addEventListener('click', () => {
      void this.flipCamera();
    });

    this.btnEyeDropper.addEventListener('click', () => {
      void this.pickWithEyeDropper();
    });

    this.btnInstall.addEventListener('click', () => {
      void this.handleInstallClick();
    });

    this.btnHistory.addEventListener('click', () => this.openHistory());
    this.btnSave.addEventListener('click', () => {
      void this.saveCurrentColor();
    });

    this.requireEl('btn-open-guide').addEventListener('click', () => {
      this.state.onboardingPage = 0;
      this.state.onboardingOpen = true;
      this.camera.stop();
      this.state.cameraActive = false;
      this.renderOnboarding();
      this.onboardingEl.hidden = false;
    });

    this.requireEl('install-close').addEventListener('click', () => this.installDialog.close());
    this.installDialog.addEventListener('click', (event) => {
      if (event.target === this.installDialog) this.installDialog.close();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-copy-format]').forEach((btn) => {
      btn.addEventListener('click', () => this.handleCopyButton(btn));
    });

    // Click or drag across camera video / photo canvas to sample live pixels.
    this.viewportSurface.addEventListener('pointerdown', (event) => {
      if ((event.target as HTMLElement).closest('.viewport-fallback, .scene-meta')) return;
      if (!this.canSampleActiveView()) return;
      this.dragging = true;
      try {
        this.viewportSurface.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture may fail in synthetic events.
      }
      this.sampleAtClientPoint(event.clientX, event.clientY);
    });

    this.viewportSurface.addEventListener('pointermove', (event) => {
      if (!this.dragging) return;
      this.sampleAtClientPoint(event.clientX, event.clientY);
    });

    const endDrag = () => {
      this.dragging = false;
    };
    this.viewportSurface.addEventListener('pointerup', endDrag);
    this.viewportSurface.addEventListener('pointercancel', endDrag);

    // Drag and drop images anywhere over the viewport.
    this.stageWrap.addEventListener('dragover', (event) => {
      event.preventDefault();
      this.stageWrap.classList.add('is-dragover');
    });
    this.stageWrap.addEventListener('dragleave', (event) => {
      if (event.relatedTarget === null || !this.stageWrap.contains(event.relatedTarget as Node)) {
        this.stageWrap.classList.remove('is-dragover');
      }
    });
    this.stageWrap.addEventListener('drop', (event) => {
      event.preventDefault();
      this.stageWrap.classList.remove('is-dragover');
      const file = event.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) {
        void this.openImageFile(file);
      }
    });

    this.fileInput.addEventListener('change', () => {
      const file = this.fileInput.files?.[0];
      if (file) {
        void this.openImageFile(file);
      }
      this.fileInput.value = '';
    });

    // Global clipboard image paste support.
    window.addEventListener('paste', (event) => {
      if (this.state.historyOpen || this.state.onboardingOpen) return;
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            void this.openImageFile(file);
          }
          break;
        }
      }
    });

    window.addEventListener('online', () => {
      this.state.offline = false;
      this.syncOfflineUI();
    });
    window.addEventListener('offline', () => {
      this.state.offline = true;
      this.syncOfflineUI();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.camera.stop();
        this.state.cameraActive = false;
      } else if (this.state.mode === 'camera' && !this.state.historyOpen && !this.state.onboardingOpen) {
        void this.startCamera();
      }
    });

    this.resizeObserver = new ResizeObserver(() => {
      if (this.state.mode === 'photo' && this.state.loadedImage) {
        renderLoadedImage(this.photoCanvas, this.state.loadedImage);
      }
    });
    this.resizeObserver.observe(this.viewportSurface);
  }

  private async reloadData(): Promise<void> {
    try {
      const [history, palettes] = await Promise.all([
        this.store.listColors(),
        this.store.listPalettes()
      ]);
      this.state.history = history;
      this.state.palettes = palettes;
      const validIds = new Set(history.map((h) => h.id));
      this.state.selectedHistoryIds = this.state.selectedHistoryIds.filter((id) => validIds.has(id));
      this.histCountEl.textContent = String(history.length);
      if (this.state.historyOpen) {
        this.renderHistory();
      }
    } catch {
      this.showToast('Local storage is unavailable in this browser context.');
    }
  }

  private canSampleActiveView(): boolean {
    if (this.state.mode === 'camera') {
      return this.state.cameraActive && this.cameraVideo.videoWidth > 0;
    }
    return this.state.loadedImage !== null;
  }

  private sampleAtClientPoint(clientX: number, clientY: number): void {
    const rect = this.viewportSurface.getBoundingClientRect();
    const tapX = clientX - rect.left;
    const tapY = clientY - rect.top;
    if (rect.width <= 0 || rect.height <= 0) return;

    const sampled =
      this.state.mode === 'camera'
        ? this.camera.sampleAt(tapX, tapY, rect.width, rect.height)
        : this.state.loadedImage
          ? sampleLoadedImage(this.state.loadedImage, tapX, tapY, rect.width, rect.height)
          : null;

    if (!sampled) return;
    this.state.selectedColor = sampled;
    this.state.reticle = {
      x: Math.max(0, Math.min(1, tapX / rect.width)),
      y: Math.max(0, Math.min(1, tapY / rect.height))
    };
    this.syncInspector();
  }

  private switchMode(mode: CaptureMode): void {
    this.state.mode = mode;
    this.state.historyOpen = false;
    this.historyOverlay.hidden = true;
    this.state.imageError = null;

    if (mode === 'photo') {
      this.camera.stop();
      this.state.cameraActive = false;
      this.syncModeUI();
      if (this.state.loadedImage) {
        requestAnimationFrame(() => {
          if (this.state.loadedImage) renderLoadedImage(this.photoCanvas, this.state.loadedImage);
        });
      }
    } else {
      this.syncModeUI();
      void this.startCamera();
    }
  }

  private async startCamera(): Promise<void> {
    if (this.state.mode !== 'camera' || this.state.historyOpen || this.state.onboardingOpen) return;
    this.state.cameraError = null;
    this.state.cameraErrorKind = null;
    this.syncModeUI();

    const result = await this.camera.start(this.cameraVideo);
    if (this.state.mode !== 'camera' || this.state.historyOpen || this.state.onboardingOpen) {
      this.camera.stop();
      return;
    }

    if (result.ok) {
      this.state.cameraActive = true;
      this.state.hasMultipleCameras = Boolean(result.hasMultipleCameras);
      this.cameraVideo.classList.toggle('is-mirrored', this.camera.isMirrored);
    } else {
      this.state.cameraActive = false;
      this.state.cameraError = result.message ?? 'Camera unavailable.';
      this.state.cameraErrorKind = result.error ?? 'hardware-unavailable';
    }
    this.syncModeUI();
  }

  private async flipCamera(): Promise<void> {
    const result = await this.camera.flip(this.cameraVideo);
    if (result.ok) {
      this.state.cameraActive = true;
      this.cameraVideo.classList.toggle('is-mirrored', this.camera.isMirrored);
      this.syncModeUI();
      this.showToast(this.camera.currentFacing === 'user' ? 'Front camera' : 'Rear camera');
    } else if (result.message) {
      this.showToast(result.message);
    }
  }

  private async openImageFile(file: File | Blob): Promise<void> {
    try {
      const loaded = await loadImageFile(file);
      this.state.loadedImage = loaded;
      this.state.imageError = null;
      this.state.mode = 'photo';
      this.state.historyOpen = false;
      this.historyOverlay.hidden = true;
      this.camera.stop();
      this.state.cameraActive = false;
      this.syncModeUI();
      requestAnimationFrame(() => renderLoadedImage(this.photoCanvas, loaded));
    } catch (err) {
      this.state.mode = 'photo';
      this.state.imageError = err instanceof Error ? err.message : 'Could not open image.';
      this.camera.stop();
      this.state.cameraActive = false;
      this.syncModeUI();
    }
  }

  private async pickWithEyeDropper(): Promise<void> {
    const EyeDropperApi = (window as unknown as { EyeDropper?: EyeDropperConstructor }).EyeDropper;
    if (!EyeDropperApi) return;
    try {
      const result = await new EyeDropperApi().open();
      const rgb = parseHexColor(result.sRGBHex);
      if (!rgb) return;
      this.state.selectedColor = colorFromRgb(rgb.red, rgb.green, rgb.blue);
      this.syncInspector();
      this.showToast(`Picked ${this.state.selectedColor.hex}`);
    } catch {
      // User canceled EyeDropper.
    }
  }

  private handleCopyButton(button: HTMLButtonElement): void {
    const color = this.state.selectedColor;
    if (!color) return;
    const format = button.dataset.copyFormat;
    const text =
      format === 'hex'
        ? color.hex
        : format === 'rgb'
          ? color.rgbText
          : format === 'hsl'
            ? color.hslText
            : color.hsvText;

    void copyText(text).then(() => {
      const valueEl = button.querySelector<HTMLElement>('.code-value, .hex-readout');
      if (!valueEl) return;
      const previous = valueEl.textContent ?? text;
      valueEl.textContent = 'Copied';
      valueEl.classList.add('is-copied');
      window.setTimeout(() => {
        if (this.state.selectedColor) {
          this.syncInspector();
        } else {
          valueEl.textContent = previous;
        }
        valueEl.classList.remove('is-copied');
      }, 900);
    });
  }

  private async saveCurrentColor(): Promise<void> {
    const color = this.state.selectedColor;
    if (!color) return;
    try {
      await this.store.saveColor(color);
      await this.reloadData();
      this.btnSave.textContent = 'Saved';
      window.setTimeout(() => {
        this.btnSave.textContent = 'Save';
      }, 1050);
    } catch {
      this.showToast('Could not save color to local storage.');
    }
  }

  private syncInspector(): void {
    const color = this.state.selectedColor;
    const hasColor = color !== null;

    this.swatchHero.style.background = color ? color.hex : '#1D2026';
    this.swatchHero.setAttribute('aria-label', color ? `Selected color ${color.hex}` : 'No color selected');

    this.valHex.textContent = color ? color.hex : 'No color';
    this.valHex.classList.toggle('is-empty', !hasColor);
    this.valRgb.textContent = color ? color.rgbText : '--';
    this.valHsl.textContent = color ? color.hslText : '--';
    this.valHsv.textContent = color ? color.hsvText : '--';

    this.requireEl('inspector-sub').textContent = hasColor
      ? 'Sampled 8-bit sRGB — tap to copy'
      : 'Click or drag preview to sample';

    this.btnCopyHex.disabled = !hasColor;
    this.btnSave.disabled = !hasColor;
    this.root.querySelectorAll<HTMLButtonElement>('.code-row').forEach((row) => {
      row.disabled = !hasColor;
    });

    const showReticle = hasColor && this.canSampleActiveView();
    this.reticleEl.hidden = !showReticle;
    if (color && showReticle) {
      this.reticleEl.style.left = `${this.state.reticle.x * 100}%`;
      this.reticleEl.style.top = `${this.state.reticle.y * 100}%`;
      this.reticleFill.style.background = color.hex;
    }
  }

  private syncModeUI(): void {
    const isCamera = this.state.mode === 'camera';
    this.btnModeCamera.setAttribute('aria-pressed', String(isCamera));
    this.btnModePhoto.setAttribute('aria-pressed', String(!isCamera));
    this.btnFlip.hidden = !(isCamera && this.state.cameraActive && this.state.hasMultipleCameras);

    if (isCamera) {
      this.photoCanvas.hidden = true;
      this.cameraVideo.hidden = !this.state.cameraActive;
      if (this.state.cameraError) {
        this.renderCameraFallback();
        this.fallbackEl.hidden = false;
        this.sceneMetaEl.hidden = true;
      } else {
        this.fallbackEl.hidden = true;
        this.sceneMetaEl.hidden = !this.state.cameraActive;
        this.sceneMetaEl.innerHTML = `<span class="scene-meta-label">${this.camera.currentFacing === 'user' ? 'Front camera' : 'Rear camera'} — click or drag</span>`;
      }
    } else {
      this.cameraVideo.hidden = true;
      const hasImage = this.state.loadedImage !== null;
      this.photoCanvas.hidden = !hasImage;
      if (!hasImage) {
        this.renderPhotoFallback();
        this.fallbackEl.hidden = false;
        this.sceneMetaEl.hidden = true;
      } else {
        this.fallbackEl.hidden = true;
        this.sceneMetaEl.hidden = false;
        this.sceneMetaEl.innerHTML = `<span class="scene-meta-label">${escapeHtml(this.state.loadedImage!.name)}</span><button type="button" class="meta-btn" id="inline-change-photo">Change image</button>`;
        this.sceneMetaEl.querySelector('#inline-change-photo')?.addEventListener('click', (event) => {
          event.stopPropagation();
          this.fileInput.click();
        });
      }
    }

    this.syncInspector();
  }

  private renderCameraFallback(): void {
    const canRetry = this.state.cameraErrorKind === 'permission-denied';
    this.fallbackEl.innerHTML = `
      <div class="fallback-ring">${icons.camera(28)}</div>
      <h2 class="fallback-title">Camera unavailable</h2>
      <p class="fallback-body">${escapeHtml(this.state.cameraError ?? 'Allow camera access or open a photo to sample colors.')}</p>
      <div class="fallback-actions">
        ${canRetry ? '<button type="button" class="btn primary" id="fb-retry-cam">Retry camera</button>' : ''}
        <button type="button" class="btn ${canRetry ? '' : 'primary'}" id="fb-use-photo">${icons.photo(14)}<span>Use photo</span></button>
      </div>
    `;
    this.fallbackEl.querySelector('#fb-retry-cam')?.addEventListener('click', () => {
      void this.startCamera();
    });
    this.fallbackEl.querySelector('#fb-use-photo')?.addEventListener('click', () => {
      this.switchMode('photo');
      this.fileInput.click();
    });
  }

  private renderPhotoFallback(): void {
    const title = this.state.imageError ? 'Could not open image' : 'Open an image to sample';
    const body =
      this.state.imageError ??
      'Pick a local file, drag and drop an image here, or paste from your clipboard. Nothing leaves your device.';
    this.fallbackEl.innerHTML = `
      <div class="fallback-ring">${icons.photo(28)}</div>
      <h2 class="fallback-title">${escapeHtml(title)}</h2>
      <p class="fallback-body">${escapeHtml(body)}</p>
      <div class="fallback-actions">
        <button type="button" class="btn primary" id="fb-pick-photo">Pick image</button>
      </div>
    `;
    this.fallbackEl.querySelector('#fb-pick-photo')?.addEventListener('click', () => {
      this.fileInput.click();
    });
  }

  private openHistory(): void {
    this.state.historyOpen = true;
    this.camera.stop();
    this.state.cameraActive = false;
    this.renderHistory();
    this.historyOverlay.hidden = false;
  }

  private closeHistory(): void {
    this.state.historyOpen = false;
    this.state.selectingForPalette = false;
    this.state.selectedHistoryIds = [];
    this.state.exportOpenFor = null;
    this.historyOverlay.hidden = true;
    this.syncModeUI();
    if (this.state.mode === 'camera') {
      void this.startCamera();
    }
  }

  private renderHistory(): void {
    this.histCountEl.textContent = String(this.state.history.length);
    const s = this.state;

    let body = '';
    if (s.historyTab === 'colors') {
      if (s.history.length === 0) {
        body = '<div class="empty-state">No saved colors yet. Sample a color and tap Save to keep it here.</div>';
      } else {
        body = s.history
          .map((entry) => {
            const idx = s.selectedHistoryIds.indexOf(entry.id);
            const selected = idx >= 0;
            const lum = 0.299 * entry.red + 0.587 * entry.green + 0.114 * entry.blue;
            const badgeFg = lum > 140 ? '#0B0C0E' : '#F4F5F7';
            return `
              <div class="color-row${selected ? ' is-selected' : ''}">
                <button type="button" class="color-row-main" data-pick-entry="${entry.id}">
                  <span class="row-swatch" style="background:${entry.hex};color:${badgeFg};">${selected ? idx + 1 : ''}</span>
                  <span class="row-meta">
                    <span class="row-hex">${entry.hex}</span>
                    <span class="row-rgb">rgb(${entry.red}, ${entry.green}, ${entry.blue})</span>
                  </span>
                </button>
                ${
                  s.selectingForPalette
                    ? ''
                    : `<button type="button" class="icon-del" data-del-entry="${entry.id}" title="Delete ${entry.hex}" aria-label="Delete ${entry.hex}">${icons.trash(15)}</button>`
                }
              </div>
            `;
          })
          .join('');
      }
    } else if (s.palettes.length === 0) {
      body = '<div class="empty-state">No palettes yet. Switch to Colors and choose New palette to group saved swatches.</div>';
    } else {
      body = s.palettes
        .map((palette) => {
          const strips = palette.colors
            .map((c) => `<span style="background:${c.hex}" title="${c.hex}"></span>`)
            .join('');
          const exportButtons =
            s.exportOpenFor === palette.id
              ? `<div class="export-row">
                  ${PALETTE_EXPORT_FORMATS.map(
                    (fmt) =>
                      `<button type="button" class="btn-sm" data-export-pid="${palette.id}" data-export-fmt="${fmt.format}" title="${escapeHtml(fmt.compatibleApps)}">${escapeHtml(fmt.label)}</button>`
                  ).join('')}
                </div>`
              : '';
          return `
            <div class="palette-card">
              <div class="palette-card-top">
                <div>
                  <div class="palette-name">${escapeHtml(palette.name)}</div>
                  <div class="palette-count">${palette.colors.length} ${palette.colors.length === 1 ? 'swatch' : 'swatches'}</div>
                </div>
                <button type="button" class="icon-del" data-del-palette="${palette.id}" title="Delete ${escapeHtml(palette.name)}" aria-label="Delete ${escapeHtml(palette.name)}">${icons.trash(15)}</button>
              </div>
              <div class="palette-strip">${strips}</div>
              <div class="palette-card-actions">
                <button type="button" class="btn-sm" data-toggle-export="${palette.id}">${icons.export(13)}<span>Export</span></button>
              </div>
              ${exportButtons}
            </div>
          `;
        })
        .join('');
    }

    const canStartPalette = s.historyTab === 'colors' && s.history.length > 0 && !s.selectingForPalette;
    const builderHtml =
      s.selectingForPalette && s.historyTab === 'colors'
        ? `
          <div class="palette-builder">
            <div class="palette-builder-note">Tap colors below in order (${s.selectedHistoryIds.length} selected).</div>
            <div class="palette-builder-row">
              <input type="text" class="palette-input" id="palette-name-input" placeholder="Palette name" maxlength="40" aria-label="Palette name">
              <button type="button" class="btn-sm primary" id="create-palette-btn"${s.selectedHistoryIds.length === 0 ? ' disabled' : ''}>Create</button>
              <button type="button" class="btn-sm" id="cancel-palette-btn">Cancel</button>
            </div>
          </div>
        `
        : '';

    const feedbackHtml = s.exportFeedback
      ? `
        <div class="hist-feedback${s.exportFeedback.isError ? ' is-error' : ''}">
          <span>${escapeHtml(s.exportFeedback.message)}</span>
          <button type="button" id="dismiss-feedback" aria-label="Dismiss">&times;</button>
        </div>
      `
      : '';

    this.historyOverlay.innerHTML = `
      <div class="hist-header">
        <div class="hist-header-left">
          <button type="button" class="btn-sm" id="hist-back">${icons.back(14)}<span>Back</span></button>
          <h2 class="hist-title">History &amp; palettes</h2>
        </div>
        ${canStartPalette ? '<button type="button" class="btn-sm primary" id="start-palette">New palette</button>' : ''}
      </div>
      <div class="hist-inner">
        <div class="hist-tabs" role="tablist">
          <button type="button" class="hist-tab" data-htab="colors" aria-selected="${s.historyTab === 'colors'}">Colors (${s.history.length})</button>
          <button type="button" class="hist-tab" data-htab="palettes" aria-selected="${s.historyTab === 'palettes'}">Palettes (${s.palettes.length})</button>
        </div>
        ${feedbackHtml}
        ${builderHtml}
        <div class="hist-scroll">${body}</div>
      </div>
    `;

    this.historyOverlay.querySelector('#hist-back')?.addEventListener('click', () => this.closeHistory());
    this.historyOverlay.querySelector('#start-palette')?.addEventListener('click', () => {
      s.selectingForPalette = true;
      s.selectedHistoryIds = [];
      this.renderHistory();
    });
    this.historyOverlay.querySelector('#cancel-palette-btn')?.addEventListener('click', () => {
      s.selectingForPalette = false;
      s.selectedHistoryIds = [];
      this.renderHistory();
    });
    this.historyOverlay.querySelector('#dismiss-feedback')?.addEventListener('click', () => {
      s.exportFeedback = null;
      this.renderHistory();
    });
    this.historyOverlay.querySelector('#create-palette-btn')?.addEventListener('click', () => {
      void this.createPaletteFromSelection();
    });

    this.historyOverlay.querySelectorAll<HTMLButtonElement>('[data-htab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        s.historyTab = btn.dataset.htab === 'palettes' ? 'palettes' : 'colors';
        if (s.historyTab === 'palettes') {
          s.selectingForPalette = false;
          s.selectedHistoryIds = [];
        }
        this.renderHistory();
      });
    });

    this.historyOverlay.querySelectorAll<HTMLButtonElement>('[data-pick-entry]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.pickEntry);
        if (s.selectingForPalette) {
          const idx = s.selectedHistoryIds.indexOf(id);
          if (idx >= 0) s.selectedHistoryIds.splice(idx, 1);
          else s.selectedHistoryIds.push(id);
          this.renderHistory();
          return;
        }
        const entry = s.history.find((item) => item.id === id);
        if (!entry) return;
        s.selectedColor = colorFromRgb(entry.red, entry.green, entry.blue);
        this.closeHistory();
      });
    });

    this.historyOverlay.querySelectorAll<HTMLButtonElement>('[data-del-entry]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.delEntry);
        void this.store.deleteColor(id).then(() => this.reloadData());
      });
    });

    this.historyOverlay.querySelectorAll<HTMLButtonElement>('[data-del-palette]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.delPalette);
        void this.store.deletePalette(id).then(() => this.reloadData());
      });
    });

    this.historyOverlay.querySelectorAll<HTMLButtonElement>('[data-toggle-export]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.toggleExport);
        s.exportOpenFor = s.exportOpenFor === id ? null : id;
        this.renderHistory();
      });
    });

    this.historyOverlay.querySelectorAll<HTMLButtonElement>('[data-export-pid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.exportPid);
        const fmt = btn.dataset.exportFmt as PaletteExportFormat;
        const palette = s.palettes.find((item) => item.id === id);
        if (palette) this.downloadPalette(palette, fmt);
      });
    });
  }

  private async createPaletteFromSelection(): Promise<void> {
    const input = this.historyOverlay.querySelector<HTMLInputElement>('#palette-name-input');
    const byId = new Map(this.state.history.map((item) => [item.id, item]));
    const colors = this.state.selectedHistoryIds
      .map((id) => byId.get(id))
      .filter((entry): entry is SavedColorEntry => entry !== undefined)
      .map((entry) => ({ hex: entry.hex, red: entry.red, green: entry.green, blue: entry.blue }));

    if (colors.length === 0) return;

    const rawName = (input?.value ?? '').trim();
    const name = rawName || `Palette ${this.state.palettes.length + 1}`;
    try {
      await this.store.createPalette(name, colors);
      this.state.selectingForPalette = false;
      this.state.selectedHistoryIds = [];
      this.state.historyTab = 'palettes';
      this.state.exportFeedback = { message: `Created ${name}`, isError: false };
      await this.reloadData();
    } catch {
      this.state.exportFeedback = { message: 'Could not save palette.', isError: true };
      this.renderHistory();
    }
  }

  private downloadPalette(palette: ColorPalette, format: PaletteExportFormat): void {
    try {
      const bytes = encodePalette(palette.name, palette.colors, format);
      const fileName = suggestedFileName(palette.name, format);
      const meta = formatMeta(format);
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: meta.mimeType });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      this.state.exportOpenFor = null;
      this.state.exportFeedback = {
        message: `Saved ${fileName} (${format.toUpperCase()})`,
        isError: false
      };
      this.renderHistory();
    } catch {
      this.state.exportFeedback = { message: 'Could not export palette.', isError: true };
      this.renderHistory();
    }
  }

  private renderOnboarding(): void {
    const page = ONBOARDING_PAGES[this.state.onboardingPage];
    const isLast = this.state.onboardingPage === ONBOARDING_PAGES.length - 1;
    const dots = ONBOARDING_PAGES.map(
      (_, i) => `<span class="ob-dot${i === this.state.onboardingPage ? ' active' : ''}"></span>`
    ).join('');

    this.onboardingEl.innerHTML = `
      <div class="ob-top">
        <div class="ob-brand">${icons.reticleMark(24)}<span>ColorScan</span></div>
        ${isLast ? '<span></span>' : '<button type="button" class="btn-sm" id="ob-skip" style="background:transparent;border-color:transparent;color:var(--ink-muted);">Skip</button>'}
      </div>
      <div class="ob-center">
        <div class="ob-icon-ring">${page.icon()}</div>
        <h1 class="ob-title">${escapeHtml(page.title)}</h1>
        <p class="ob-body">${escapeHtml(page.body)}</p>
      </div>
      <div class="ob-bottom">
        <div class="ob-dots">${dots}</div>
        <button type="button" class="ob-next" id="ob-next">${isLast ? 'Start scanning' : 'Next'}</button>
      </div>
    `;

    this.onboardingEl.querySelector('#ob-skip')?.addEventListener('click', () => this.finishOnboarding());
    this.onboardingEl.querySelector('#ob-next')?.addEventListener('click', () => {
      if (isLast) {
        this.finishOnboarding();
      } else {
        this.state.onboardingPage += 1;
        this.renderOnboarding();
      }
    });
  }

  private finishOnboarding(): void {
    markOnboardingCompleted();
    this.state.onboardingOpen = false;
    this.onboardingEl.hidden = true;
    if (this.state.mode === 'camera') {
      void this.startCamera();
    }
  }

  private async handleInstallClick(): Promise<void> {
    if (this.installManager.canPromptNative) {
      await this.installManager.promptNative();
      return;
    }
    this.renderInstallDialog();
    this.installDialog.showModal();
  }

  private renderInstallDialog(): void {
    const body = this.requireEl('install-dialog-body');
    const iosFirst = isIosSafari();
    const nativeCard = `
      <div class="dlg-card">
        <div class="dlg-card-title">Android Chrome &amp; Desktop Chrome / Edge</div>
        <p>Use your browser's install option (address bar icon or menu &rarr; Install app) to add ColorScan for offline use.</p>
      </div>
    `;
    const iosCard = `
      <div class="dlg-card">
        <div class="dlg-card-title">iPhone &amp; iPad Safari</div>
        <p>Tap Share in Safari, then choose Add to Home Screen. ColorScan runs offline right from your home screen.</p>
      </div>
    `;
    body.innerHTML = iosFirst ? iosCard + nativeCard : nativeCard + iosCard;
  }

  private syncInstallUI(): void {
    this.btnInstall.hidden = this.installManager.isInstalled;
  }

  private syncOfflineUI(): void {
    this.offlineBadge.classList.toggle('is-offline', this.state.offline);
    this.offlineDot.classList.toggle('is-offline', this.state.offline);
    if (this.state.offline) {
      this.offlineText.textContent = 'Offline';
    } else if (this.state.offlineReady) {
      this.offlineText.textContent = 'Offline ready';
    } else {
      this.offlineText.textContent = 'Local only';
    }
  }

  private showToast(message: string): void {
    this.toastEl.innerHTML = `<span>${escapeHtml(message)}</span>`;
    this.toastEl.hidden = false;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.hidden = true;
    }, 2200);
  }

  private showUpdateToast(): void {
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastEl.innerHTML = `
      <span>Update ready</span>
      <button type="button" class="toast-action" id="toast-refresh">Refresh</button>
    `;
    this.toastEl.hidden = false;
    this.toastEl.querySelector('#toast-refresh')?.addEventListener('click', () => {
      if (this.updateSwFn) {
        void this.updateSwFn(true);
      } else {
        window.location.reload();
      }
    });
  }
}
