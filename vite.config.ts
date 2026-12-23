import { cpSync, rmSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * PDF.js が日本語PDF（CMap）・標準フォント・JBIG2/JPEG2000（wasm）を描画するために
 * 必要なファイルを public/pdfjs にコピーする。CDN には一切アクセスしない。
 *
 * 開発サーバーは起動時に public の中身を調べるので、それより前（config フック）で行う。
 * インストールされている pdfjs-dist と必ず同じ版になるよう、毎回コピーし直す。
 */
function pdfjsAssets(): Plugin {
  return {
    name: 'pdfjs-assets',
    config() {
      rmSync('public/pdfjs', { recursive: true, force: true })
      for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
        cpSync(`node_modules/pdfjs-dist/${dir}`, `public/pdfjs/${dir}`, { recursive: true })
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), pdfjsAssets()],
  // GitHub Pages にデプロイする場合は base をリポジトリ名に変更（例: '/kootu-web/'）
  base: '/',
})
