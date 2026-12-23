import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { distDir, problemWithBuild } from '../build/stamp.mjs'
import { stageJsFiles } from '../scripts/stage-packages.mjs'
import { PLATFORMS } from '../lib/platforms.mjs'

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const fixturesDir = path.join(rootDir, 'test', 'fixtures')
const platform = `${process.platform}-${process.arch}`
const platformInfo = PLATFORMS[platform]
const builtDist = platformInfo ? distDir(platform) : null
const hasBuiltBinary = Boolean(builtDist && fs.existsSync(path.join(builtDist, 'cli.js')))

/**
 * Sets up a temporary project directory with an installed-npm layout:
 *   node_modules/oxlint-ember/{package.json, bin/, ember/, lib/, dist/js/}
 *   node_modules/oxlint-ember-<platform>/{package.json, <binding>, <tsrsBin>}
 */
function createInstalledEnv({ includePlatformPkg = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlint-ember-cli-test-'))
  const mainPkgDir = path.join(dir, 'node_modules', '@get-snappy', 'oxlint-ember')
  fs.mkdirSync(path.join(mainPkgDir, 'dist', 'js'), { recursive: true })

  fs.copyFileSync(path.join(rootDir, 'package.json'), path.join(mainPkgDir, 'package.json'))
  fs.cpSync(path.join(rootDir, 'bin'), path.join(mainPkgDir, 'bin'), { recursive: true })
  fs.cpSync(path.join(rootDir, 'ember'), path.join(mainPkgDir, 'ember'), { recursive: true })
  fs.cpSync(path.join(rootDir, 'lib'), path.join(mainPkgDir, 'lib'), { recursive: true })

  stageJsFiles(builtDist, path.join(mainPkgDir, 'dist', 'js'))

  if (includePlatformPkg) {
    const platPkgDir = path.join(dir, 'node_modules', platformInfo.pkg)
    fs.mkdirSync(platPkgDir, { recursive: true })
    fs.writeFileSync(
      path.join(platPkgDir, 'package.json'),
      JSON.stringify({ name: platformInfo.pkg, version: '0.1.0', main: `./${platformInfo.binding}` }),
    )
    fs.symlinkSync(path.join(builtDist, platformInfo.binding), path.join(platPkgDir, platformInfo.binding))
    fs.symlinkSync(path.join(builtDist, platformInfo.tsrsBin), path.join(platPkgDir, platformInfo.tsrsBin))
  }

  const cliPath = path.join(mainPkgDir, 'bin', 'oxlint.js')
  const run = (args, cwd = dir) =>
    spawnSync(process.execPath, [cliPath, ...args], {
      cwd,
      encoding: 'utf8',
    })

  return { dir, cliPath, run }
}

describe('oxlint-ember CLI (E2E)', { skip: !hasBuiltBinary && `no built binary in dist/${platform}` }, () => {
  let env

  before(() => {
    env = createInstalledEnv()
  })

  after(() => {
    if (env) fs.rmSync(env.dir, { recursive: true, force: true })
  })

  it('prints version and help without requiring .oxlintrc.json', () => {
    const version = env.run(['--version'])
    assert.equal(version.status, 0, version.stderr)
    assert.match(version.stdout, /Version:\s+\d+\.\d+\.\d+/)

    const help = env.run(['--help'])
    assert.equal(help.status, 0, help.stderr)
    assert.match(help.stdout, /oxlint/i)
  })

  it('refuses to lint when no .oxlintrc.json exists', () => {
    const project = path.join(env.dir, 'no-config')
    fs.mkdirSync(project, { recursive: true })
    fs.writeFileSync(path.join(project, 'index.js'), 'export const x = 1;\n')

    const res = env.run(['index.js'], project)
    assert.notEqual(res.status, 0)
    assert.match(res.stderr, /there is no \.oxlintrc\.json/)
  })

  it('refuses with a helpful message when the optional platform package is missing', () => {
    const broken = createInstalledEnv({ includePlatformPkg: false })
    try {
      const res = broken.run(['--version'])
      assert.notEqual(res.status, 0)
      assert.match(res.stderr, new RegExp(platformInfo.pkg))
      assert.match(res.stderr, /optional dependencies/i)
    } finally {
      fs.rmSync(broken.dir, { recursive: true, force: true })
    }
  })

  it('lints .gts files: catches unused vars while recognizing template references', () => {
    const res = env.run(['greeting.gts'], path.join(fixturesDir, 'gts-basic'))
    assert.notEqual(res.status, 0)
    assert.match(res.stdout, /Variable 'unusedVar'/)
    assert.doesNotMatch(res.stdout, /Variable 'usedInTemplate'/)
    assert.match(res.stdout, /1 error/)
  })

  it('lints .gts class components: tracks private members used via this.foo in <template>', () => {
    const res = env.run(['counter.gts'], path.join(fixturesDir, 'gts-private'))
    assert.notEqual(res.status, 0)
    assert.match(res.stdout, /neverUsed/)
    assert.doesNotMatch(res.stdout, /'count'/)
  })

  it('lints .gjs files and respects eslint-disable-next-line directives', () => {
    const res = env.run(['badge.gjs'], path.join(fixturesDir, 'gjs-directives'))
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`)
  })

  it('enforces patched no-octal rule', () => {
    const res = env.run(['octal.js'], path.join(fixturesDir, 'no-octal'))
    assert.notEqual(res.status, 0)
    assert.match(res.stdout, /no-octal/)
  })

  it('loads jsPlugins and verifies they ran via module hooks', () => {
    const res = env.run(['comp.gts'], path.join(fixturesDir, 'js-plugin'))
    assert.notEqual(res.status, 0)
    assert.match(res.stdout, /Do not use forbiddenName/)
    assert.doesNotMatch(res.stderr, /did not load/)
  })

  it('auto-fixes code with --fix while leaving <template> untouched', () => {
    const project = path.join(env.dir, 'autofix')
    fs.cpSync(path.join(fixturesDir, 'autofix'), project, { recursive: true })

    const res = env.run(['--fix', 'fixme.gts'], project)
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`)
    const updated = fs.readFileSync(path.join(project, 'fixme.gts'), 'utf8').replaceAll('\r\n', '\n')
    assert.equal(
      updated,
      `export function check(x: number) { return x === 1; }
export const C = <template><span>{{check}}</span></template>;
`,
    )
  })

  it('type-aware lints .gts with --run-external-code and real ember-content-mapper (including --fix)', () => {
    const fixture = path.join(fixturesDir, 'gts-type-aware')
    const fixtureNodeModules = path.join(fixture, 'node_modules')
    if (!fs.existsSync(path.join(fixtureNodeModules, 'ember-content-mapper'))) {
      const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm'
      const install = spawnSync(npmBin, ['install', '--no-audit', '--no-fund', '--no-package-lock'], {
        cwd: fixture,
        encoding: 'utf8',
        shell: process.platform === 'win32',
      })
      assert.equal(install.status, 0, `failed to install gts-type-aware fixture deps:\n${install.stdout}\n${install.stderr}`)
    }

    const project = path.join(env.dir, 'gts-type-aware')
    fs.mkdirSync(project, { recursive: true })
    for (const file of ['package.json', '.oxlintrc.json', 'tsconfig.json', 'a.gts']) {
      fs.copyFileSync(path.join(fixture, file), path.join(project, file))
    }
    fs.symlinkSync(fixtureNodeModules, path.join(project, 'node_modules'), 'junction')

    const res = env.run(['--type-aware', '--run-external-code', 'a.gts'], project)
    assert.notEqual(res.status, 0)
    assert.match(res.stdout, /no-floating-promises/, `${res.stdout}\n${res.stderr}`)
    assert.doesNotMatch(res.stdout, /TS18069/, `${res.stdout}\n${res.stderr}`)

    const fixRes = env.run(['--type-aware', '--run-external-code', '--fix', 'a.gts'], project)
    assert.notEqual(fixRes.status, 0)
    assert.match(fixRes.stdout, /no-floating-promises/, `${fixRes.stdout}\n${fixRes.stderr}`)
    assert.doesNotMatch(fixRes.stdout, /TS18069/, `${fixRes.stdout}\n${fixRes.stderr}`)
  })

  it(
    'runs directly from source checkout when dist stamp is current',
    { skip: Boolean(problemWithBuild(platform)) },
    () => {
      const res = spawnSync(process.execPath, [path.join(rootDir, 'bin/oxlint.js'), '--version'], {
        cwd: rootDir,
        encoding: 'utf8',
      })
      assert.equal(res.status, 0, res.stderr)
      assert.match(res.stdout, /Version:\s+\d+\.\d+\.\d+/)
    },
  )
})
