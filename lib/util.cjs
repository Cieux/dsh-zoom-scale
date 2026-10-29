'use strict'

/**
 * Inline text that is safe inside a `<script>` element.
 *
 * The index renderer splices injection rows as they are, so one literal `</script` anywhere in the
 * shim source would close the element early and the page would lose the whole script — silently,
 * with a syntax error in the console and no zoom. The shim source is the risky part: one string in
 * it is enough.
 *
 * The lookahead also accepts end of input. A `</script` at the very end closes the element just as
 * well, and a `[\s/>]`-only guard would let it through; that variant is covered by a test.
 *
 * @param {string} text - the script source.
 * @returns {string} the source with every `</script` neutralised.
 */
function escapeScriptText(text) {
  return text.replace(/<\/(script)(?=[\s/>]|$)/gi, '<\\/$1')
}

module.exports = { escapeScriptText }
