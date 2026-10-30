// Compiles the fallback shim into client.js.
//
// The client artifact is an IIFE that cannot import `lib/shim.cjs`, and a hand-written second copy
// of the geometry code is exactly the drift HISTORY used to list as a known gap. Instead the same
// source is inlined here: `client.src.js` carries a `/*__SHIM_SOURCE__*/` placeholder, this script
// replaces it with the CommonJS wrapper stripped off, and writes the committed `client.js`.
//
//   node scripts/build-client.mjs          regenerate client.js
//   node scripts/build-client.mjs --check  exit 1 when client.js is stale
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PLACEHOLDER = '/*__SHIM_SOURCE__*/'
const INDENT = '    '

/** `lib/shim.cjs` without its CommonJS wrapper, indented for a nested function body. */
function compiledShim() {
  const source = readFileSync(join(ROOT, 'lib', 'shim.cjs'), 'utf8')
  const lines = source.split('\n')
  const body = []
  for (const line of lines) {
    if (line.startsWith("'use strict'")) continue
    // The export block is the last thing in the file and is the only place `exports` appears.
    if (line.startsWith('exports.')) continue
    if (line.startsWith('Object.defineProperty(exports,')) continue
    body.push(line.length > 0 ? INDENT + line : line)
  }
  return body.join('\n').trimEnd()
}

const template = readFileSync(join(ROOT, 'client.src.js'), 'utf8')
if (!template.includes(PLACEHOLDER)) {
  throw new Error(`client.src.js is missing ${PLACEHOLDER}`)
}
const output = template.replace(PLACEHOLDER, compiledShim())

if (process.argv.includes('--check')) {
  const current = readFileSync(join(ROOT, 'client.js'), 'utf8')
  if (current !== output) {
    console.error('client.js is stale: run `node scripts/build-client.mjs`')
    process.exitCode = 1
  } else {
    console.log('client.js is up to date')
  }
} else {
  writeFileSync(join(ROOT, 'client.js'), output)
  console.log(`client.js built: ${output.length} bytes`)
}
