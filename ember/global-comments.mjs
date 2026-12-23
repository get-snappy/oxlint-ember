/**
 * Makes the globals named in `global` comments visible in a global scope. ESLint does that itself;
 * oxlint ignores the comments.
 */
export function withGlobalComments(scope, sourceCode) {
  const names = new Set()
  for (const comment of sourceCode.getAllComments()) {
    const list = comment.type === 'Block' && comment.value.match(/^\s*globals?\s([^]*)/)?.[1].split(/\s--/)[0]
    if (list)
      for (const [, name, value] of list.matchAll(/([^\s,:]+)(?:\s*:\s*([^\s,]+))?/g))
        if (value !== 'off') names.add(name)
  }
  for (const name of names) if (scope.set.has(name)) names.delete(name)
  if (!names.size) return scope
  const set = new Map(scope.set)
  for (const name of names)
    set.set(name, { name, defs: [], references: scope.through.filter((r) => r.identifier.name === name) })
  return Object.create(scope, { set: { value: set } })
}
