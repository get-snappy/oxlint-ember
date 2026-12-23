import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

export const PLATFORMS = {
  'darwin-arm64': {
    pkg: '@get-snappy/oxlint-ember-darwin-arm64',
    os: ['darwin'],
    cpu: ['arm64'],
    target: 'aarch64-apple-darwin',
    library: 'liboxlint.dylib',
    binding: 'oxlint.darwin-arm64.node',
    tsrsBin: 'tsrs-lint',
  },
  'darwin-x64': {
    pkg: '@get-snappy/oxlint-ember-darwin-x64',
    os: ['darwin'],
    cpu: ['x64'],
    target: 'x86_64-apple-darwin',
    library: 'liboxlint.dylib',
    binding: 'oxlint.darwin-x64.node',
    tsrsBin: 'tsrs-lint',
  },
  'linux-x64': {
    pkg: '@get-snappy/oxlint-ember-linux-x64-gnu',
    os: ['linux'],
    cpu: ['x64'],
    libc: ['glibc'],
    target: 'x86_64-unknown-linux-gnu',
    library: 'liboxlint.so',
    binding: 'oxlint.linux-x64-gnu.node',
    tsrsBin: 'tsrs-lint',
  },
  'linux-arm64': {
    pkg: '@get-snappy/oxlint-ember-linux-arm64-gnu',
    os: ['linux'],
    cpu: ['arm64'],
    libc: ['glibc'],
    target: 'aarch64-unknown-linux-gnu',
    library: 'liboxlint.so',
    binding: 'oxlint.linux-arm64-gnu.node',
    tsrsBin: 'tsrs-lint',
  },
  'win32-x64': {
    pkg: '@get-snappy/oxlint-ember-win32-x64-msvc',
    os: ['win32'],
    cpu: ['x64'],
    target: 'x86_64-pc-windows-msvc',
    library: 'oxlint.dll',
    binding: 'oxlint.win32-x64-msvc.node',
    tsrsBin: 'tsrs-lint.exe',
  },
}

/** Returns true when running on Linux with musl libc (which is not supported). */
export function isMusl() {
  if (process.platform !== 'linux') return false
  try {
    if (readFileSync('/usr/bin/ldd', 'utf8').includes('musl')) return true
  } catch {}
  try {
    const report = process.report?.getReport?.()
    if (report?.header?.glibcVersionRuntime) return false
    if (Array.isArray(report?.sharedObjects)) {
      return report.sharedObjects.some((f) => f.includes('libc.musl-') || f.includes('ld-musl-'))
    }
  } catch {}
  try {
    return execFileSync('ldd', ['--version'], { encoding: 'utf8' }).includes('musl')
  } catch {
    return false
  }
}
