// Entry point for `"jsPlugins": ["oxlint-ember/ember"]` in `.oxlintrc.json`.
// Loads the project-local cached bundle built by ember/build.mjs (building it on demand if needed).
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { buildEmberBundle } from './build.mjs'
import { CONFIG_NAME, findConfig } from './config.mjs'
import { bundlePaths, problemWithBundle } from './stamp.mjs'

let bundleFile = process.env.OXLINT_EMBER_BUNDLE_FILE
if (!bundleFile) {
  const configFile = findConfig(process.cwd())
  if (!configFile) throw new Error(`oxlint-ember/ember: there is no ${CONFIG_NAME} in or above ${process.cwd()}`)
  if (problemWithBundle(configFile)) {
    await buildEmberBundle(configFile, { quiet: true })
  }
  bundleFile = bundlePaths(configFile).bundleFile
} else if (!fs.existsSync(bundleFile)) {
  throw new Error(`oxlint-ember/ember: expected bundle at ${bundleFile}, but it does not exist`)
}

const mod = await import(pathToFileURL(bundleFile).href)
export default mod.default
