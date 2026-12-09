import { get } from 'svelte/store';
import { toastStore } from '@skeletonlabs/skeleton';
import { ImageMedia } from '../lib/layeredCanvas/dataModels/media.js';
import { Film } from '../lib/layeredCanvas/dataModels/film.js';
import { layerize, pollMediaStatus } from "../supabase.js";
import { analyticsEvent } from "./analyticsEvent.js";
import { saveRequest } from '../filemanager/warehouse.js';
import { mainBookFileSystem } from '../filemanager/fileManagerStore.js';
import { waitDialog } from './waitDialog.js';
import { requireSignIn } from './signInPrompt';
import { loading } from './loadingStore.js';
import type { LayerInfo, LayerizeModel } from './edgeFunctions/types/imagingTypes.d';

type LayerizeDialogResult = {
  image: HTMLCanvasElement;
  numLayers: number;
  model: LayerizeModel;
}

// seedream layerize の入力制約: 総画素数 512x512 〜 6000x6000
const SEEDREAM_MIN_PIXELS = 512 * 512;
const SEEDREAM_MAX_PIXELS = 6000 * 6000;

function fitPixelCount(image: HTMLCanvasElement, minPixels: number, maxPixels: number): HTMLCanvasElement {
  const px = image.width * image.height;
  if (minPixels <= px && px <= maxPixels) return image;
  const scale = Math.sqrt((px < minPixels ? minPixels : maxPixels) / px);
  // 丸めで範囲外にならないよう、拡大は切り上げ・縮小は切り捨て
  const round = px < minPixels ? Math.ceil : Math.floor;
  const canvas = document.createElement('canvas');
  canvas.width = round(image.width * scale);
  canvas.height = round(image.height * scale);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// seedream: 要素ごとに切り抜かれたレイヤーを、ベース画像と同じサイズの全面キャンバスに bbox の位置で配置し直す
function placeLayers(resources: HTMLCanvasElement[], layers: LayerInfo[]): HTMLCanvasElement[] {
  const baseIndex = layers.findIndex(l => l.bbox === null);
  if (baseIndex < 0) return resources;
  const base = resources[baseIndex];
  return resources.map((resource, i) => {
    const bbox = layers[i].bbox;
    if (!bbox) return resource;
    const [left, top, right, bottom] = bbox;
    const canvas = document.createElement('canvas');
    canvas.width = base.width;
    canvas.height = base.height;
    canvas.getContext('2d')!.drawImage(resource, left, top, right - left, bottom - top);
    return canvas;
  });
}

// 透過ピクセルを含まない(=背景)かどうか。格子状にサンプリングして判定
function isOpaque(canvas: HTMLCanvasElement): boolean {
  const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
  const stepX = Math.max(1, Math.floor(canvas.width / 100));
  const stepY = Math.max(1, Math.floor(canvas.height / 100));
  for (let y = 0; y < canvas.height; y += stepY) {
    for (let x = 0; x < canvas.width; x += stepX) {
      if (data[(y * canvas.width + x) * 4 + 3] < 255) return false;
    }
  }
  return true;
}

// nano-banana-3 layer-decomposition は仕様上 index 0 が背景だが、実際には背景が末尾に来ることがある
// （fal も「合成前に順序を確認せよ」と注記）。不透明な背景を最下層に移し、前景の順序はそのまま保つ
function moveBackgroundToBottom(resources: HTMLCanvasElement[]): HTMLCanvasElement[] {
  const opaque = resources.map(isOpaque);
  return [...resources.filter((_, i) => opaque[i]), ...resources.filter((_, i) => !opaque[i])];
}

export async function layerizeFilm(film: Film): Promise<Film[]> {
  if (!await requireSignIn('レイヤー化はサインインしてないと使えません')) {
    return [];
  }

  if (film.content.kind !== 'media' || !(film.content.media instanceof ImageMedia)) {
    toastStore.trigger({ message: `レイヤー化は画像のみ使えます`, timeout: 3000});
    return [];
  }
  const imageMedia = film.content.media as ImageMedia;

  const request = await waitDialog<LayerizeDialogResult>('layerize', {
    title: "レイヤー化",
    imageSource: imageMedia.drawSource
  });
  console.log(request);
  if (!request) {
    return [];
  }

  loading.set(true);

  const inputImage = request.model === 'seedream/v5.5'
    ? fitPixelCount(request.image, SEEDREAM_MIN_PIXELS, SEEDREAM_MAX_PIXELS)
    : request.image;
  const dataUrl = inputImage.toDataURL("image/png");
  const { requestId, model } = await layerize({ dataUrl, numLayers: request.numLayers, model: request.model });
  await saveRequest(get(mainBookFileSystem)!, "image", "layerize", requestId, model);

  const { mediaResources, layers } = await pollMediaStatus({ mediaType: "image", action: "layerize", requestId, model });

  let resources = mediaResources as HTMLCanvasElement[];
  if (layers) {
    resources = placeLayers(resources, layers);
  } else if (request.model === 'nano-banana-3') {
    resources = moveBackgroundToBottom(resources);
  }

  loading.set(false);

  const newFilms: Film[] = [];
  for (const resource of resources) {
    const newFilm = Film.fromMedia(new ImageMedia(resource));
    newFilm.n_scale = film.n_scale;
    newFilm.n_translation = [...film.n_translation];
    newFilms.push(newFilm);
  }

  analyticsEvent('layerize');
  return newFilms;
}
