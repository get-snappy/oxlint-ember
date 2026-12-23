/**
 * Skips a rule for files whose text shows that it cannot report. A gate's pattern matches every file the rule can
 * report in. Names and strings can also be spelt with escapes, so a file with any gets the rule.
 */
export const gated = (rule, pattern) => ({
  ...rule,
  create(context) {
    const { text } = context.sourceCode
    return pattern.test(text) || /\\[ux]/.test(text) ? rule.create(context) : {}
  },
})
