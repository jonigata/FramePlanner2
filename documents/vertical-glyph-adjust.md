# 縦書き記号オフセットのフォント別パラメータ

`src/lib/layeredCanvas/tools/draw/verticalGlyphAdjust.ts` は、縦書き描画 (`verticalText.ts`) で
句読点・括弧・長音などを横書き字形の回転/平行移動で描くときのオフセットを、フォントごとに持つテーブルです。

Canvas 2D には `vert` 機能(縦書き用字形)を使う手段がないため、FramePlanner は横書き字形を回転・反転し、
`charSkip` 単位のオフセット `[ax, ay]` (右・下が正)で位置を補正しています。
以前はこの値が源暎アンチック基準のヒューリスティック1組だけでしたが、フォントによって
句読点の大きさや括弧の字幅(プロポーショナルで半角のものがある)が違うため、フォント別の値にしました。

## 値の決め方

1. **基準位置**: ブラウザに `writing-mode: vertical-rl` で1文字ずつ描かせ(フォント自身の `vert` 字形)、
   インクのバウンディングボックス中心を「田」の中心からの相対位置として計測する。
2. **現状位置**: `drawRotatedChar` と同じ変換(回転・反転・寄せ)をオフセット 0 で適用して描き、同様に計測する。
3. 1 と 2 の差が、そのフォント・その文字の理想オフセット。カテゴリ(、。/「『/（【〔…など)ごとに平均する。
4. 旧コードで源暎アンチック基準に手調整されていた「括弧を内容側に詰める」等の味付けは適用しない
   (`gen.py` の `APPLY_STYLE_DELTA`)。どのフォントも、そのフォントの縦書き字形と同じ位置になる。
5. フォントに `vert` 字形が無い文字(横書き位置のまま/縦横比で判定)、半角幅の括弧(縦方向の送りも全角でない)、
   中央値から 0.25em 以上外れた位置(Zen 系の「…」が左端に置かれる等)は、`vert` 字形を持つフォント群の中央値で代替する。

## 波線の向き

「～」「〜」は横書き字形を 90 度回転しただけだとフォントの縦書き字形と鏡像になるので、上下反転して描く(`yflip = -1`)。
「ー」「…」「―」「〰」も同じく反転。

## 括弧の寄せ(align)

`drawRotatedChar` に `align` を追加しました。始め括弧は全角枠の右寄せ、終わり括弧は左寄せで描きます。
全角字形 (`cw == 全角幅`) では従来の中央寄せと同一ですが、プロポーショナルフォントで半角幅の括弧も
全角字形の該当する半分と同じ位置に収まるので、同じカテゴリの値で扱えます。

## 再計測の手順(フォントを追加したとき)

1. `npm run dev` を起動し、ブラウザで `https://<dev host>/documents/vertical-glyph-adjust/fontcheck.html` を開く。
   対象フォントは `fontWeightMap` のキーから自動で取る。
2. DevTools console で `copy(await measureAll())` を実行し、JSON を `measure.json` として保存する。
3. `python3 documents/vertical-glyph-adjust/gen.py measure.json` を実行する。
   同じディレクトリに `table.ts` が出力されるので、その内容で `verticalGlyphAdjustTable` を置き換える。
   標準出力に「中央値で代替した文字」の一覧と最終テーブルが出るので、不自然な置換が無いか確認する。
4. `await compare(['フォント名', ...])` で「ブラウザ縦書き | FramePlanner」の比較画像(PNG の data URL)が得られるので目視確認する。

## 注意

- `verticalGlyphAdjustTable` に無いフォント(ユーザーがローカルから選んだもの等)は
  `defaultVerticalGlyphAdjust`(vert 字形を持つフォント群の典型値)を使う。
- ファミリ名は `context.font` から取り出している (`parseFontFamilyFromCssFont`)。
  Chrome は `"Noto Sans JP"` のように引用符付きで正規化するが、引用符無しの場合もサイズ指定の直後からカンマまでをファミリ名とみなす。
