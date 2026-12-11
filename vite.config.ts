import { cpSync, existsSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * PDF.js が日本語PDF（CMap）・標準フォント・JBIG2/JPEG2000（wasm）を描画するために
 * 必要なファイルを public/pdfjs にコピーする。CDN には一切アクセスしない。
 */
function pdfjsAssets(): Plugin {
  return {
    name: 'pdfjs-assets',
    buildStart() {
      for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
        const to = `public/pdfjs/${dir}`
        if (!existsSync(to)) cpSync(`node_modules/pdfjs-dist/${dir}`, to, { recursive: true })
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), pdfjsAssets()],
  // GitHub Pages にデプロイする場合は base をリポジトリ名に変更（例: '/kootu-web/'）
  base: '/',
})
