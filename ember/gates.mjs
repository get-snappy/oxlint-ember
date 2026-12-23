// Rule -> what a file must contain for the rule to be able to report. Read from each rule's source.
export const gates = {
  // Tracks references to the globals `$` and `jQuery`, also as properties of window and the like.
  'no-global-jquery': /jQuery|\$(?!\{)/,
  // Follows calls of the same globals, and of imports from 'jquery' and 'ember'.
  'jquery-ember-run': /jquery|\$(?!\{)/i,
  // The same, `this.$`, and imports from 'jquery' and 'ember'.
  'no-jquery': /jquery|\$(?!\{)/i,
  // Reports functions passed to `computed`, whether imported under that name or as Ember.computed. The only rule that
  // needs code paths, which cost a second walk of the whole file.
  'require-return-from-computed': /computed/,
  // Reports calls of these three names only.
  'prefer-ember-test-helpers': /\b(?:blur|find|focus)\b/,
  // Reports calls of names imported from these packages only.
  'no-restricted-resolver-tests': /ember-(?:qunit|mocha)/,
}
