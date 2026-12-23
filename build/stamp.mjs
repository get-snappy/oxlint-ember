import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLATFORMS } from '../lib/platforms.mjs'

const buildDir = dirname(fileURLToPath(import.meta.url))
export const packageDir = dirname(buildDir)
export { PLATFORMS }

export const distDir = (platform) => join(packageDir, 'dist', platform)

export function listFiles(dir) {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== '.DS_Store')
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
}

// Everything that decides what gets compiled lives in build/, so CI can use the same folder as its cache key.
export function inputsHash() {
  const hash = createHash('sha256')
  for (const file of listFiles(buildDir)) {
    const content = fs.readFileSync(file)
    hash.update(`${relative(buildDir, file)}\0${content.length}\0`).update(content)
  }
  return hash.digest('hex')
}

/** Returns why the build for `platform` cannot be used, or undefined if it is complete and current. */
export function problemWithBuild(platform) {
  const dir = distDir(platform)
  let stamp
  try {
    stamp = JSON.parse(fs.readFileSync(join(dir, 'stamp.json'), 'utf8'))
  } catch {
    return 'it has not been built'
  }
  if (stamp.inputs !== inputsHash()) return 'the build is out of date: its pins, patches or build scripts have changed'
  for (const [file, size] of Object.entries(stamp.files)) {
    if (fs.statSync(join(dir, file), { throwIfNoEntry: false })?.size !== size)
      return `the build is damaged: ${file} is missing or incomplete`
  }
}
