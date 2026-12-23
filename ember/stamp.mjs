import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { enabledEmberRules } from './config.mjs'

export const emberDir = dirname(fileURLToPath(import.meta.url))
export const pluginEntryFile = join(emberDir, 'plugin.mjs')

export const sha256 = (content) => createHash('sha256').update(content).digest('hex')

function listFiles(dir) {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== '.DS_Store')
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
}

/** Returns the cache paths for the bundled ember rules for a given config file. */
export function bundlePaths(configFile) {
  const cacheDir =
    process.env.OXLINT_EMBER_CACHE_DIR || join(dirname(configFile), 'node_modules', '.cache', 'oxlint-ember')
  return {
    cacheDir,
    bundleFile: join(cacheDir, 'ember.mjs'),
    stampFile: join(cacheDir, 'stamp.json'),
  }
}

/** Returns the installed directory of a package resolved from the consumer's config location. */
export function installed(name, configFile) {
  const fromFile = configFile ?? join(process.cwd(), 'package.json')
  const require = createRequire(fromFile)
  try {
    return fs.realpathSync(dirname(require.resolve(`${name}/package.json`)))
  } catch {}
  try {
    let dir = dirname(require.resolve(name))
    for (; ; dir = dirname(dir)) {
      const pkgPath = join(dir, 'package.json')
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
        if (pkg.name === name) return fs.realpathSync(dir)
      }
      if (dir === dirname(dir)) break
    }
  } catch {}
  for (let dir = dirname(fromFile); ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name)
    if (fs.existsSync(join(candidate, 'package.json'))) return fs.realpathSync(candidate)
    if (dir === dirname(dir)) break
  }
  throw new Error(`${name} is not installed. Add it to your project's devDependencies.`)
}

export const versionOf = (name, configFile) =>
  JSON.parse(fs.readFileSync(join(installed(name, configFile), 'package.json'), 'utf8')).version

/** Everything that decides what is in the bundle. The Rust build is not among it, nor the bundle among its inputs. */
export function emberInputs(configFile) {
  return {
    'eslint-plugin-ember': versionOf('eslint-plugin-ember', configFile),
    rolldown: versionOf('rolldown', configFile),
    source: sha256(
      listFiles(emberDir)
        .map((f) => `${relative(emberDir, f).replaceAll('\\', '/')} ${sha256(fs.readFileSync(f))}\n`)
        .join(''),
    ),
    rules: enabledEmberRules(configFile),
  }
}

/** Returns why the bundle cannot be used with this config, or undefined if it is complete and current. */
export function problemWithBundle(configFile) {
  const { bundleFile, stampFile } = bundlePaths(configFile)
  let stamp
  let bundle
  try {
    stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8'))
    bundle = fs.readFileSync(bundleFile)
  } catch {
    return 'the bundle of ember rules has not been built'
  }
  if (stamp.bundle !== sha256(bundle)) return 'the bundle of ember rules is damaged'
  const inputs = emberInputs(configFile)
  const changed = Object.keys(inputs).filter((key) => JSON.stringify(inputs[key]) !== JSON.stringify(stamp.inputs[key]))
  if (changed.length) return `the bundle of ember rules is out of date (changed: ${changed.join(', ')})`
}
