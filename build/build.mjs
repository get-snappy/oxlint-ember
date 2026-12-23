// Builds oxlint and tsrs-lint from the pinned upstream commits plus patches/, into dist/<platform>/.
// usage: node build/build.mjs [platform] [--force] [--verify-patches]
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { delimiter, join } from 'node:path'
import { distDir, inputsHash, listFiles, packageDir, PLATFORMS, problemWithBuild } from './stamp.mjs'

// Ubuntu 22.04 has glibc 2.35; keeping <= 2.35 ensures broad Linux compatibility.
const MAX_GLIBC = [2, 35]

const args = process.argv.slice(2)
const force = args.includes('--force')
const verifyOnly = args.includes('--verify-patches')
const host = `${process.platform}-${process.arch}`
const platform = args.find((arg) => !arg.startsWith('--')) ?? host
const inContainer = process.env.OXLINT_EMBER_CONTAINER === '1'
const workDir = process.env.OXLINT_EMBER_WORK_DIR ?? join(packageDir, '.work')
const jobs = process.env.JOBS

function fail(message) {
  console.error(`oxlint-ember: ${message}`)
  process.exit(1)
}
function run(command, commandArgs, { env, ...options } = {}) {
  console.log(`$ ${command} ${commandArgs.join(' ')}`)
  execFileSync(command, commandArgs, {
    stdio: 'inherit',
    shell: process.platform === 'win32' && command.endsWith('.cmd'),
    env: { ...process.env, ...env },
    ...options,
  })
}
const read = (command, commandArgs, options) =>
  execFileSync(command, commandArgs, { encoding: 'utf8', ...options }).trim()

if (!verifyOnly) {
  if (!PLATFORMS[platform]) fail(`cannot build for ${platform}. Supported: ${Object.keys(PLATFORMS).join(', ')}.`)
  if (!force && !problemWithBuild(platform)) {
    console.log(`oxlint-ember for ${platform} is up to date.`)
    process.exit(0)
  }
  if (platform === 'linux-x64' && host !== 'linux-x64' && !inContainer) {
    run(join(packageDir, 'build/linux.sh'), [])
    process.exit(0)
  }
  if (platform.startsWith('darwin-') && !host.startsWith('darwin-'))
    fail(`${platform} can only be built on macOS.`)
  if (platform === 'linux-arm64' && host !== 'linux-arm64')
    fail('linux-arm64 can only be built on a linux-arm64 host.')
  if (platform === 'win32-x64' && host !== 'win32-x64')
    fail('win32-x64 can only be built on a win32-x64 host.')
}

const { target, library, binding, tsrsBin } = PLATFORMS[platform] ?? PLATFORMS['darwin-arm64']
const pins = JSON.parse(fs.readFileSync(join(packageDir, 'build/pins.json'), 'utf8'))
const inputs = inputsHash()
const started = Date.now()
const seconds = {}
function timed(name, work) {
  const start = Date.now()
  console.log(`--- ${name}`)
  const result = work()
  seconds[name] = Math.round((Date.now() - start) / 1000)
  return result
}

function fetchSource(name) {
  const { url, base, tree } = pins[name]
  const dir = join(workDir, 'src', name)
  const git = (...gitArgs) =>
    run('git', ['-c', 'advice.detachedHead=false', '-c', 'core.autocrlf=false', ...gitArgs], { cwd: dir })
  if (!fs.existsSync(join(dir, '.git'))) {
    fs.mkdirSync(dir, { recursive: true })
    git('init', '--quiet')
  }
  git('fetch', '--quiet', '--depth', '1', '--no-tags', url, base)
  git('checkout', '--quiet', '--force', '--detach', base)
  git('clean', '--quiet', '-fd')
  const patches = listFiles(join(packageDir, 'build/patches', name))
  if (patches.length === 0) fail(`there are no patches for ${name}`)
  git('apply', '--index', '--whitespace=nowarn', ...patches)
  const patched = read('git', ['write-tree'], { cwd: dir })
  if (patched !== tree)
    fail(`the patched ${name} source is tree ${patched}, but pins.json expects ${tree}. Run update-patches.mjs again.`)
  const channel = fs.readFileSync(join(dir, 'rust-toolchain.toml'), 'utf8').match(/^channel = "(.+)"/m)?.[1]
  if (channel !== pins.rust) fail(`${name} needs Rust ${channel}, but pins.json has ${pins.rust}`)
  return dir
}

