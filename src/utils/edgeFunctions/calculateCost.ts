// このモジュールはFramePlanner側で定義してコピーしているので、
// FramePlannerSupabaseで変更してはだめ

import type { ImagingModel, ImageToVideoModel, ImageToVideoResolution, ImageToVideoRequest, Padding, TextToImageRequest, LayerizeModel } from "$protocolTypes/imagingTypes.d"; // @deno-ts

/**
 * 画像サイズからメガピクセル単位でのコストを計算する
 * @param size 画像サイズ
 * @param costPerMegapixel メガピクセルあたりのコスト
 * @returns 計算されたコスト
 */
function calculateCostFromMegapixels(size: { width: number; height: number }, costPerMegapixel: number): number {
    const pixels = size.width * size.height;
    return Math.ceil(pixels / (1024 * 1024) * costPerMegapixel);
}

export type NanoBananaResolution = "0.5K" | "1K" | "2K" | "4K";

export function getResolutionFromSize(size: { width: number; height: number }): NanoBananaResolution {
    const mp = (size.width * size.height) / (1024 * 1024);
    if (mp < 0.5) return "0.5K";
    if (mp < 2) return "1K";
    if (mp < 8) return "2K";
    return "4K";
}

// FLUX 3 は解像度段階で1枚固定価格。出力面積から段階を選ぶ（4kは遅く高価なので使わない）
export type Flux3Resolution = "768sq" | "1k" | "2k";
const FLUX3_TIERS: { maxPixels: number, resolution: Flux3Resolution, value: number }[] = [
    { maxPixels: 0.8 * 1024 * 1024, resolution: "768sq", value: 6 },   // $0.041
    { maxPixels: 2 * 1024 * 1024, resolution: "1k", value: 7 },        // $0.048
    { maxPixels: Infinity, resolution: "2k", value: 15 },              // $0.10
];

export function getFlux3Resolution(size: { width: number; height: number }): Flux3Resolution {
    const px = size.width * size.height;
    return (FLUX3_TIERS.find(t => px <= t.maxPixels) ?? FLUX3_TIERS[FLUX3_TIERS.length - 1]).resolution;
}

type CostSpec = { kind: 'fixed', value: number } | { kind: 'perMP', value: number } | { kind: 'perMP/IO', input: number, output: number } | { kind: 'perResolution', tiers: Record<NanoBananaResolution, number> } | { kind: 'perSizeTier', tiers: { maxPixels: number, value: number }[], perInput?: number };

