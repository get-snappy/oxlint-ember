// eslint-plugin-ember's template-no-let-reference for the AST that oxlint gives plugins: in the place of a <template>
// is an array or a static block whose identifiers are the names that the template uses, each with its own range.
const message = 'update-able variables are not supported in templates, reference a const variable'

export default {
  meta: { type: 'suggestion', schema: [], messages: { 'no-let': message } },
  create(context) {
    const { sourceCode } = context
    const { text } = sourceCode
    if (!text.includes('<template') || !/\b(?:let|var)\b/.test(text)) return {}
    const templates = []
    const add = (node) => {
      if (text.startsWith('<template', node.range[0])) templates.push(node.range)
    }
    return {
      ArrayExpression: add,
      StaticBlock: add,
      'Program:exit'() {
        if (!templates.length) return
        for (const scope of sourceCode.scopeManager.scopes)
          for (const variable of scope.variables) {
            // The original looks no deeper either, so it does not report a destructured variable.
            if (!variable.identifiers.some((i) => ['let', 'var'].includes(i.parent.parent?.kind))) continue
            for (const { identifier } of variable.references)
              if (templates.some(([start, end]) => identifier.range[0] >= start && identifier.range[1] <= end))
                context.report({ node: identifier, messageId: 'no-let' })
          }
      },
    }
  },
}
