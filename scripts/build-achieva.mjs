import { readFileSync, readdirSync, mkdirSync, existsSync, copyFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { extname } from 'node:path'
const require = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url))
const { build } = require('esbuild')
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const frontend = 'artifacts/achieva-student'
const team = process.argv[1] && fileURLToPath(new URL('./build-team.mjs', import.meta.url)) === process.argv[1]
const mime = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
}
const files = {}
for (const entry of readdirSync(frontend + '/dist/public', { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue
  const path = entry.parentPath + '/' + entry.name
  const type = mime[extname(path)]
  if (!type) throw Error('Unknown output type: ' + entry.name)
  files[path.slice((frontend + '/dist/public').length)] = [
    type + '; charset=utf-8',
    readFileSync(path, 'utf8'),
  ]
}
if (!files['/index.html']) throw Error('Frontend build missing')
mkdirSync('dist/server', { recursive: true })
const result = await build({
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  entryPoints: [frontend + (team ? '/server/team-worker.ts' : '/server/worker.ts')],
  write: false,
  define: { __ACHIEVA_FILES__: JSON.stringify(files) },
})
writeFileSync('dist/server/index.js', result.outputFiles[0].contents)
console.log('Bundled', Object.keys(files).length, 'frontend assets with the private workspace API.')
if (!team && existsSync('.openai/hosting.json')) {
  mkdirSync('dist/.openai', { recursive: true })
  copyFileSync('.openai/hosting.json', 'dist/.openai/hosting.json')
}
