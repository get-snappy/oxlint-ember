import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { listFiles, packageDir } from '../build/stamp.mjs'
import { patchBindings } from '../scripts/stage-packages.mjs'
import { PLATFORMS } from '../lib/platforms.mjs'

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))

describe('package metadata and platform matrix', () => {
  it('is configured for public npm publishing', () => {
    assert.equal(rootPkg.name, '@get-snappy/oxlint-ember')
    assert.notEqual(rootPkg.private, true)
    assert.equal(rootPkg.license, 'MIT')
    assert.equal(rootPkg.bin['oxlint-ember'], './bin/oxlint.js')
    assert.equal(rootPkg.exports['./ember'], './ember/plugin.mjs')
    assert.equal(rootPkg.exports['./ember/build'], './ember/build.mjs')
  })

  it('includes every platform package in optionalDependencies with matching version', () => {
    const expectedPlatforms = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64', 'win32-x64']
    assert.deepEqual(Object.keys(PLATFORMS).sort(), expectedPlatforms.sort())

    for (const [key, info] of Object.entries(PLATFORMS)) {
      assert.ok(info.pkg.startsWith('@get-snappy/oxlint-ember-'), `${key} pkg name`)
      assert.equal(rootPkg.optionalDependencies[info.pkg], rootPkg.version, `${info.pkg} version mismatch`)
      assert.ok(Array.isArray(info.os) && info.os.length > 0)
      assert.ok(Array.isArray(info.cpu) && info.cpu.length > 0)
      assert.ok(info.target && info.library && info.binding && info.tsrsBin)
    }
  })

  it('includes all required license and notice files on disk', () => {
    for (const file of ['LICENSE', 'LICENSE-OXC', 'LICENSE-TSRS', 'THIRD-PARTY-LICENSE-OXC', 'NOTICE', 'README.md']) {
      assert.ok(fs.existsSync(path.join(rootDir, file)), `missing ${file}`)
      assert.ok(fs.statSync(path.join(rootDir, file)).size > 0, `empty ${file}`)
    }
  })

  it('has valid pins.json and non-empty patch sets', () => {
    const pins = JSON.parse(fs.readFileSync(path.join(packageDir, 'build/pins.json'), 'utf8'))
    assert.match(pins.rust, /^\d+\.\d+\.\d+$/)
    for (const name of ['oxc', 'tsrs']) {
      assert.match(pins[name].base, /^[0-9a-f]{40}$/)
      assert.match(pins[name].ourHead, /^[0-9a-f]{40}$/)
      assert.match(pins[name].tree, /^[0-9a-f]{40}$/)
      const patches = listFiles(path.join(packageDir, 'build/patches', name))
      assert.ok(patches.length > 0, `expected patches for ${name}`)
    }
  })
})

describe('patchBindings', () => {
  const tail = `const { lint } = nativeBinding;\n//#endregion\nexport { lint as i };\n`

  it('replaces the generated napi-rs loader with direct platform package loading and preserves exports', () => {
    const input = `let nativeBinding = null;\nfunction requireNative() {}\n${tail}`
    const output = patchBindings(input)
    assert.ok(output.includes("import { isMusl, PLATFORMS } from '../../lib/platforms.mjs'"))
    assert.ok(output.includes('const nativeBinding = require(platformInfo.pkg)'))
    assert.ok(output.endsWith(tail))
    assert.ok(!output.includes('NAPI_RS_NATIVE_LIBRARY_PATH'))
  })

  it('throws if the nativeBinding destructuring line is missing or duplicated', () => {
    assert.throws(() => patchBindings('let nativeBinding = null;\n'), /expected .* exactly once.*found 0/)
    assert.throws(() => patchBindings(`${tail}${tail}`), /expected .* exactly once.*found 2/)
  })
})