// モード単位で単一仕様に一般化（ref画像数には非依存）
const COST_SPEC: Record<ImagingModel, CostSpec> = {
    // FLUX 系（面積比例）
    "schnell": { kind: 'perMP', value: 1 },
    "pro": { kind: 'perMP', value: 8 },
    "chibi": { kind: 'perMP', value: 7 },
    "comibg": { kind: 'perMP', value: 7 },
    "manga": { kind: 'perMP', value: 7 },
    // OpenAI 系（面積比例）
    "gpt-image-1/low": { kind: 'perMP', value: 2 },
    "gpt-image-1/medium": { kind: 'perMP', value: 7 },
    "gpt-image-1/high": { kind: 'perMP', value: 30 },
    "gpt-image-1.5/low": { kind: 'perMP', value: 2 },
    "gpt-image-1.5/medium": { kind: 'perMP', value: 5 },
    "gpt-image-1.5/high": { kind: 'perMP', value: 20 },
    "gpt-image-2/low": { kind: 'perMP', value: 2 },
    "gpt-image-2/medium": { kind: 'perMP', value: 9 },
    "gpt-image-2/high": { kind: 'perMP', value: 33 },
    "gpt-image-2.5/sunburst/low": { kind: 'perMP', value: 2 },
    "gpt-image-2.5/sunburst/medium": { kind: 'perMP', value: 9 },
    "gpt-image-2.5/sunburst/high": { kind: 'perMP', value: 33 },
    "gpt-image-2.5/flare/low": { kind: 'perMP', value: 2 },
    "gpt-image-2.5/flare/medium": { kind: 'perMP', value: 9 },
    "gpt-image-2.5/flare/high": { kind: 'perMP', value: 33 },
    "gpt-image-2.6/sunburst/low": { kind: 'perMP', value: 2 },
    "gpt-image-2.6/sunburst/medium": { kind: 'perMP', value: 9 },
    "gpt-image-2.6/sunburst/high": { kind: 'perMP', value: 33 },
    "gpt-image-2.6/flare/low": { kind: 'perMP', value: 2 },
    "gpt-image-2.6/flare/medium": { kind: 'perMP', value: 9 },
    "gpt-image-2.6/flare/high": { kind: 'perMP', value: 33 },
    // Qwen
    "qwen-image": { kind: 'perMP', value: 4 },
    "qwen-image-2": { kind: 'fixed', value: 5 },
    "qwen-image-2/pro": { kind: 'fixed', value: 11 },
    "qwen-image-edit/multiple-angles": { kind: 'perMP', value: 5 },
    // Kontext/Nano 系（固定 or 面積比例）
    "kontext/pro": { kind: 'fixed', value: 6 },
    "kontext/max": { kind: 'fixed', value: 13 },
    "kontext/inscene": { kind: 'perMP', value: 7 },
    "nano-banana": { kind: 'fixed', value: 6 },
    "nano-banana-lite": { kind: 'fixed', value: 6 },
    "nano-banana-pro": { kind: 'perResolution', tiers: { "0.5K": 22, "1K": 22, "2K": 22, "4K": 45 } },
    "nano-banana-2": { kind: 'perResolution', tiers: { "0.5K": 8, "1K": 11, "2K": 16, "4K": 22 } },
    "nano-banana-2.1": { kind: 'perResolution', tiers: { "0.5K": 12, "1K": 12, "2K": 18, "4K": 24 } }, // $0.08@1K, 2K=1.5x, 4K=2x, 0.5K非対応→1K
    "nano-banana-3": { kind: 'perResolution', tiers: { "0.5K": 12, "1K": 12, "2K": 18, "4K": 24 } }, // 2.1と同一トークン単価, 0.5K非対応→1K
    "chrono-edit": { kind: 'fixed', value: 3 },
    "seedream/v4": { kind: 'fixed', value: 5 },
    "seedream/v4.5": { kind: 'fixed', value: 6 },
    "seedream/v5-lite": { kind: 'fixed', value: 5 },
    // seedream/v5-pro は出力サイズで2段階（$0.0675 @≤1536², $0.135 @≤2048²）
    "seedream/v5-flash": { kind: 'fixed', value: 4 },
    "seedream/v5-pro": { kind: 'perSizeTier', tiers: [{ maxPixels: 1536 * 1536, value: 10 }, { maxPixels: Infinity, value: 20 }] },
    // seedream/v5.5 は出力 $0.03 @≤2,610,000px, $0.0405 @それ以上 + 入力画像1枚あたり $0.012
    "seedream/v5.5": { kind: 'perSizeTier', tiers: [{ maxPixels: 2610000, value: 5 }, { maxPixels: Infinity, value: 6 }], perInput: 2 },
    // FLUX 2 系
    "flux-2-dev": { kind: 'perMP/IO', input: 2, output:2 },
    "flux-2-pro": { kind: 'perMP/IO', input: 2, output:5 },
    "flux-2-flex": { kind: 'perMP/IO', input: 9, output: 9 },
    "flux-2-klein": { kind: 'perMP/IO', input: 2, output: 2 },
    "flux-3": { kind: 'perSizeTier', tiers: FLUX3_TIERS.map(({ maxPixels, value }) => ({ maxPixels, value })) },
    // その他
    "z-image": { kind: 'perMP', value: 1 },
    "kling-image/o1": { kind: 'fixed', value: 5 },
    // Ideogram v4（面積比例、T2I専用）
    "ideogram/v4/instant": { kind: 'perMP', value: 1 },
    "ideogram/v4/fast": { kind: 'perMP', value: 2 },
    // Ideogram v4.5（1枚固定、サイズ非依存。very_lowはEdit専用）
    "ideogram/v4.5/very_low": { kind: 'fixed', value: 1 },
    "ideogram/v4.5/low": { kind: 'fixed', value: 5 },
    "ideogram/v4.5/medium": { kind: 'fixed', value: 9 },
    "ideogram/v4.5/high": { kind: 'fixed', value: 33 },
    // Ideogram v4.6（1枚固定、2K以下に制限して運用。T2IとEditで価格が異なるので高い方=Editに合わせる）
    // very_low $0.008, low $0.03, medium $0.06, high $0.22(Edit)/$0.10(T2I)
    "ideogram/v4.6/very_low": { kind: 'fixed', value: 1 },
    "ideogram/v4.6/low": { kind: 'fixed', value: 5 },
    "ideogram/v4.6/medium": { kind: 'fixed', value: 9 },
    "ideogram/v4.6/high": { kind: 'fixed', value: 33 },
};

