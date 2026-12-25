// index.html の CSP は公開用の厳しい設定。開発時だけ、HMR に必要な通信とスタイル挿入を許可する
export const devCsp = {
  name: 'dev-csp',
  apply: 'serve',
  transformIndexHtml: html => html.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'; connect-src 'self' ws:"),
};

export default {
  base: './', // GitHub Pages のサブパス（/リポジトリ名/）でも動くように相対パスにする
  plugins: [devCsp],
  server: {
    host: 'localhost', // LAN に公開しない
    forwardConsole: false, // モデル由来の文字列を、端末の AI エージェントに渡さない
  },
  preview: { host: 'localhost' },
  build: { outDir: 'dist', target: 'es2022', modulePreload: { polyfill: false }, cssMinify: false }, // cssMinify: 出所証明のない lightningcss のバイナリを読み込まない
};
