import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import { gated } from '../ember/gated.mjs'
import { gates } from '../ember/gates.mjs'
import { withGlobalComments } from '../ember/global-comments.mjs'
import templateNoLetReference from '../ember/rules/template-no-let-reference.mjs'
import { bundlePaths, problemWithBundle } from '../ember/stamp.mjs'

const tempDirs = []
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlint-ember-utils-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('gated', () => {
  it('skips rule creation when text does not match the gate pattern', () => {
    let called = 0
    const rule = gated(
      {
        meta: { type: 'problem' },
        create() {
          called++
          return { Program() {} }
        },
      },
      /computed/,
    )

    const skipped = rule.create({ sourceCode: { text: 'export const x = 1;' } })
    assert.deepEqual(skipped, {})
    assert.equal(called, 0)

    const ran = rule.create({ sourceCode: { text: 'const x = computed("a", fn);' } })
    assert.equal(typeof ran.Program, 'function')
    assert.equal(called, 1)
  })

  it('always runs the rule when source contains unicode or hex escapes', () => {
    let called = 0
    const rule = gated(
      {
        create() {
          called++
          return { Identifier() {} }
        },
      },
      /computed/,
    )

    rule.create({ sourceCode: { text: 'const a = "\\u0063omputed";' } })
    rule.create({ sourceCode: { text: 'const b = "\\x63omputed";' } })
    assert.equal(called, 2)
  })
})

describe('gates', () => {
  it('matches relevant code and ignores template literal interpolation for jQuery rules', () => {
    assert.equal(gates['no-global-jquery'].test('const s = `${name}`;'), false)
    assert.equal(gates['no-global-jquery'].test('$(".foo")'), true)
    assert.equal(gates['no-global-jquery'].test('window.jQuery(".foo")'), true)

    assert.equal(gates['jquery-ember-run'].test('const s = `${name}`;'), false)
    assert.equal(gates['jquery-ember-run'].test('import $ from "jquery";'), true)

    assert.equal(gates['prefer-ember-test-helpers'].test('await click(".btn");'), false)
    assert.equal(gates['prefer-ember-test-helpers'].test('await find(".btn");'), true)

    assert.equal(gates['no-restricted-resolver-tests'].test('import { module } from "qunit";'), false)
    assert.equal(gates['no-restricted-resolver-tests'].test('import { setupTest } from "ember-qunit";'), true)
  })
})

describe('withGlobalComments', () => {
  it('exposes globals from block comments and ignores :off and already-defined names', () => {
    const existingRef = { identifier: { name: 'foo' } }
    const dollarRef = { identifier: { name: '$' } }
    const offRef = { identifier: { name: 'disabledGlobal' } }

    const scope = {
      set: new Map([['existing', { name: 'existing', defs: [], references: [] }]]),
      through: [existingRef, dollarRef, offRef],
    }
    const sourceCode = {
      getAllComments: () => [
        { type: 'Line', value: ' global ignoredLine' },
        { type: 'Block', value: ' global $, foo:writable, disabledGlobal:off, existing -- reason' },
      ],
    }

    const wrapped = withGlobalComments(scope, sourceCode)
    assert.notEqual(wrapped, scope)
    assert.equal(wrapped.set.has('$'), true)
    assert.deepEqual(wrapped.set.get('$').references, [dollarRef])
    assert.equal(wrapped.set.has('foo'), true)
    assert.deepEqual(wrapped.set.get('foo').references, [existingRef])
    assert.equal(wrapped.set.has('disabledGlobal'), false)
    assert.equal(wrapped.set.get('existing'), scope.set.get('existing'))
  })

  it('returns the original scope unchanged when no new globals are declared', () => {
    const scope = { set: new Map(), through: [] }
    const sourceCode = { getAllComments: () => [{ type: 'Block', value: ' just a normal comment ' }] }
    assert.equal(withGlobalComments(scope, sourceCode), scope)
  })
})

describe('template-no-let-reference rule', () => {
  it('skips files without <template> or let/var', () => {
    const res1 = templateNoLetReference.create({ sourceCode: { text: 'let x = 1;' } })
    const res2 = templateNoLetReference.create({ sourceCode: { text: 'const C = <template>hi</template>;' } })
    assert.deepEqual(res1, {})
    assert.deepEqual(res2, {})
  })

  it('reports let/var identifiers referenced inside a <template> node range', () => {
    const text = 'let count = 0;\nconst C = <template>{{count}}</template>;'
    const templateStart = text.indexOf('<template>')
    const templateEnd = text.length - 1
    const countRefStart = text.indexOf('{{count}}') + 2
    const countRefEnd = countRefStart + 5

    const reported = []
    const declId = { parent: { parent: { kind: 'let' } } }
    const refId = { range: [countRefStart, countRefEnd] }

    const listeners = templateNoLetReference.create({
      sourceCode: {
        text,
        scopeManager: {
          scopes: [
            {
              variables: [
                {
                  identifiers: [declId],
                  references: [{ identifier: refId }],
                },
              ],
            },
          ],
        },
      },
      report(arg) {
        reported.push(arg)
      },
    })

    listeners.ArrayExpression({ range: [templateStart, templateEnd] })
    listeners['Program:exit']()

    assert.equal(reported.length, 1)
    assert.equal(reported[0].node, refId)
    assert.equal(reported[0].messageId, 'no-let')
  })
})

describe('bundlePaths and problemWithBundle', () => {
  it('defaults to node_modules/.cache/oxlint-ember and respects OXLINT_EMBER_CACHE_DIR', () => {
    const root = makeTempDir()
    const configFile = path.join(root, '.oxlintrc.json')
    fs.writeFileSync(configFile, '{}')

    const prev = process.env.OXLINT_EMBER_CACHE_DIR
    try {
      delete process.env.OXLINT_EMBER_CACHE_DIR
      const defaults = bundlePaths(configFile)
      assert.equal(defaults.cacheDir, path.join(root, 'node_modules', '.cache', 'oxlint-ember'))
      assert.equal(problemWithBundle(configFile), 'the bundle of ember rules has not been built')

      const customCache = path.join(root, 'custom-cache')
      process.env.OXLINT_EMBER_CACHE_DIR = customCache
      assert.equal(bundlePaths(configFile).cacheDir, customCache)
    } finally {
      if (prev === undefined) delete process.env.OXLINT_EMBER_CACHE_DIR
      else process.env.OXLINT_EMBER_CACHE_DIR = prev
    }
  })
})
