import { build } from 'esbuild'
import { cp } from 'node:fs/promises'

await cp('extension/static', 'dist', { recursive: true })
await cp('node_modules/react/LICENSE', 'dist/React-LICENSE.txt')
await cp('node_modules/js-md5/LICENSE.txt', 'dist/js-md5-LICENSE.txt')
await cp('node_modules/typr.js/LICENSE', 'dist/Typr-LICENSE.txt')
await build({
  entryPoints: ['extension/background.ts', 'extension/content.ts', 'extension/panel.tsx'],
  bundle: true,
  minify: true,
  target: 'chrome116',
  outdir: 'dist',
  define: { 'process.env.NODE_ENV': '"production"' },
})
