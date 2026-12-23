export default {
  meta: { name: 'custom' },
  rules: {
    'no-foo': {
      create(context) {
        return {
          Identifier(node) {
            if (node.name === 'forbiddenName') {
              context.report({ node, message: 'Do not use forbiddenName' })
            }
          },
        }
      },
    },
  },
}
