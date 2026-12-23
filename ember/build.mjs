// Bundles the eslint-plugin-ember rules that the oxlint config turns on into node_modules/.cache/oxlint-ember/ember.mjs.
// usage: node node_modules/oxlint-ember/ember/build.mjs [--config <oxlint config>]
// Every edit below must match the installed source exactly, so an upgrade that changes it fails here.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CONFIG_NAME, findConfig } from './config.mjs'
import { bundlePaths, emberInputs, installed, problemWithBundle, sha256, versionOf } from './stamp.mjs'

const here = import.meta.dirname

// Rules that read Glimmer nodes, which the AST oxlint gives a plugin does not have.
const ours = { 'template-no-let-reference': path.join(here, 'rules/template-no-let-reference.mjs') }

const edits = {
  // oxlint's AST has a static block in the place of a class's <template>.
  'rules/no-empty-glimmer-component-classes.js': [
    [
      "node.body.body[0].type === 'GlimmerTemplate'",
      "node.body.body[0].type === 'StaticBlock' && context.sourceCode.text.startsWith('<template', node.body.body[0].range[0])",
    ],
  ],
  // oxlint parses a file with no import or export as a script, whose top scope is the global one.
  'rules/no-ember-testing-in-module-scope.js': [
    ["scope.variableScope.type === 'module'", "['module', 'global'].includes(scope.variableScope.type)"],
  ],
  // oxlint ignores `/* global $ */` comments.
  'rules/no-global-jquery.js': [
    ['new ReferenceTracker(scope)', 'new ReferenceTracker(withGlobalComments(scope, sourceCode))'],
  ],
  'rules/no-jquery.js': [
    ['new ReferenceTracker(scope)', 'new ReferenceTracker(withGlobalComments(scope, sourceCode))'],
  ],
}

const speedUps = {
  // Without this: ten calls of path.normalize, dirname and basename for every call expression, for each of four rules.
  'utils/ember.js': [
    [
      'function isModuleByFilePath(filePath, module) {',
      `let lastFilePath;
let lastResults;
function isModuleByFilePath(filePath, module) {
  if (filePath !== lastFilePath) {
    lastFilePath = filePath;
    lastResults = new Map();
  }
  let result = lastResults.get(module);
  if (result === undefined) {
    result = computeIsModuleByFilePath(filePath, module);
    lastResults.set(module, result);
  }
  return result;
}

function computeIsModuleByFilePath(filePath, module) {`,
    ],
  ],
  // The handler reports only these names, so look before resolving variables, which needs a scope manager.
  'rules/no-array-prototype-extensions.js': [
    [
      `        const name = getName(node, true);
        const nameParts = name.split('.');
        if (
          KNOWN_NON_ARRAY_FUNCTION_CALLS`,
      `        if (!EXTENSION_METHODS.has(node.callee.property.name) && node.callee.property.name !== REPLACE_METHOD) {
          return;
        }

        const name = getName(node, true);
        const nameParts = name.split('.');
        if (
          KNOWN_NON_ARRAY_FUNCTION_CALLS`,
    ],
  ],
}

/** Builds the ember rules bundle for `configFile` if missing or out of date. */
export async function buildEmberBundle(configFile, { quiet = false } = {}) {
  const { cacheDir, bundleFile, stampFile } = bundlePaths(configFile)
  if (!problemWithBundle(configFile)) {
    if (!quiet) console.log('The bundle of ember rules is up to date.')
    return bundleFile
  }

  const inputs = emberInputs(configFile)
  const enabled = new Set(inputs.rules)

  const rolldownDir = installed('rolldown', configFile)
  const rolldownPackage = JSON.parse(fs.readFileSync(path.join(rolldownDir, 'package.json'), 'utf8'))
  const rolldownEntry =
    rolldownPackage.main ?? rolldownPackage.exports?.['.']?.import ?? rolldownPackage.exports?.['.']?.default
  const { rolldown } = await import(pathToFileURL(path.join(rolldownDir, rolldownEntry)).href)

  const lib = path.join(installed('eslint-plugin-ember', configFile), 'lib')
  const version = versionOf('eslint-plugin-ember', configFile)

  // Only the edits to rules that are turned on: a rule that is off is not in the bundle.
  const isBundled = (file) => !file.startsWith('rules/') || enabled.has(path.basename(file, '.js'))
  const plan = new Map(Object.entries({ ...edits, ...speedUps }).filter(([file]) => isBundled(file)))

  const applied = new Set()
  const ENTRY = '\0ember-entry'
  const name = (rule) => rule.replace(/\W/g, '_')
  const entry = [
    ...[...enabled].map(
      (r) => `import ${name(r)} from ${JSON.stringify(ours[r] ?? path.join(lib, 'rules', `${r}.js`))}`,
    ),
    `import { gated } from ${JSON.stringify(path.join(here, 'gated.mjs'))}`,
    `import { gates } from ${JSON.stringify(path.join(here, 'gates.mjs'))}`,
    `const rules = { ${[...enabled].map((r) => `${JSON.stringify(r)}: ${name(r)}`).join(', ')} }`,
    'for (const [name, pattern] of Object.entries(gates)) if (rules[name]) rules[name] = gated(rules[name], pattern)',
    `export default { meta: { name: 'ember', version: ${JSON.stringify(version)} }, rules }`,
  ].join('\n')

  const bundle = await rolldown({
    input: ENTRY,
    platform: 'node',
    plugins: [
      {
        name: 'edits',
        resolveId: (id) => (id === ENTRY ? id : undefined),
        load: (id) => (id === ENTRY ? entry : undefined),
        transform(code, id) {
          const file = path.relative(lib, id).replaceAll('\\', '/')
          const list = plan.get(file)
          if (!list) return
          for (const [from, to] of list) {
            if (code.split(from).length !== 2)
              throw new Error(`eslint-plugin-ember ${version}: ${file} no longer has exactly one\n${from}`)
            code = code.replace(from, () => to)
          }
          if (code.includes('withGlobalComments('))
            code = `const { withGlobalComments } = require(${JSON.stringify(path.join(here, 'global-comments.mjs'))})\n${code}`
          applied.add(file)
          return code
        },
      },
    ],
  })

  fs.mkdirSync(cacheDir, { recursive: true })
  fs.rmSync(stampFile, { force: true })
  await bundle.write({ file: bundleFile, format: 'esm', codeSplitting: false })
  for (const file of plan.keys()) if (!applied.has(file)) throw new Error(`${file} is not in the bundle`)

  // Written last: without a stamp the bundle does not count.
  const content = fs.readFileSync(bundleFile)
  fs.writeFileSync(stampFile, `${JSON.stringify({ inputs, bundle: sha256(content) }, null, 2)}\n`)
  if (!quiet) {
    console.log(`Bundled ${enabled.size} rules of eslint-plugin-ember ${version}, ${(content.length / 1024).toFixed(0)} kB`)
  }
  return bundleFile
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))
if (isMain) {
  const configFile = findConfig(process.cwd(), process.argv.slice(2))
  if (!configFile) throw new Error(`there is no ${CONFIG_NAME} in or above ${process.cwd()}`)
  await buildEmberBundle(configFile)
}