// 互換のための内部ヘルパ（アスペクト比からピクセル数を推定）
function pixelsFrom(resolution: ImageToVideoResolution, aspectRatio: ImageToVideoRequest['aspectRatio']): number {
    const height = parseInt(resolution.replace('p', '')) || 720;
    const ratio = (() => {
        switch (aspectRatio) {
            case '1:1': return 1;
            case '16:9': return 16 / 9;
            case '9:16': return 9 / 16;
        }
    })();
    const width = Math.round(height * ratio);
    return width * height;
}

/**
 * 画像→動画の概算コスト（feathral）
 * VideoGenerator.svelte のモデル仕様に合わせる
 */
export function calculateI2VCost(
    model: ImageToVideoModel,
    duration: number,
    resolution: ImageToVideoResolution,
    aspectRatio: ImageToVideoRequest['aspectRatio']
): number {
    switch (model) {
        case 'FramePack':
            return duration * 5;
        case 'kling':
            return duration * 10;
        case 'seedance/lite': {
            const px = pixelsFrom(resolution, aspectRatio);
            return calculateSeedanceCost(1.8, duration, px);
        }
        case 'seedance/pro': {
            const px = pixelsFrom(resolution, aspectRatio);
            return calculateSeedanceCost(2.5, duration, px);
        }
        case 'wan/v2.2-a14b/turbo': {
            switch (resolution) {
                case '480p': return 8;
                case '720p': return 16;
                default: return 0; // 未対応
            }
        }
        case 'wan-25-preview/image-to-video': {
            switch (resolution) {
                case '480p': return 50;
                case '720p': return 80;
                case '1080p': return 120;
                default: return 0; // 未対応
            }
        }
        case 'decart/lucy-14b':
            return duration * 11;
        case 'minimax/hailuo-2.3-fast/standard/image-to-video': {
            switch (duration) {
                case 6: return 30;
                case 10: return 50;
                default: return 0; // 未対応
            }
        }
        case 'failure':
        default:
            return 0;
    }
}

// 旧つづり互換（未使用想定）
export function culculateI2vCost(model: ImageToVideoModel, duration: string): number {
    return calculateI2VCost(model, parseInt(duration, 10), '720p', '16:9');
}

export function calculateOutPaintingCost(size: { width: number; height: number }, padding: Padding) {
    if (padding.left === 0 && padding.right === 0 && padding.top === 0 && padding.bottom === 0) {
        return 0;
    }

    const expandedSize = {
        width: size.width + padding.left + padding.right,
        height: size.height + padding.top + padding.bottom
    };

    // outpainting costの算出
    // $0.01 per mega pixel (1feathral ≒ $0.01)
    return calculateCostFromMegapixels(expandedSize, 5);
}

export function calculateInPaintingCost(size: { width: number; height: number }) {
    // inpainting costの算出
    // $0.01 per mega pixel (1feathral ≒ $0.01)
    return calculateCostFromMegapixels(size, 5);
}

export type ImageSize = { width: number; height: number };

