// Rewrites build/patches/ and the commits in build/pins.json from two local clones.
// usage: node update-patches.mjs --oxc <clone> --tsrs <clone> [--branch ember/gts-support]
// It only reads the clones, and only what is committed there.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { listFiles, packageDir } from './build/stamp.mjs'

const { values } = parseArgs({
  options: {
    oxc: { type: 'string' },
    tsrs: { type: 'string' },
    branch: { type: 'string', default: 'ember/gts-support' },
  },
})
if (!values.oxc && !values.tsrs) {
  console.error('usage: node update-patches.mjs --oxc <clone> --tsrs <clone> [--branch ember/gts-support]')
  process.exit(2)
}

const pinsFile = join(packageDir, 'build/pins.json')
const pins = JSON.parse(fs.readFileSync(pinsFile, 'utf8'))
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 }).trim()

function formatPatches(cwd, from, to, out) {
  fs.rmSync(out, { recursive: true, force: true })
  const merges = git(cwd, 'rev-list', '--merges', `${from}..${to}`)
  if (merges) throw new Error(`${from}..${to} has merge commits, which cannot become patches. Rebase first.`)
  if (git(cwd, 'rev-list', '--count', `${from}..${to}`) === '0') return
  git(
    cwd,
    'format-patch',
    '--quiet',
    '--binary',
    '--full-index',
    '--zero-commit',
    '--no-signature',
    '--no-numbered',
    '--output-directory',
    out,
    `${from}..${to}`,
  )
}

for (const name of ['oxc', 'tsrs']) {
  if (!values[name]) continue
  const pin = pins[name]
  const clone = resolve(values[name])
  const head = git(clone, 'rev-parse', '--verify', `${values.branch}^{commit}`)
  const patches = join(packageDir, 'build/patches', name)

  // The pull requests' commits come from GitHub, because the local clones may be shallow.
  const work = join(packageDir, '.work/patches', name)
  fs.rmSync(work, { recursive: true, force: true })
  fs.mkdirSync(work, { recursive: true })
  git(work, 'init', '--quiet')
  git(work, 'fetch', '--quiet', '--no-tags', '--depth', '1', pin.url, pin.base)
  if (pin.upstreamHead) {
    const upstreamPatches = join(patches, '1-upstream-pull-requests')
    let fetched = true
    try {
      git(work, 'fetch', '--quiet', '--no-tags', '--depth', '100', pin.url, pin.upstreamHead)
    } catch (error) {
      // A pull request's commits can vanish after a force-push. The tree check below still proves the kept patches right.
      if (!fs.existsSync(upstreamPatches)) throw error
      fetched = false
      console.warn(`${name}: could not fetch ${pin.upstreamHead}, so its patches are kept as they are.`)
    }
    if (fetched) {
      git(work, 'merge-base', '--is-ancestor', pin.base, pin.upstreamHead)
      formatPatches(work, pin.base, pin.upstreamHead, upstreamPatches)
    }
  } else {
    fs.rmSync(join(patches, '1-upstream-pull-requests'), { recursive: true, force: true })
  }
  const oursStart = pin.upstreamHead || pin.base
  git(clone, 'merge-base', '--is-ancestor', oursStart, head)
  formatPatches(clone, oursStart, head, join(patches, '2-ours'))

  git(work, 'checkout', '--quiet', '--force', '--detach', pin.base)
  const files = listFiles(patches)
  git(work, 'apply', '--index', '--whitespace=nowarn', ...files)
  const tree = git(work, 'write-tree')
  const expected = git(clone, 'rev-parse', `${head}^{tree}`)
  if (tree !== expected) throw new Error(`the ${name} patches give tree ${tree}, but ${head} is ${expected}`)
  Object.assign(pin, { ourHead: head, tree })
  console.log(`${name}: ${files.length} patches, same source as ${head}`)
}
fs.writeFileSync(pinsFile, JSON.stringify(pins, null, 2) + '\n')
