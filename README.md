# Vssemble

読みは「ヴァセンブル」。VRM + assemble の造語で、「組み立てるだけ」の意味。

FBX / GLB の人型モデルを VRM 1.0 に変換する、静的なWebアプリです。処理はすべてブラウザ内で行い、モデルを外部へ送信しません。実行時に外部パッケージへの依存はありません。

画面はタイトルバーのボタンで日本語と英語を切り替えられます。初期設定は日本語で、選んだ言語はブラウザに記憶します。

## 動かす

Node.js 22.12 以降を使います。

```sh
npm ci --ignore-scripts  # 初回だけ
npm run dev      # 開発サーバー
npm run build    # dist/ に出力
npm run preview  # ビルド結果の確認
npm test         # テスト（Vite は不要）
```

## GitHub Pages に公開する

1. 最初に一度だけ、Settings → Pages → Source で「GitHub Actions」を選びます。
2. `main` に push すると、テストとビルドのあと自動で公開されます。Actions タブから手動でも実行できます。

ビルド結果の `dist/` はコミットしません。

モデルファイルは誤って公開しないよう `.gitignore` で除外しています。テクスチャの PNG / JPEG は対象外なので注意してください。

## VRM 0.x の読み込み

VRM 0.x を開くと、向き、ボーン、表情、視線、揺れもの、素材、作品の情報を VRM 1.0 の形に換算します。換算の規則は UniVRM に合わせています。次の点は元と変わります。

- 改変、再配布、クレジット表記など、0.x にない利用条件は最も厳しい設定にします。元の規約を確認して直してください。
- 商用利用の「許可」は、「個人の営利まで」になります。
- 視線の動きの曲線と、素材の数値（透明のしきい値など）を変える表情は、1.0 にないため除きます。

## 差分ファイル

編集した内容を記録する `モデル名.vssemble.json` を、差分ファイルと呼びます。「VRMを書き出す」を押すと、VRM と一緒に保存します。「基本」タブの「差分を保存」で、差分ファイルだけを保存することもできます。FBX / GLB と同じフォルダに置いて「フォルダを開く」かドロップで読み込むと、自動で適用します。「ファイルを開く」では、モデルと一緒に選んでください。VRM は設定を自身の中に持っているので、差分ファイルは使いません。

`モデル名.vssemble.json` がなければ、`vssemble.json` を使います。作者名や利用条件など、複数のモデルに共通の設定を書いておけます。モデルと同じフォルダか、その上のフォルダに置いてください。両方あるときは `モデル名.vssemble.json` だけを使い、内容は合成しません。

「モーフ」タブで固定した形は、モーフの名前と値を `bakedMorphs` に記録します。「表情」タブで左右に分けたモーフは、元のモーフの名前だけを `splitMorphs` に記録し、適用するときに作り直します。

ノード、モーフ、素材は名前で記録するので、モデルを作り直しても使えます。すべての項目を省略できるので、たとえば作品の情報だけを手で書くこともできます。

```json
{
  "format": "vssemble",
  "version": 1,
  "meta": { "name": "アバター名", "authors": "作者名", "avatarPermission": "everyone" },
  "bones": { "leftHand": "hand.L", "jaw": null }
}
```

`bones` には、ボーンごとに割り当てるノードの名前を書きます。`null` は「割り当てない」の意味です。連絡先なども保存されるので、公開するときは中身を確認してください。

## 構成

| ファイル | 役割 |
|---|---|
| `src/fbx.js` | FBXバイナリの解析 |
| `src/fbx-to-gltf.js` | 座標系・単位の統一、メッシュ、スキン、モーフの変換 |
| `src/glb.js` | GLBの読み書き |
| `src/humanoid.js` | ボーンの自動割り当てと検査 |
| `src/pose.js` | Tポーズの検査と補正 |
| `src/expressions.js` | 表情の自動割り当て |
| `src/bake.js` | モーフで変形した形を、メッシュの元の形として固定する |
| `src/i18n.js` / `src/en.js` | 画面の言語の切り替えと、英語の対訳 |
| `src/split.js` | 両目のまばたきを左右のモーフに分ける |
| `src/springs.js` | 揺れもの（SpringBone）の自動検出と組み立て |
| `src/colliders.js` | 体の当たり判定の自動生成 |
| `src/spring-sim.js` | プレビューでの揺れの計算 |
| `src/mtoon.js` | 輪郭線、リムライト、発光の値の読み書き |
| `src/bones.js` | ボーンの head → tail と長さ |
| `src/muscles.js` | 関節の動きを確認するマッスルの定義（[synkai.default/0.1](https://github.com/ousttrue/vrm_muscles/blob/master/tpose_muscle/SYNKAI_tpose_muscles.md)） |
| `src/nodes.js` | 読み込んだモデルのノードの一覧 |
| `src/materials.js` | 読み込んだ時点のマテリアルの一覧 |
| `src/vrm-import.js` | 既存の VRM 1.0 の設定の引き継ぎ |
| `src/vrm0.js` | VRM 0.x から 1.0 の形への移行 |
| `src/settings.js` | 差分ファイルの保存と適用 |
| `src/vrm.js` | VRM 1.0 の組み立てと書き出し前の検査 |
| `src/viewer.js` | WebGL2 プレビュー |
| `src/project.js` / `src/main.js` | 編集状態 / 画面 |

## 未対応

- SpringBone の center、Node Constraint
- 基本色、法線マップ、発光以外のFBXマテリアルの取り込み
- モーフの法線差分、FBXの中間モーフ、アニメーション
- ASCII形式のFBX、FBX 7.0 未満、圧縮GLB

## ライセンス

[MIT](LICENSE)。変換したモデルの利用条件は、元のモデルの規約に従ってください。
