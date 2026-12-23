#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildEmberBundle } from '../ember/build.mjs'
import { CONFIG_NAME, findConfig, pluginFiles, pluginUrl } from '../ember/config.mjs'
import { bundlePaths, pluginEntryFile, problemWithBundle } from '../ember/stamp.mjs'
import { isMusl, PLATFORMS } from '../lib/platforms.mjs'

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const platform = `${process.platform}-${process.arch}`
const command = (script, ...rest) => ['node', relative(process.cwd(), join(packageDir, script)), ...rest].join(' ')

function refuse(problem, fix) {
  console.error(`oxlint-ember cannot lint: ${problem}.${fix ? `\n\nTo fix it, run:\n\n  ${fix}\n` : ''}`)
  process.exit(1)
}

const platformInfo = PLATFORMS[platform]
if (!platformInfo) {
  refuse(`there is no build for ${platform}, only for ${Object.keys(PLATFORMS).join(', ')}`)
}
if (process.platform === 'linux' && isMusl()) {
  refuse(`Linux musl is not supported, only glibc builds (${Object.keys(PLATFORMS).join(', ')})`)
}

/**
 * Resolves the oxlint JS CLI, native binding path (if external), and tsrs-lint binary path.
 * Uses the local source build in dist/<platform>/ when running inside a source checkout,
 * or the installed optionalDependency package (oxlint-ember-<platform>) when installed from npm.
 */
async function resolveRuntime() {
  const isSourceCheckout = fs.existsSync(join(packageDir, 'build/pins.json'))
  if (isSourceCheckout) {
    const { distDir, problemWithBuild } = await import('../build/stamp.mjs')
    const buildProblem = problemWithBuild(platform)
    if (buildProblem) refuse(`${buildProblem} (${platform})`, command('build/build.mjs', platform))
    const dist = distDir(platform)
    return {
      cli: join(dist, 'cli.js'),
      nativeBinding: null,
      tsrsLint: join(dist, platformInfo.tsrsBin),
    }
  }

  const require = createRequire(import.meta.url)
  let pkgDir
  try {
    pkgDir = dirname(require.resolve(`${platformInfo.pkg}/package.json`))
  } catch {
    refuse(
      `the platform package "${platformInfo.pkg}" is not installed. Make sure optional dependencies are enabled (do not use --no-optional) and reinstall oxlint-ember`,
    )
  }

  const cli = join(packageDir, 'dist/js/cli.js')
  const nativeBinding = join(pkgDir, platformInfo.binding)
  const tsrsLint = join(pkgDir, platformInfo.tsrsBin)
  for (const [label, file] of [
    ['oxlint CLI', cli],
    ['oxlint native binding', nativeBinding],
    ['tsrs-lint binary', tsrsLint],
  ]) {
    if (!fs.existsSync(file)) refuse(`${label} is missing at ${file}`)
  }
  return { cli, nativeBinding, tsrsLint }
}

const runtime = await resolveRuntime()

// These print something and exit, or, for the language server, load plugins later. All other runs lint.
const LINTS_NOTHING = ['--help', '-h', '--version', '-V', '--rules', '--init', '--print-config', '--lsp']
if (!args.some((arg) => LINTS_NOTHING.includes(arg))) await requirePlugins()

/** Makes the run fail unless Node has loaded every plugin that the config names by the time it ends. */
async function requirePlugins() {
  const configFile = findConfig(process.cwd(), args)
  // Without a config, oxlint would lint with its default rules and no plugins, and could pass.
  if (!configFile) refuse(`there is no ${CONFIG_NAME} in or above ${process.cwd()}`)

  let plugins
  try {
    plugins = pluginFiles(configFile)
    const { bundleFile } = bundlePaths(configFile)
    const realPluginEntry = fs.realpathSync(pluginEntryFile)
    const usesEmberPlugin = [...plugins.values()].some((file) => file === realPluginEntry || file === bundleFile)
    if (usesEmberPlugin) {
      if (problemWithBundle(configFile)) {
        await buildEmberBundle(configFile, { quiet: true })
      }
      process.env.OXLINT_EMBER_BUNDLE_FILE = bundleFile
    }
  } catch (error) {
    refuse(error.message)
  }

  const loaded = new Set()
  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context)
      loaded.add(url.replace(/[?#].*$/, ''))
      return result
    },
  })
  process.on('exit', () => {
    const missing = [...plugins].filter(([, file]) => !loaded.has(pluginUrl(file)))
    if (missing.length === 0) return
    console.error(
      `oxlint-ember: these plugins did not load, so their rules did not run: ${missing.map(([name]) => name).join(', ')}`,
    )
    process.exitCode = 1
  })
}

// Set even if the caller has a value, so that a different type-aware linter can never be used unnoticed.
process.env.OXLINT_TSGOLINT_PATH = runtime.tsrsLint
if (runtime.nativeBinding) {
  process.env.NAPI_RS_NATIVE_LIBRARY_PATH = runtime.nativeBinding
} else {
  delete process.env.NAPI_RS_NATIVE_LIBRARY_PATH
}

const FIX_FLAGS = ['--fix', '--fix-suggestions', '--fix-dangerously']
if (args.some((arg) => FIX_FLAGS.includes(arg))) fixUntilStable()

/**
 * Oxlint applies fixes once, so where two fixes overlap it leaves one for the next run, and can leave code half
 * changed. ESLint repeats up to 10 times. Do the same here: these runs only fix, and the run below reports.
 */
function fixUntilStable() {
  const run = (list, options) => spawnSync(process.execPath, [runtime.cli, ...list], { maxBuffer: 1 << 28, ...options })
  const listed = run([...args.filter((arg) => !FIX_FLAGS.includes(arg)), '--debug=files'], { encoding: 'utf8' })
  const files = (listed.stdout ?? '').split('\n').filter((file) => file && fs.existsSync(file))
  const modified = () => files.map((file) => fs.statSync(file, { bigint: true }).mtimeNs).join()

  let before = modified()
  for (let pass = 1; pass < 10; pass++) {
    const { error, signal } = run(args, { stdio: 'ignore' })
    const after = modified()
    if (error || signal || after === before) return
    before = after
  }
}

await import(pathToFileURL(runtime.cli).href)
