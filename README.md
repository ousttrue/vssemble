# Vssemble

読みは「ヴァセンブル」。VRM + assemble の造語で、「組み立てるだけ」の意味。

FBX / GLB の人型モデルを VRM 1.0 に変換する、静的なWebアプリです。処理はすべてブラウザ内で行い、モデルを外部へ送信しません。実行時に外部パッケージへの依存はありません。

## 動かす

Node.js 22.12 以降を使います。Vite は未導入です。採用の確認が済んだら、バージョンを固定して追加します（`npm install -D -E vite@<版>`）。

```sh
npm run dev      # 開発サーバー
npm run build    # docs/ に出力
npm run preview  # ビルド結果の確認
npm test         # テスト（Vite は不要）
```

## GitHub Pages に公開する

1. `npm run build` を実行し、`docs/` を含めて push します。
2. Settings → Pages → Source で「Deploy from a branch」を選び、ブランチと `/docs` を指定します。

モデルファイルは誤って公開しないよう `.gitignore` で除外しています。テクスチャの PNG / JPEG は対象外なので注意してください。

## 構成

| ファイル | 役割 |
|---|---|
| `src/fbx.js` | FBXバイナリの解析 |
| `src/fbx-to-gltf.js` | 座標系・単位の統一、メッシュ、スキン、モーフの変換 |
| `src/glb.js` | GLBの読み書き |
| `src/humanoid.js` | ボーンの自動割り当てと検査 |
| `src/pose.js` | Tポーズの検査と補正 |
| `src/expressions.js` | 表情の自動割り当て |
| `src/vrm.js` | VRM 1.0 の組み立てと書き出し前の検査 |
| `src/viewer.js` | WebGL2 プレビュー |
| `src/project.js` / `src/main.js` | 編集状態 / 画面 |

## 未対応

- SpringBone、コライダー、Node Constraint
- 法線マップ、発光、アウトラインなど、基本色以外のFBXマテリアル
- モーフの法線差分、FBXの中間モーフ、アニメーション
- ASCII形式のFBX、FBX 7.0 未満、圧縮GLB、VRM 0.x
