// ローカル作業モードの画面側。local/plugin.js とだけ通信する。開発サーバー専用で、公開用のビルドには入らない
import { msg } from './i18n.js';

const API = '/__local';
async function get(path) { const r = await fetch(API + path); if (!r.ok) throw new Error(msg`ローカルのファイルを読み込めませんでした（${await r.text() || r.status}）`); return r; }
// ブラウザの File と同じ使い方ができる形にする。中身は使うときに読む
const remote = ({ id, name, size }) => ({ name, size, arrayBuffer: async () => (await get(`/file/${id}`)).arrayBuffer() });

// モデル、画像、差分ファイルの一覧。モデルの local に保存先を付ける
export async function loadLocal() {
  const { model, images, settings, target } = await (await get('/list')).json();
  return [{ ...remote(model), local: { ...target, base: settings?.base ?? '' } }, ...images.map(remote), ...(settings ? [{ name: settings.name, text: async () => settings.text }] : [])];
}

// local.base は、読み込んだか最後に保存した内容のハッシュ（なければ空）。今のファイルと違えば、サーバーが保存を断る
export async function saveLocal(local, text) {
  const r = await fetch(`${API}/settings`, { method: 'PUT', headers: { 'X-Base': local.base }, body: text });
  if (r.status === 409) throw new Error(msg`${local.name} に、読み込んでいない内容があるため上書きしませんでした。ページを再読み込みするか、元のファイルの名前を変えてから保存してください`);
  if (!r.ok) throw new Error(msg`${local.name} を保存できませんでした（${await r.text() || r.status}）`);
  local.base = await r.text();
}

export async function saveLocalVrm(local, blob) { const r = await fetch(`${API}/vrm`, { method: 'PUT', body: blob }); if (!r.ok) throw new Error(msg`${local.vrm} を保存できませんでした（${await r.text() || r.status}）`); }
