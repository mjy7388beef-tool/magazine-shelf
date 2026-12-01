// =====================================================================
// 機能の一覧。新しい機能はファイルを作ってここに1行足す。
// 各ファイルは読み込まれたときに registry へ自分を登録する。
// =====================================================================
import './scan/enhance.js';          // 仕上げの補正（色・影）
import './export/exporters.js';      // 書き出し：PDF・画像・印刷
import './export/backup.js';         // バックアップの書き出し・読み込み
import './views/shelf.js';           // 本棚
import './views/magazine.js';        // 雑誌（ページ一覧・選択・並べ替え）
import './views/viewer.js';          // ページを読む
import './views/camera.js';          // 連続撮影
import './views/editor.js';          // 輪郭の補正
import './views/crop.js';            // ページ内の切り抜き
import './views/clips.js';           // 切り抜き一覧
import './views/settings.js';        // 設定