const { oxc, tsrs } = timed('fetch and patch', () => ({ oxc: fetchSource('oxc'), tsrs: fetchSource('tsrs') }))

if (verifyOnly) {
  console.log('All patches applied cleanly and matched pins.json.')
  process.exit(0)
}

timed('install Rust', () =>
  run('rustup', ['toolchain', 'install', pins.rust, '--profile', 'minimal', '--target', target, '--no-self-update']),
)

// The memory allocator that both linters use is built with CMake, which macOS does not have.
function findCmake() {
  if (spawnSync('cmake', ['--version']).status === 0) return 'cmake'
  if (process.platform !== 'darwin') fail('cmake is needed and was not found')
  const { url, sha256 } = pins.cmake
  const dir = join(workDir, `cmake-${sha256.slice(0, 12)}`)
  const cmake = join(dir, 'CMake.app/Contents/bin/cmake')
  if (fs.existsSync(cmake)) return cmake
  const archive = join(workDir, 'cmake.tar.gz')
  const unpacked = `${dir}.partial`
  run('curl', ['--fail', '--silent', '--show-error', '--location', '--output', archive, url])
  const actual = createHash('sha256').update(fs.readFileSync(archive)).digest('hex')
  if (actual !== sha256) fail(`the CMake download has checksum ${actual}, but pins.json expects ${sha256}`)
  fs.rmSync(unpacked, { recursive: true, force: true })
  fs.mkdirSync(unpacked)
  run('tar', ['-xzf', archive, '-C', unpacked, '--strip-components', '1'])
  fs.renameSync(unpacked, dir)
  fs.rmSync(archive)
  return cmake
}
const cmake = timed('find CMake', findCmake)

function cargo(cwd, name, cargoArgs) {
  const targetDir = join(workDir, 'target', name)
  run('cargo', [...cargoArgs, '--release', '--locked', '--target', target, ...(jobs ? ['--jobs', jobs] : [])], {
    cwd,
    env: { RUSTUP_TOOLCHAIN: pins.rust, CMAKE: cmake, CARGO_TARGET_DIR: targetDir },
  })
  return join(targetDir, target, 'release')
}
const tsrsOut = timed('compile tsrs-lint', () =>
  cargo(tsrs, 'tsrs', ['build', '-p', 'tsrs_lint', '--bin', 'tsrs-lint']),
)
// Cargo leaves link-time optimisation out here, because the crate is also a plain `lib`. Upstream's library is built the
// same way, and forcing it on added two minutes to the build without making a lint run measurably faster.
const oxcOut = timed('compile oxlint', () =>
  cargo(oxc, 'oxc', ['build', '-p', 'oxlint', '--lib', '--features', 'allocator']),
)

if (platform === 'linux-x64' || platform === 'linux-arm64') {
  const objdump =
    host === platform ? 'objdump' : platform === 'linux-x64' ? 'x86_64-linux-gnu-objdump' : 'aarch64-linux-gnu-objdump'
  for (const file of [join(tsrsOut, tsrsBin), join(oxcOut, library)]) {
    const symbols = read(objdump, ['-T', file], { maxBuffer: 1 << 28 })
    const versions = [...symbols.matchAll(/GLIBC_(\d+)\.(\d+)/g)].map(([, major, minor]) => [
      Number(major),
      Number(minor),
    ])
    if (versions.length === 0) fail(`cannot tell which glibc ${file} needs`)
    const [major, minor] = versions.sort((a, b) => b[0] - a[0] || b[1] - a[1])[0]
    if (major > MAX_GLIBC[0] || (major === MAX_GLIBC[0] && minor > MAX_GLIBC[1]))
      fail(`${file} needs glibc ${major}.${minor}, newer than supported ${MAX_GLIBC.join('.')}`)
    console.log(`${file} needs glibc ${major}.${minor}`)
  }
}

