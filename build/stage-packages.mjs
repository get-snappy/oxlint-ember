// Stages dist/js/ (for the main @get-snappy/oxlint-ember package) and npm/<platform>/ (for platform packages)
// from compiled dist/<platform>/ outputs.
// usage: node build/stage-packages.mjs [--allow-partial]
import fs from 'node:fs'
import { join } from 'node:path'
import { distDir, packageDir, PLATFORMS } from './stamp.mjs'

const allowPartial = process.argv.includes('--allow-partial')
const rootPkg = JSON.parse(fs.readFileSync(join(packageDir, 'package.json'), 'utf8'))
const { version, author, repository, homepage, bugs, engines } = rootPkg

const available = Object.entries(PLATFORMS).filter(([platform]) => fs.existsSync(join(distDir(platform), 'cli.js')))
if (available.length === 0) {
  console.error('oxlint-ember: no built platforms found in dist/. Run `npm run build` first.')
  process.exit(1)
}
if (!allowPartial && available.length !== Object.keys(PLATFORMS).length) {
  const missing = Object.keys(PLATFORMS).filter((p) => !available.some(([a]) => a === p))
  console.error(
    `oxlint-ember: missing builds for ${missing.join(', ')}. Pass --allow-partial to stage only built platforms.`,
  )
  process.exit(1)
}

// 1. Copy platform-independent JS files into dist/js/ (included in the main oxlint-ember package).
const jsOut = join(packageDir, 'dist/js')
fs.rmSync(jsOut, { recursive: true, force: true })
fs.mkdirSync(jsOut, { recursive: true })
const [firstPlatform] = available[0]
const firstDist = distDir(firstPlatform)
for (const entry of fs.readdirSync(firstDist, { withFileTypes: true })) {
  if (!entry.isFile()) continue
  if (entry.name.endsWith('.node') || entry.name === 'stamp.json' || entry.name.startsWith('tsrs-lint')) continue
  fs.copyFileSync(join(firstDist, entry.name), join(jsOut, entry.name))
}
console.log(`Staged dist/js/ from ${firstPlatform}`)

// 2. Stage each platform package into npm/<pkg>/.
const npmRoot = join(packageDir, 'npm')
fs.rmSync(npmRoot, { recursive: true, force: true })

const licenseFiles = ['LICENSE', 'LICENSE-OXC', 'LICENSE-TSRS', 'THIRD-PARTY-LICENSE-OXC', 'NOTICE']
for (const file of licenseFiles) {
  if (!fs.existsSync(join(packageDir, file))) {
    console.error(`oxlint-ember: required license/notice file missing: ${file}`)
    process.exit(1)
  }
}

for (const [platform, info] of available) {
  const src = distDir(platform)
  const out = join(npmRoot, platform)
  fs.mkdirSync(out, { recursive: true })

  const bindingSrc = join(src, info.binding)
  const tsrsSrc = join(src, info.tsrsBin)
  if (!fs.existsSync(bindingSrc)) throw new Error(`missing ${bindingSrc}`)
  if (!fs.existsSync(tsrsSrc)) throw new Error(`missing ${tsrsSrc}`)

  fs.copyFileSync(bindingSrc, join(out, info.binding))
  fs.copyFileSync(tsrsSrc, join(out, info.tsrsBin))
  if (!info.tsrsBin.endsWith('.exe')) fs.chmodSync(join(out, info.tsrsBin), 0o755)

  for (const file of licenseFiles) {
    fs.copyFileSync(join(packageDir, file), join(out, file))
  }

  const pkgJson = {
    name: info.pkg,
    version,
    description: `Native oxlint and tsrs-lint binaries for oxlint-ember (${platform})`,
    license: 'MIT AND Apache-2.0',
    ...(author ? { author } : {}),
    ...(repository ? { repository } : {}),
    ...(homepage ? { homepage } : {}),
    ...(bugs ? { bugs } : {}),
    os: info.os,
    cpu: info.cpu,
    ...(info.libc ? { libc: info.libc } : {}),
    main: `./${info.binding}`,
    files: [info.binding, info.tsrsBin, ...licenseFiles, 'README.md'],
    preferUnplugged: true,
    ...(engines ? { engines } : {}),
  }
  fs.writeFileSync(join(out, 'package.json'), JSON.stringify(pkgJson, null, 2) + '\n')
  fs.writeFileSync(
    join(out, 'README.md'),
    `# ${info.pkg}\n\nPrebuilt native binaries (patched builds of \`oxc-project/oxc\`'s \`oxlint\` N-API addon and \`oxc-project/tsrs\`'s \`tsrs-lint\`) for [@get-snappy/oxlint-ember](https://www.npmjs.com/package/@get-snappy/oxlint-ember) on \`${platform}\`.\n\nThis package is installed automatically as an optional dependency of \`@get-snappy/oxlint-ember\`.\n`,
  )
  console.log(`Staged npm/${platform} (${info.pkg}@${version})`)
}

// 3. Verify root package.json optionalDependencies match version.
const optDeps = rootPkg.optionalDependencies ?? {}
for (const info of Object.values(PLATFORMS)) {
  if (optDeps[info.pkg] !== version) {
    console.error(
      `oxlint-ember: optionalDependencies["${info.pkg}"] is "${optDeps[info.pkg]}", expected "${version}". Update package.json before publishing.`,
    )
    process.exit(1)
  }
}
