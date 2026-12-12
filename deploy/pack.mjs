// Run after pnpm build. Only ship the browser build, the bundled Node entry and runtime data.
import { cpSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
if (!process.argv[2]) throw new Error('请指定一个尚不存在的打包目录')
const target = resolve(process.argv[2])
mkdirSync(target, { mode: 0o700 })
const { build } = createRequire(import.meta.resolve('tsx'))('esbuild')
await build({
  absWorkingDir: root, entryPoints: ['server/index.ts'], platform: 'node', target: 'node24',
  bundle: true, format: 'esm', external: ['ws'], outfile: join(target, 'server/index.mjs'),
})
for (const file of ['dist', 'public/campus_topology.json', 'node_modules/ws',
  'deploy/jinghu.service', 'deploy/jinghu.nginx.in', 'deploy/jinghu-cert-refresh.service',
  'deploy/jinghu-cert-refresh.timer', 'deploy/check-certificate.sh']) {
  cpSync(join(root, file), join(target, file), { recursive: true, dereference: true })
}
console.log('已生成镜湖校园部署包', target)
