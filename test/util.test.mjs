// The host-side escaping rule for inline script text. No DOM: this is the string contract that
// keeps one `</script` in the shim source from closing the injected element early.
//
//   node --test test/util.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { escapeScriptText } from '../lib/util.cjs'

test('neutralises every closing script tag', () => {
  assert.equal(escapeScriptText('</script>'), '<\\/script>')
  assert.equal(escapeScriptText('</SCRIPT>'), '<\\/SCRIPT>')
  assert.equal(escapeScriptText('a</script >b'), 'a<\\/script >b')
  assert.equal(escapeScriptText('a</script\nb'), 'a<\\/script\nb')
})

test('also neutralises a closing tag at the end of input', () => {
  // The lookahead used to require a following whitespace or `/`, so this slipped through even
  // though the HTML parser closes the element on it just the same.
  assert.equal(escapeScriptText('const x = "</script'), 'const x = "<\\/script')
})

test('leaves near-misses alone', () => {
  assert.equal(escapeScriptText('</scripts>'), '</scripts>')
  assert.equal(escapeScriptText('</scriptx>'), '</scriptx>')
  assert.equal(escapeScriptText('plain text'), 'plain text')
})