function calcFromSpec(spec: CostSpec, outputSize: ImageSize, inputSizes: ImageSize[]): number {
    switch (spec.kind) {
        case 'fixed':
            return spec.value;
        case 'perMP':
            return calculateCostFromMegapixels(outputSize, spec.value);
        case 'perMP/IO': {
            let cost = calculateCostFromMegapixels(outputSize, spec.output);
            for (const inputSize of inputSizes) {
                cost += calculateCostFromMegapixels(inputSize, spec.input);
            }
            return cost;
        }
        case 'perResolution':
            return spec.tiers[getResolutionFromSize(outputSize)];
        case 'perSizeTier': {
            const px = outputSize.width * outputSize.height;
            const inputCost = (spec.perInput ?? 0) * inputSizes.length;
            const tier = spec.tiers.find(t => px <= t.maxPixels) ?? spec.tiers[spec.tiers.length - 1];
            return tier.value + inputCost;
        }
    }
}

/**
 * 統合: refImage の数に応じて t2i か textedit/i2i のコストを計算
 * refImageCount === 0 -> t2i, 1 以上 -> textedit/i2i
 * @param mode 画像生成モード
 * @param imageSize 出力画像サイズ
 * @param inputSizes 入力画像サイズの配列（perMP/IOモードで使用、なければ空配列）
 */
export function calculateImagingCost(model: ImagingModel, imageSize: ImageSize, inputSizes: ImageSize[]): number {
    return calcFromSpec(COST_SPEC[model], imageSize, inputSizes);
}

// リクエストオブジェクトから直接コストを計算
export function calculateRequestCost(req: TextToImageRequest, inputSizes: ImageSize[]): number {
    return calculateImagingCost(req.model, req.imageSize, inputSizes);
}

export function calculateSeedanceCost(baseCost: number, duration: number, pixels: number): number {
    console.log(`Calculating Seedance cost: baseCost=${baseCost}, duration=${duration}, pixels=${pixels}`);
    const tokens = pixels * 24 /*fps*/ * duration / 1024;
    // costs $baseCost per 1 million tokens
    const doller = tokens / 1_000_000 * baseCost;
    console.log(`Calculated cost: ${doller}, tokens: ${tokens}`);
    return Math.ceil(doller * 100 * 1.5); // 通常1.6倍にしているが、ピクセル数が微妙に少ないようなので1.5倍に調整
}
  

// seedream layerize: 出力1枚(ベース画像＋各レイヤー)あたり $0.03 @≤2,610,000px, $0.0405 @それ以上 + 入力画像 $0.012
// 出力解像度(auto)は入力画像に追従するので、入力画像の画素数で段階を決める
const SEEDREAM_LAYERIZE_TIERS = [{ maxPixels: 2610000, value: 5 }, { maxPixels: Infinity, value: 6 }];
const SEEDREAM_LAYERIZE_INPUT_COST = 2;

// nano-banana-3 layer-decomposition: 解像度は入力画像サイズから決める（0.5K 非対応 → 1K）
// 実測: 1K・3枚・thinking high で約 $0.24 → 1枚 $0.08 → 1.5倍で 12（nano-banana-2.1 の 1K と同じ）
// 2K/4K は未実測。nano-banana-2.1 と同じ倍率(2K=1.5x, 4K=2x)と推定
const NANO_BANANA_3_LAYERIZE_TIERS: Record<NanoBananaResolution, number> = { "0.5K": 12, "1K": 12, "2K": 18, "4K": 24 };

/**
 * レイヤー化のコスト
 * @param model レイヤー化モデル
 * @param numLayers qwen: 出力レイヤー数 / seedream: 分離レイヤー数の上限(ベース画像を除く) / nano-banana-3: 前景レイヤー数(背景を除く)
 * @param inputSize 入力画像サイズ
 */
export function calculateLayerizeCost(model: LayerizeModel, numLayers: number, inputSize: ImageSize): number {
    switch (model) {
        case 'qwen-image-layered':
            return 8;
        case 'nano-banana-3':
            // トークン課金。出力レイヤー(背景＋前景)1枚あたりで計算
            return NANO_BANANA_3_LAYERIZE_TIERS[getResolutionFromSize(inputSize)] * (numLayers + 1);
        case 'seedream/v5.5': {
            // 実際の出力枚数は上限以下になりうるが、前払いのため上限で計算する
            const px = inputSize.width * inputSize.height;
            const tier = SEEDREAM_LAYERIZE_TIERS.find(t => px <= t.maxPixels)!;
            return SEEDREAM_LAYERIZE_INPUT_COST + tier.value * (numLayers + 1);
        }
    }
}
