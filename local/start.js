// ローカル作業モードの起動。npm run local -- モデル [テクスチャのフォルダや画像 …] [--out 出力先のフォルダ]
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { localPlugin, parseArgs } from './plugin.js';

const args = process.argv.slice(2);
if (!args.length) { console.error('使い方: npm run local -- モデル.fbx [テクスチャのフォルダや画像 …] [--out 出力先のフォルダ]'); process.exit(1); }
try {
  const target = await parseArgs(args, process.env.INIT_CWD ?? process.cwd()); // npm は作業フォルダをリポジトリの直下に変えるので、元の場所から探す
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), plugins: [localPlugin(target)], server: { open: true } });
  await server.listen(); console.log(`  モデル: ${target.model}\n  出力先: ${target.out}`); server.printUrls();
} catch (e) { console.error(e.message); process.exit(1); }
