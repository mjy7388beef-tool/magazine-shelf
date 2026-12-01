# 雑誌本棚（雑誌スキャン Web アプリ）

手持ちの雑誌をスマホで撮影 → 紙面を自動で平らに補正 → 本棚に保存。
iPhone・iPad・Mac のブラウザで動く（ホーム画面に追加するとアプリのように使える）。ビルド不要・外部ライブラリは紙面検出の OpenCV.js（初回だけ CDN から約9MB）のみ。

## 公開先

- URL: **https://mjy7388beef-tool.github.io/magazine-shelf/**（GitHub Pages・main ブランチの直下を配信）
- リポジトリ: https://github.com/mjy7388beef-tool/magazine-shelf （public。中身はアプリの部品だけで、撮った雑誌は各端末の中）
- 日次ツール（`/nichiji/`）と同じサイトに同居している。キャッシュ名は `magshelf-` で始まるものだけ扱うこと。
- 更新の送り方（`~/クロード/.tools/gh` でログイン済み）:

```sh
cd ~/クロード/雑誌スキャン && git add -A && git commit -m "変更内容" && git push
```

## 動かし方

カメラは **https か localhost** でしか使えない。iPhone で使うには https で公開する（GitHub Pages など）。

```sh
cd ~/クロード && python3 -m http.server 8790 --directory 雑誌スキャン
# → http://localhost:8790/
```

`file://` では動かない（ES モジュールと IndexedDB のため）。

## 機能（v1）

| 機能 | 画面 | ファイル |
|---|---|---|
| 雑誌の本棚（表紙一覧・検索・タグ） | `#/` | `js/views/shelf.js` |
| ページ一覧・選択・並べ替え・削除・表紙設定 | `#/mag/:id` | `js/views/magazine.js` |
| ページを読む（スワイプ・ピンチ拡大・見開き表示・綴じ方向） | `#/view/:magId/:index` | `js/views/viewer.js` |
| 連続撮影（輪郭のライブ表示・オート撮影・見開き分割） | `#/camera/:magId` | `js/views/camera.js` |
| 手持ちの写真から取り込み | 雑誌画面「写真から」 | `importPhotos()` in `magazine.js` |
| 輪郭の補正（4隅＋各辺3点で曲がりも合わせる・回転・色補正） | `#/edit/:pageId` | `js/views/editor.js` |
| ページ内の切り抜き（共有・印刷・保存） | `#/crop/:pageId` | `js/views/crop.js` |
| 切り抜き一覧 | `#/clips(/:magId)` | `js/views/clips.js` |
| 書き出し（PDF 読む用／A4 印刷用・JPEG・印刷・共有シート） | 各画面「書き出す」 | `js/export/exporters.js` |
| バックアップ（.zip）・別端末への移行 | 設定／雑誌メニュー | `js/export/backup.js` |
| 設定（容量・画質・既定の補正・補正エンジン・版） | `#/settings` | `js/views/settings.js` |

## 補正のしくみ（`js/scan/`）

1. **検出** `detect.js` — OpenCV で縮小画像から紙面の輪郭を探す（Canny と大津の2値化の2通り）。4隅を決めたあと、輪郭線を角から角へたどって各辺の 1/4・1/2・3/4 の点を取る ＝ 曲がった辺をそのまま拾う。
2. **平らにする** `warp.js` — 4隅で射影変換（遠近を除去）→ その空間で4辺の曲線から Coons パッチを作り、出力の各点が元写真のどこかを求めて引き伸ばす。辺が直線なら普通の台形補正と同じ結果。
3. **色の補正** `enhance.js` — 紙の明るい部分に3次曲面を当てはめて照明ムラ（ノドの影など）を割り戻し、黒白の位置を整える。
4. 流れは `pipeline.js`、取り込み（保存まで）は `ingest.js`。

輪郭は元写真に対する 0〜1 座標で `pages.geometry` に保存し、元写真（`raw:*`）も残すので、あとで何度でも合わせ直せる。

## 機能を足す方法（拡張ポイント）

`js/core/registry.js` に登録口がある。**新しいファイルを作って `js/features.js` に import を1行足す**だけで組み込まれる。既存の画面を書き換える必要はない。

```js
import { addAction, addExporter, addFilter, addRoute, addSettingsSection, on } from '../core/registry.js';

addRoute(/^\/search$/, async (root) => { ... });                    // 新しい画面
addAction('page', { id, label, icon, order, run(ctx) {} });         // ビューア下部のボタン（ctx.page, ctx.magazine）
addAction('selection', { ..., when: (ctx) => ctx.selected.length }); // ページ選択中のボタン
addAction('magazine', {...});  addAction('shelf', {...});  addAction('clipSelection', {...});
addExporter({ id, label, desc, build(items, ctx) => ({ files: [File] }) }); // 書き出し方
addFilter({ id, label, apply(imageData) {} });                       // 色補正の種類
addSettingsSection({ id, order, render(el) {} });                    // 設定画面の欄
on('page:saved', (page) => {});  // イベント: magazine:saved / magazine:deleted / page:saved / pages:deleted / clip:saved / clips:deleted
```

### 今後の候補と、どこに足すか
- **クラウド同期**（Mac・iPad と自動で揃える）… `on('page:saved')` などを聞いて送る同期モジュールを `js/sync/` に。取り込み側は `db.restoreMagazine` が使える。
- **文字認識（OCR）・全文検索** … `pipeline.js` に段を足し、結果を `pages.text` に保存。検索は本棚の検索欄に足す。
- **しおり・メモ** … `addAction('page', ...)` と `pages` へのフィールド追加。
- **PDF の取り込み** … `ingest.js` に PDF→画像の入口を足す。

## データ（端末内の IndexedDB `magazine-shelf`）

構成は `js/core/db.js` 冒頭のコメント参照。項目を足すだけなら版上げ不要。ストア・索引を足すときは `DB_VER` を上げて `onupgradeneeded` に移行を書く。

## 更新するとき

- **中身を変えたら `version.js` の `APP_VERSION` を必ず上げる**（ホーム画面のアプリに「新しい版があります」と出す＆オフライン用キャッシュの入れ替えに使う）。
- ファイルを足したら `sw.js` の `SHELL` 一覧にも足す（オフラインで開けるように）。
- 公開先の URL（オリジン）を変えると、端末内のデータは別物になる（旧 URL のデータは新 URL から見えない）。変える前にバックアップを書き出す。