timed('build JavaScript', () => {
  const { packageManager } = JSON.parse(fs.readFileSync(join(oxc, 'package.json'), 'utf8'))
  const version = packageManager.match(/^pnpm@([\d.]+)/)[1]
  const toolDir = join(workDir, `pnpm-${version}`)
  const pnpmMjs = join(toolDir, 'node_modules/pnpm/bin/pnpm.mjs')
  const shimDir = join(toolDir, 'bin')
  const shim = join(shimDir, process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm')
  // oxc's own scripts start `pnpm` again, so its pinned version must come first on PATH.
  if (!fs.existsSync(shim)) {
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
    run(npmCmd, [
      'install',
      '--silent',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      '--prefix',
      toolDir,
      `pnpm@${version}`,
    ])
    fs.mkdirSync(shimDir, { recursive: true })
    if (process.platform === 'win32') {
      fs.writeFileSync(shim, `@echo off\r\n"${process.execPath}" "${pnpmMjs}" %*\r\n`)
    } else {
      fs.writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${pnpmMjs}" "$@"\n`, { mode: 0o755 })
    }
  }
  const env = { PATH: shimDir + delimiter + process.env.PATH, CI: 'true' }
  fs.rmSync(join(oxc, 'apps/oxlint/dist'), { recursive: true, force: true })
  run(process.execPath, [pnpmMjs, 'install', '--frozen-lockfile', '--ignore-scripts', '--filter', 'oxlint-app...'], {
    cwd: oxc,
    env,
  })
  run(process.execPath, [pnpmMjs, 'run', 'build-js'], { cwd: join(oxc, 'apps/oxlint'), env })
})

const out = distDir(platform)
fs.mkdirSync(out, { recursive: true })
// `out` can be a Docker mount point, which cannot itself be removed.
for (const entry of fs.readdirSync(out)) fs.rmSync(join(out, entry), { recursive: true })
fs.cpSync(join(oxc, 'apps/oxlint/dist'), out, { recursive: true, filter: (file) => !file.endsWith('.node') })
fs.copyFileSync(join(oxcOut, library), join(out, binding))
fs.copyFileSync(join(tsrsOut, tsrsBin), join(out, tsrsBin))
if (process.platform !== 'win32') fs.chmodSync(join(out, tsrsBin), 0o755)

// If our library failed to load, the generated loader would try upstream's public packages, which lack our patches.
let rewrites = 0
for (const file of listFiles(out).filter((name) => name.endsWith('.js'))) {
  const source = fs.readFileSync(file, 'utf8')
  const rewritten = source.replaceAll('@oxlint/binding-', () => (rewrites++, 'oxlint-ember-has-no-fallback-'))
  if (rewritten !== source) fs.writeFileSync(file, rewritten)
}
if (rewrites === 0) fail("oxlint's loader has changed: check which packages it falls back to")

if (inputsHash() !== inputs) fail('the build inputs changed during the build. Run it again.')
const files = Object.fromEntries(
  listFiles(out).map((file) => [file.slice(out.length + 1).replaceAll('\\', '/'), fs.statSync(file).size]),
)
const { base: oxcBase, ourHead: oxcHead } = pins.oxc
const { base: tsrsBase, ourHead: tsrsHead } = pins.tsrs
seconds.total = Math.round((Date.now() - started) / 1000)
// Written last: without a stamp the build does not count.
fs.writeFileSync(
  join(out, 'stamp.json'),
  JSON.stringify(
    {
      inputs,
      platform,
      oxc: { base: oxcBase, ourHead: oxcHead },
      tsrs: { base: tsrsBase, ourHead: tsrsHead },
      seconds,
      files,
    },
    null,
    2,
  ) + '\n',
)
console.log(`Built oxlint-ember for ${platform} in ${seconds.total}s: ${JSON.stringify(seconds)}`)
