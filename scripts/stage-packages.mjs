// Stages dist/js/ (for the main @get-snappy/oxlint-ember package) and npm/<platform>/ (for platform packages)
// from compiled dist/<platform>/ outputs.
// usage: node scripts/stage-packages.mjs [--allow-partial]
import fs from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { distDir, packageDir, PLATFORMS } from '../build/stamp.mjs'

const EXPORTS_RE = /^const \{[^}]+\} = nativeBinding;$/gm

const PLATFORM_BINDINGS_LOADER = `import { createRequire } from 'node:module'
import { isMusl, PLATFORMS } from '../../lib/platforms.mjs'

const platform = \`\${process.platform}-\${process.arch}\`
const platformInfo = PLATFORMS[platform]
if (!platformInfo) {
  throw new Error(\`oxlint-ember: unsupported platform \${platform}\`)
}
if (process.platform === 'linux' && isMusl()) {
  throw new Error(\`oxlint-ember: Linux musl is not supported (\${platform})\`)
}
const require = createRequire(import.meta.url)
const nativeBinding = require(platformInfo.pkg)
`

/**
 * Replaces napi-rs's generated loader in dist/js/bindings.js with a direct require() of the
 * installed @get-snappy/oxlint-ember-<platform> package, preserving the generated export tail.
 * Avoids NAPI_RS_NATIVE_LIBRARY_PATH, which is global and would leak into child napi-rs packages
 * (such as tsrs-lint -> ember-content-mapper -> oxc-parser).
 */
export function patchBindings(content) {
  const matches = [...content.matchAll(EXPORTS_RE)]
  if (matches.length !== 1) {
    throw new Error(
      `oxlint-ember: expected "const { ... } = nativeBinding;" exactly once in bindings.js, found ${matches.length}`,
    )
  }
  return PLATFORM_BINDINGS_LOADER + content.slice(matches[0].index)
}

export function stageJsFiles(srcDir, outDir) {
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })
  let patchedBindings = false
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    if (entry.name.endsWith('.node') || entry.name === 'stamp.json' || entry.name.startsWith('tsrs-lint')) continue
    const src = join(srcDir, entry.name)
    const dst = join(outDir, entry.name)
    if (entry.name === 'bindings.js') {
      fs.writeFileSync(dst, patchBindings(fs.readFileSync(src, 'utf8')))
      patchedBindings = true
    } else {
      fs.copyFileSync(src, dst)
    }
  }
  if (!patchedBindings) {
    throw new Error(`oxlint-ember: expected bindings.js in ${srcDir}`)
  }
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url

if (isMain) {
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
  const [firstPlatform] = available[0]
  stageJsFiles(distDir(firstPlatform), jsOut)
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
}
