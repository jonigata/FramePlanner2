<script lang="ts">
  import { modalStore } from '@skeletonlabs/skeleton';
  import { onMount } from 'svelte';
  import AutoSizeTextarea from '../notebook/AutoSizeTextarea.svelte';
  import ImagingModes from '../generator/ImagingModes.svelte';
  import type { ImagingModel } from '$protocolTypes/imagingTypes';
  import type { Media } from '../lib/layeredCanvas/dataModels/media';
  import type { GalleryItem } from '../gallery/gallery';
  import { _ } from 'svelte-i18n';
  import ReferenceImageDropzone from './ReferenceImageDropzone.svelte';
  import RosterPortraitPicker from './RosterPortraitPicker.svelte';
  import { modeOptions } from '../utils/feathralImaging';
  import undoIcon from '../assets/undo.webp';
  import redoIcon from '../assets/redo.webp';
  import eraserIcon from '../assets/filmlist/eraser.webp';

  let title: string;
  let imageSource: HTMLCanvasElement;
  let imageSize: { width: number; height: number } = { width: 0, height: 0 };

  const minHeight = 100;
  const CANVAS_WIDTH = 800;
  const CANVAS_HEIGHT = 600;

  let canvasElement: HTMLCanvasElement;

  // 指示用落書き（APIへの入力画像にのみ合成し、ソースレイヤーには反映しない）
  type ScribbleTool = 'red' | 'green' | 'blue' | 'eraser';
  type Stroke = { tool: ScribbleTool; points: { x: number; y: number }[] };
  const SCRIBBLE_COLORS: { tool: ScribbleTool; color: string }[] = [
    { tool: 'red', color: '#ff0000' },
    { tool: 'green', color: '#00ff00' },
    { tool: 'blue', color: '#0000ff' },
  ];
  let scribbleTool: ScribbleTool = 'red';
  let strokes: Stroke[] = [];
  let redoStack: Stroke[] = [];
  let currentStroke: Stroke | null = null;
  let scribbleCanvas: HTMLCanvasElement | null = null;
  let drawRect = { x: 0, y: 0, width: 0, height: 0 };
  let prompt = '';
  let placeholder = $_('dialogs.textEdit.placeholder');
  let submitTrigger = 0;

  let selectedModel: ImagingModel = 'kontext/inscene';
  
  // 参考画像用のデータ
  let referenceImages: GalleryItem[] = [];
  let referenceMedias: Media[] = [];
  
  $: refMax = modeOptions.find(o => o.value === selectedModel)?.refRange?.max ?? 0;
  // 参考画像が使用可能なモデルかチェック
  $: referenceImagesSupported = refMax > 0;
  
  // モデルが変更されて参考画像が使用できない場合はリセット
  $: if (!referenceImagesSupported && (referenceImages.length > 0 || referenceMedias.length > 0)) {
    referenceImages = [];
    referenceMedias = [];
  }

  function onRosterPick(e: CustomEvent<Media>) {
    const media = e.detail;
    const loader = async (): Promise<Media[]> => {
      referenceMedias = [...referenceMedias, media];
      return [media];
    };
    referenceImages = [...referenceImages, loader];
  }

  onMount(async () => {
    const args = $modalStore[0]?.meta;
    console.log('TextEdit Dialog mounted, modal store:', args);

    if (args) {
      title = args.title;
      if (args.imageSource) {
        imageSource = args.imageSource;
        imageSize = { width: imageSource.width, height: imageSource.height };
        console.log('Image source:', imageSource, 'size:', imageSize);
        drawImageOnCanvas();
      } else {
        console.error('No image source in modal meta');
      }
    }
  });

  function computeDrawRect() {
    const imageAspect = imageSource.width / imageSource.height;
    const canvasAspect = CANVAS_WIDTH / CANVAS_HEIGHT;
    if (imageAspect > canvasAspect) {
      const height = CANVAS_WIDTH / imageAspect;
      drawRect = { x: 0, y: (CANVAS_HEIGHT - height) / 2, width: CANVAS_WIDTH, height };
    } else {
      const width = CANVAS_HEIGHT * imageAspect;
      drawRect = { x: (CANVAS_WIDTH - width) / 2, y: 0, width, height: CANVAS_HEIGHT };
    }
  }

  function drawImageOnCanvas() {
    if (!imageSource || !canvasElement) return;

    const ctx = canvasElement.getContext('2d');
    if (!ctx) return;

    computeDrawRect();
    ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    ctx.drawImage(imageSource, drawRect.x, drawRect.y, drawRect.width, drawRect.height);
    if (scribbleCanvas && (strokes.length > 0 || currentStroke)) {
      ctx.drawImage(scribbleCanvas, drawRect.x, drawRect.y, drawRect.width, drawRect.height);
    }
  }

  function getPenWidth(tool: ScribbleTool): number {
    const base = Math.max(4, Math.max(imageSource.width, imageSource.height) / 120);
    return tool === 'eraser' ? base * 3 : base;
  }

  function strokeOnContext(ctx: CanvasRenderingContext2D, stroke: Stroke) {
    const points = stroke.points;
    if (points.length === 0) return;
    ctx.save();
    if (stroke.tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = '#000';
      ctx.fillStyle = '#000';
    } else {
      const color = SCRIBBLE_COLORS.find(c => c.tool === stroke.tool)!.color;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
    }
    const width = getPenWidth(stroke.tool);
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (points.length === 1) {
      ctx.beginPath();
      ctx.arc(points[0].x, points[0].y, width / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function renderScribble() {
    if (!imageSource) return;
    if (!scribbleCanvas) {
      scribbleCanvas = document.createElement('canvas');
      scribbleCanvas.width = imageSource.width;
      scribbleCanvas.height = imageSource.height;
    }
    const ctx = scribbleCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, scribbleCanvas.width, scribbleCanvas.height);
    for (const stroke of strokes) {
      strokeOnContext(ctx, stroke);
    }
    if (currentStroke) {
      strokeOnContext(ctx, currentStroke);
    }
    drawImageOnCanvas();
  }

  function toImagePoint(e: PointerEvent): { x: number; y: number } {
    const rect = canvasElement.getBoundingClientRect();
    const cx = (e.clientX - rect.left) * CANVAS_WIDTH / rect.width;
    const cy = (e.clientY - rect.top) * CANVAS_HEIGHT / rect.height;
    return {
      x: (cx - drawRect.x) * imageSource.width / drawRect.width,
      y: (cy - drawRect.y) * imageSource.height / drawRect.height,
    };
  }

  function onPointerDown(e: PointerEvent) {
    if (!imageSource || e.button !== 0) return;
    canvasElement.setPointerCapture(e.pointerId);
    currentStroke = { tool: scribbleTool, points: [toImagePoint(e)] };
    renderScribble();
  }

  function onPointerMove(e: PointerEvent) {
    if (!currentStroke) return;
    currentStroke.points.push(toImagePoint(e));
    renderScribble();
  }

  function onPointerUp(e: PointerEvent) {
    if (!currentStroke) return;
    if (canvasElement.hasPointerCapture(e.pointerId)) {
      canvasElement.releasePointerCapture(e.pointerId);
    }
    strokes = [...strokes, currentStroke];
    redoStack = [];
    currentStroke = null;
    renderScribble();
  }

  function undoScribble() {
    if (strokes.length === 0) return;
    redoStack = [...redoStack, strokes[strokes.length - 1]];
    strokes = strokes.slice(0, -1);
    renderScribble();
  }

  function redoScribble() {
    if (redoStack.length === 0) return;
    strokes = [...strokes, redoStack[redoStack.length - 1]];
    redoStack = redoStack.slice(0, -1);
    renderScribble();
  }

  function buildSubmitImage(): HTMLCanvasElement {
    if (strokes.length === 0 || !scribbleCanvas) return imageSource;
    const composed = document.createElement('canvas');
    composed.width = imageSource.width;
    composed.height = imageSource.height;
    const ctx = composed.getContext('2d')!;
    ctx.drawImage(imageSource, 0, 0);
    ctx.drawImage(scribbleCanvas, 0, 0);
    return composed;
  }

  function onCancel() {
    modalStore.close();
  }
  
  // 参照画像のドロップゾーンはコンポーネントに委譲

  function onSubmit() {
    if (!imageSource || !prompt.trim()) return;

    submitTrigger++;

    $modalStore[0].response?.({
      image: buildSubmitImage(),
      prompt: prompt,
      model: selectedModel,
      referenceImages: referenceMedias,
    });

    modalStore.close();
  }
</script>

<div class="card p-4 shadow-xl">
  <header class="card-header">
    <h2>{title}</h2>
  </header>
  <section class="p-4">
    <div class="main-content-container">
      <div class="left-pane">
        <div class="scribble-toolbar">
          <span class="scribble-label">{$_('dialogs.textEdit.scribble')}</span>
          {#each SCRIBBLE_COLORS as c}
            <button
              class="color-swatch"
              class:selected={scribbleTool === c.tool}
              style="background-color: {c.color};"
              title={$_(`dialogs.textEdit.scribbleColor.${c.tool}`)}
              on:click={() => scribbleTool = c.tool}
            />
          {/each}
          <button
            class="tool-button"
            class:selected={scribbleTool === 'eraser'}
            title={$_('dialogs.textEdit.scribbleEraser')}
            on:click={() => scribbleTool = 'eraser'}
          >
            <img src={eraserIcon} alt="eraser" />
          </button>
          <div class="toolbar-separator" />
          <button class="tool-button" title="Undo" on:click={undoScribble} disabled={strokes.length === 0}>
            <img src={undoIcon} alt="undo" />
          </button>
          <button class="tool-button" title="Redo" on:click={redoScribble} disabled={redoStack.length === 0}>
            <img src={redoIcon} alt="redo" />
          </button>
        </div>
        <div class="canvas-container">
          <canvas
            bind:this={canvasElement}
            width={CANVAS_WIDTH}
            height={CANVAS_HEIGHT}
            class="border border-surface-300 rounded scribble-canvas"
            on:pointerdown={onPointerDown}
            on:pointermove={onPointerMove}
            on:pointerup={onPointerUp}
            on:pointercancel={onPointerUp}
          />
        </div>
      </div>
      <div class="right-pane">
        <div class="right-pane-content">
          <div class="setting-section">
            <h3>{$_('dialogs.textEdit.model')}</h3>
            <ImagingModes bind:model={selectedModel} {imageSize} group="textedit" />
          </div>
          
          {#if referenceImagesSupported}
            <div class="setting-section">
              <h3>
                {$_('dialogs.textEdit.referenceImages')}
                <span class="ref-counter">({referenceMedias.length} / {refMax})</span>
              </h3>
              <ReferenceImageDropzone
                bind:referenceImages
                bind:referenceMedias
                maxHeight={300}
                showDeleteButton={false}
                itemDeletable={true}
              />
            </div>
            <div class="setting-section">
              <RosterPortraitPicker on:pick={onRosterPick} />
            </div>
          {/if}
        </div>
      </div>
    </div>
  </section>
  <footer class="card-footer">
    <div class="footer-content">
      <div class="history-hint">{$_('dialogs.textEdit.historyHint')}</div>
      <div class="flex gap-2 items-end">
        <AutoSizeTextarea
          minHeight={minHeight}
          bind:value={prompt}
          placeholder={placeholder}
          historyStoreKey="textEditPromptHistory"
          {submitTrigger}
        />
        <div class="flex gap-2">
          <button class="btn variant-ghost-surface" on:click={onCancel}>{$_('dialogs.cancel')}</button>
          <button class="btn variant-filled-primary" on:click={onSubmit} disabled={!prompt.trim()}>{$_('dialogs.execute')}</button>
        </div>
      </div>
    </div>
  </footer>
</div>

<style>
  h2 {
    font-family: '源暎エムゴ';
    font-size: 24px;
    margin-top: 16px;
  }
  
  .main-content-container {
    display: flex;
    gap: 16px;
    height: 600px;
  }
  
  .left-pane {
    flex: 2;
    display: flex;
    flex-direction: column;
  }
  
  .right-pane {
    flex: 1;
    min-width: 0;
    border-left: 1px solid rgb(var(--color-surface-300));
    padding-left: 16px;
    overflow-y: auto;
    max-height: 600px;
  }
  
  .right-pane-content {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  
  .setting-section {
    margin-bottom: 24px;
  }
  
  .right-pane h3 {
    font-family: '源暎エムゴ';
    font-size: 18px;
    margin: 0 0 8px 0;
    color: rgb(var(--color-primary-500));
  }
  
  /* 参照画像ドロップゾーンのスタイルはコンポーネント側に移譲 */
  
  .canvas-container {
    display: flex;
    justify-content: center;
    align-items: center;
    flex: 1;
  }
  
  canvas {
    max-width: 100%;
    max-height: 100%;
  }

  .scribble-canvas {
    cursor: crosshair;
    touch-action: none;
  }

  .scribble-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }

  .scribble-label {
    font-family: '源暎エムゴ';
    font-size: 14px;
    color: rgb(var(--color-primary-500));
    margin-right: 4px;
  }

  .color-swatch {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    border: 2px solid rgb(var(--color-surface-300));
  }

  .color-swatch.selected {
    outline: 3px solid rgb(var(--color-primary-500));
    outline-offset: 2px;
  }

  .tool-button {
    width: 32px;
    height: 32px;
    padding: 4px;
    border-radius: 6px;
    border: 1px solid transparent;
  }

  .tool-button img {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .tool-button.selected {
    border-color: rgb(var(--color-primary-500));
    background-color: rgb(var(--color-primary-100));
  }

  .tool-button:disabled {
    opacity: 0.3;
  }

  .toolbar-separator {
    width: 1px;
    height: 24px;
    background-color: rgb(var(--color-surface-300));
    margin: 0 4px;
  }
  
  .footer-content {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;
  }
  
  .history-hint {
    font-size: 12px;
    color: rgb(var(--color-surface-500));
    padding-left: 4px;
  }
  .ref-counter {
    font-size: 12px;
    margin-left: 8px;
    color: rgb(var(--color-surface-600));
    font-family: '源暎アンチック';
  }

</style>
