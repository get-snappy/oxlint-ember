import fs from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const CONFIG_NAME = '.oxlintrc.json'

const realPath = (file) => (fs.existsSync(file) ? fs.realpathSync(file) : file)

/** Returns the config file that oxlint will use: the one that `args` names, or else the nearest above `from`. */
export function findConfig(from, args = []) {
  for (const [i, arg] of args.entries()) {
    const value = arg === '-c' || arg === '--config' ? args[i + 1] : arg.match(/^(?:-c|--config)=(.*)$/s)?.[1]
    if (value) return realPath(resolve(from, value))
  }
  for (let dir = from; ; dir = dirname(dir)) {
    if (fs.existsSync(join(dir, CONFIG_NAME))) return realPath(join(dir, CONFIG_NAME))
    if (dir === dirname(dir)) return undefined
  }
}

// Strings come first in the pattern, so that a `//` inside one is not taken for a comment.
const parse = (text) =>
  JSON.parse(text.replace(/("(?:[^"\\]|\\.)*")|\/\/.*|\/\*[^]*?\*\//g, (_, string) => string ?? ' '))

/** Returns the config with every config that it extends, so nothing in them is missed. */
function readAll(file) {
  const config = parse(fs.readFileSync(file, 'utf8'))
  return [{ file, config }, ...(config.extends ?? []).flatMap((other) => readAll(resolve(dirname(file), other)))]
}

const sections = ({ config }) => [config, ...(config.overrides ?? [])]

/** Returns the files of all the plugins that the config names. */
export function pluginFiles(configFile) {
  const files = new Map()
  for (const source of readAll(configFile)) {
    const require = createRequire(source.file)
    for (const plugin of sections(source).flatMap((section) => section.jsPlugins ?? [])) {
      const specifier = typeof plugin === 'string' ? plugin : plugin.specifier
      const isFile = specifier.startsWith('.') || isAbsolute(specifier)
      const file = isFile ? resolve(dirname(source.file), specifier) : require.resolve(specifier)
      files.set(specifier, realPath(file))
    }
  }
  return files
}

export const pluginUrl = (file) => pathToFileURL(file).href

/** Returns the names of the ember rules that the config turns on somewhere, without `ember/`. */
export function enabledEmberRules(configFile) {
  const enabled = new Set()
  for (const { rules } of readAll(configFile).flatMap(sections)) {
    for (const [rule, value] of Object.entries(rules ?? {})) {
      const severity = [value].flat()[0]
      if (rule.startsWith('ember/') && severity !== 'off' && severity !== 0) enabled.add(rule.slice('ember/'.length))
    }
  }
  return [...enabled].sort()
}
