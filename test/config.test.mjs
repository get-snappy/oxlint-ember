import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { enabledEmberRules, findConfig, pluginFiles, pluginUrl } from '../ember/config.mjs'

const tempDirs = []
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlint-ember-config-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('findConfig', () => {
  it('finds .oxlintrc.json in current or ancestor directory', () => {
    const root = makeTempDir()
    const nested = path.join(root, 'app', 'components')
    fs.mkdirSync(nested, { recursive: true })
    const configPath = path.join(root, '.oxlintrc.json')
    fs.writeFileSync(configPath, '{}')

    assert.equal(findConfig(root), fs.realpathSync(configPath))
    assert.equal(findConfig(nested), fs.realpathSync(configPath))
  })

  it('respects -c, --config, -c=, and --config= CLI flags', () => {
    const root = makeTempDir()
    const custom = path.join(root, 'custom.json')
    fs.writeFileSync(custom, '{}')
    const expected = fs.realpathSync(custom)

    assert.equal(findConfig(root, ['-c', 'custom.json']), expected)
    assert.equal(findConfig(root, ['--config', 'custom.json']), expected)
    assert.equal(findConfig(root, ['-c=custom.json']), expected)
    assert.equal(findConfig(root, ['--config=custom.json']), expected)
  })

  it('returns undefined when no config exists', () => {
    const root = makeTempDir()
    assert.equal(findConfig(root), undefined)
  })
})

describe('enabledEmberRules', () => {
  it('extracts enabled ember rules from JSONC configs, extends, and overrides', () => {
    const root = makeTempDir()
    const base = path.join(root, 'base.json')
    const main = path.join(root, '.oxlintrc.json')

    fs.writeFileSync(
      base,
      `{
        // base comment with url "https://example.com//path"
        "rules": {
          "ember/no-jquery": "error",
          "ember/no-classic-classes": 0,
          "no-unused-vars": "error"
        }
      }`,
    )
    fs.writeFileSync(
      main,
      `{
        /* block comment */
        "extends": ["./base.json"],
        "rules": {
          "ember/no-empty-glimmer-component-classes": ["warn", { "allow": "https://example.com/*test*/" }],
          "ember/no-actions-hash": "off",
          "ember/template-no-let-reference": 2
        },
        "overrides": [
          {
            "files": ["tests/**/*.gts"],
            "rules": {
              "ember/prefer-ember-test-helpers": 1
            }
          }
        ]
      }`,
    )

    assert.deepEqual(enabledEmberRules(main), [
      'no-empty-glimmer-component-classes',
      'no-jquery',
      'prefer-ember-test-helpers',
      'template-no-let-reference',
    ])
  })
})

describe('pluginFiles', () => {
  it('resolves relative, absolute, and object-form jsPlugins across extends and overrides', () => {
    const root = makeTempDir()
    const pluginA = path.join(root, 'plugin-a.mjs')
    const pluginB = path.join(root, 'plugin-b.mjs')
    fs.writeFileSync(pluginA, 'export default {}')
    fs.writeFileSync(pluginB, 'export default {}')

    const main = path.join(root, '.oxlintrc.json')
    fs.writeFileSync(
      main,
      JSON.stringify({
        jsPlugins: ['./plugin-a.mjs'],
        overrides: [
          {
            files: ['**/*.gts'],
            jsPlugins: [{ name: 'custom', specifier: pluginB }],
          },
        ],
      }),
    )

    const resolved = pluginFiles(main)
    assert.equal(resolved.get('./plugin-a.mjs'), fs.realpathSync(pluginA))
    assert.equal(resolved.get(pluginB), fs.realpathSync(pluginB))
    assert.ok(pluginUrl(resolved.get('./plugin-a.mjs')).startsWith('file://'))
  })
})
