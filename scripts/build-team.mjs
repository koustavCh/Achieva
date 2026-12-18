import './build-achieva.mjs'
import { copyFileSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
if (
  !readFileSync('dist/server/index.js', 'utf8').includes('/api/team/activate') ||
  !readFileSync('dist/server/index.js', 'utf8').includes('TEAM_MEMBERS')
)
  throw Error('Expected team authentication in the Pages build')
const out = 'dist/team'
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
copyFileSync('dist/server/index.js', out + '/_worker.js')
// Pages must route every asset request through the authentication-aware Worker.
writeFileSync(out + '/_routes.json', JSON.stringify({ version: 1, include: ['/*'], exclude: [] }))
writeFileSync(out + '/index.html', '<!doctype html><title>Achieva</title>Service unavailable.')
