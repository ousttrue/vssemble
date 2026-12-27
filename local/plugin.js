// ローカル作業モードのサーバー側。引数で決めたモデルと周りの画像を画面に渡し、VRM と差分ファイルを決まったパスに上書きする
import fs from 'node:fs/promises'; import path from 'node:path'; import { createHash } from 'node:crypto';
import { SHARED, isSettings, parseSettings, settingsName } from '../src/settings.js';

const isModel = n => /\.(fbx|glb|vrm)$/i.test(n), isImage = n => /\.(png|jpe?g|tga)$/i.test(n);
const MAX_ENTRIES = 50000, MAX_SETTINGS = 64 * 1024 * 1024, MAX_VRM = 2 ** 30;
const hash = b => createHash('sha256').update(b).digest('hex');
const readIfAny = f => fs.readFile(f).catch(e => { if (e.code === 'ENOENT') return null; throw e; });

// 引数 → { model, extras, out }。out は出力先のフォルダで、--out がなければモデルと同じ。モデルは1つだけ。extras はモデルのフォルダの外にある画像か、そのフォルダ
export async function parseArgs(args, cwd) {
  const models = [], extras = []; let out;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--out') { out = args[++i] && path.resolve(cwd, args[i]); if (!out || !(await fs.stat(out).catch(() => null))?.isDirectory()) throw new Error(`--out には、出力先のフォルダ（すでにあるもの）を指定してください${out ? `: ${out}` : ''}`); continue; }
    const file = path.resolve(cwd, a), stat = await fs.stat(file).catch(() => null);
    if (!stat) throw new Error(`見つかりません: ${file}`);
    if (stat.isDirectory() || isImage(file)) extras.push(file);
    else if (isModel(file)) models.push(file);
    else if (isSettings(path.basename(file))) throw new Error(`差分ファイルは指定できません。出力先にある「モデル名.vssemble.json」を自動で使います: ${file}`);
    else throw new Error(`対応していない形式です: ${file}`);
  }
  if (models.length !== 1) throw new Error(`モデル（FBX / GLB / VRM）を1つ指定してください（今は ${models.length} 個）`);
  return { model: models[0], extras, out: out ?? path.dirname(models[0]) };
}

// 画像を集める。画面では同じ名前なら後のものを使うので、浅いフォルダの画像を後に置く
async function images(dir, count = { n: 0 }) {
  const list = await fs.readdir(dir, { withFileTypes: true }).catch(e => { if (e.code === 'EACCES' || e.code === 'EPERM') return []; throw e; }), out = [];
  if ((count.n += list.length) > MAX_ENTRIES) throw new Error(`ファイルが多すぎます。モデルとテクスチャだけのフォルダに置いてください: ${dir}`);
  for (const e of list) if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') out.push(...await images(path.join(dir, e.name), count));
  for (const e of list) if (e.isFile() && isImage(e.name)) out.push(path.join(dir, e.name));
  return out;
}

async function readBody(req, max) { const parts = []; let size = 0; for await (const c of req) { if ((size += c.length) > max) return null; parts.push(c); } return Buffer.concat(parts); }
// 途中で止まっても前の内容を壊さないよう、別名で書いてから置き換える
async function replaceFile(file, body) { const tmp = `${file}.${process.pid}.tmp`; try { await fs.writeFile(tmp, body); await fs.rename(tmp, file); } catch (e) { await fs.rm(tmp, { force: true }); throw e; } }

export function localPlugin({ model, extras = [], out = path.dirname(model) }) {
  const dir = path.dirname(model), own = path.join(out, settingsName(path.basename(model))), vrm = path.join(out, path.parse(model).name + (/\.vrm$/i.test(model) ? '.vssemble.vrm' : '.vrm')), // VRM を読み込んだときは、元のファイルを上書きしない名前にする
    served = [model]; // served の番号で渡し、画面からパスを指定させない
  const id = f => { const i = served.indexOf(f); return i < 0 ? served.push(f) - 1 : i; };
  async function settings() { // モデルの差分ファイル、なければ同じフォルダか上のフォルダの共通ファイル
    const mine = await readIfAny(own); if (mine) return { name: path.basename(own), text: mine.toString('utf8'), base: hash(mine) };
    for (let d = dir; ; d = path.dirname(d)) { const b = await readIfAny(path.join(d, SHARED)); if (b) return { name: SHARED, text: b.toString('utf8'), base: '' }; if (d === path.dirname(d)) return null; }
  }
  async function list() {
    const found = await images(dir); for (const x of extras) found.push(...(await fs.stat(x)).isDirectory() ? await images(x) : [x]);
    const entry = async f => ({ id: id(f), name: path.basename(f), size: (await fs.stat(f)).size });
    return { model: await entry(model), images: await Promise.all(found.map(entry)), settings: await settings(), target: { name: path.basename(own), path: own, vrm } };
  }
  async function save(req) {
    const body = await readBody(req, MAX_SETTINGS); if (!body) return [413, '']; try { parseSettings(body.toString('utf8')); } catch { return [400, '']; }
    // 読み込んだあとに手や Git で変えた内容、読めなかった内容を消さない
    const old = await readIfAny(own); if ((old ? hash(old) : '') !== (req.headers['x-base'] ?? '')) return [409, ''];
    await replaceFile(own, body); return [200, hash(body)];
  }
  async function saveVrm(req) {
    const body = await readBody(req, MAX_VRM); if (!body) return [413, '']; if (body.toString('latin1', 0, 4) !== 'glTF' || body.length < 12 || body.readUInt32LE(8) !== body.length) return [400, ''];
    await replaceFile(vrm, body); return [200, ''];
  }
  let queue = Promise.resolve(); // 比べてから書くまでの間に、別の保存を入れない
  async function handle(req, res) {
    const send = (code, body, type = 'text/plain; charset=utf-8') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(body); };
    if (req.headers['sec-fetch-site'] !== 'same-origin') return send(403, ''); // ほかのサイトや、別のポートのページから読み書きさせない
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'GET' && url.pathname === '/list') return send(200, JSON.stringify(await list()), 'application/json');
      const file = /^\/file\/(\d+)$/.exec(url.pathname); if (req.method === 'GET' && file && served[file[1]]) return send(200, await fs.readFile(served[file[1]]), 'application/octet-stream');
      const put = req.method === 'PUT' && { '/settings': save, '/vrm': saveVrm }[url.pathname]; if (put) { const r = queue.then(() => put(req)); queue = r.catch(() => {}); return send(...await r); }
      send(404, '');
    } catch (e) { console.error(e.message); send(500, e.message); }
  }
  return {
    name: 'vssemble-local', apply: 'serve',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'vssemble-local', content: '1' }, injectTo: 'head' }], // 画面はこの印を見て読み込みを始める
    configureServer(server) { server.middlewares.use('/__local', handle); },
  };
}
