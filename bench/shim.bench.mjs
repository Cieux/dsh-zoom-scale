// What the shim costs, measured on the paths a chat transcript actually uses.
//
//   node bench/shim.bench.mjs lib/shim.cjs
//   CHROMIUM_PATH=/path/to/chrome node bench/shim.bench.mjs
//
// Every number is a median of five runs on a fresh page, because the first run of anything in a
// renderer is dominated by JIT warm-up and would otherwise be reported as the steady-state cost.
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const TARGET = resolve(process.argv[2] ?? 'lib/shim.cjs')
const SHIM = readFileSync(TARGET, 'utf8')
const BODY = SHIM
  .replace(/^"use strict";/, '')
  .replace(/Object\.defineProperty\(exports[\s\S]*?exports\.installScaleShim = installScaleShim;/, '')

/** 2000 rules with a viewport unit in every one, plus 200 @media blocks: a small but realistic sheet. */
const CSS = (() => {
  const out = []
  for (let i = 0; i < 1800; i += 1) out.push(`.r${i}{color:#123456;width:${i % 90}px;height:2vh}`)
  for (let i = 0; i < 200; i += 1) out.push(`@media (min-width:${800 + i}px){.m${i}{width:50vw}}`)
  return out.join('\n')
})()

const ROUNDS = 5
const median = (values) => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)]

/** One measured page: no zoom, then the shim, then a scale change, then the hot read paths. */
async function measure(browser) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  await page.setContent(`<!doctype html><style>${CSS}</style>
    <div id="box" style="position:absolute;left:100px;top:50px;width:400px;height:200px">hello world</div>`)

  const out = await page.evaluate(async ({ body, scale }) => {
    const time = (label, fn, n) => {
      const runs = []
      for (let round = 0; round < 5; round += 1) {
        const t = performance.now()
        for (let i = 0; i < n; i += 1) fn()
        runs.push((performance.now() - t) / n * 1000)
      }
      runs.sort((a, b) => a - b)
      return { [label]: runs[2] }
    }
    const matchMediaCost = (query) => {
      const runs = []
      for (let round = 0; round < 5; round += 1) {
        const t = performance.now()
        for (let i = 0; i < 20000; i += 1) matchMedia(query).matches
        runs.push((performance.now() - t) / 20000 * 1000)
      }
      runs.sort((a, b) => a - b)
      return runs[2]
    }
    const rectCost = () => {
      const el = document.getElementById('box')
      const runs = []
      for (let round = 0; round < 5; round += 1) {
        const t = performance.now()
        let sink = 0
        for (let i = 0; i < 50000; i += 1) sink += el.getBoundingClientRect().width
        runs.push((performance.now() - t) / 50000 * 1000)
      }
      runs.sort((a, b) => a - b)
      return runs[2]
    }

    const before = {
      'matchMedia, length bound (µs)': matchMediaCost('(min-width: 800px)'),
      'matchMedia, resolution (µs)': matchMediaCost('(min-resolution: 2dppx)'),
      'matchMedia, no bound (µs)': matchMediaCost('(prefers-reduced-motion: reduce)'),
      'getBoundingClientRect (µs)': rectCost(),
    }

    const t0 = performance.now()
    // eslint-disable-next-line no-new-func
    window.__shim = new Function(`${body}; return installScaleShim(${scale});`)()
    const install = performance.now() - t0
    document.body.getBoundingClientRect()   // pay the first style recalc here

    await new Promise((resolve) => setTimeout(resolve, 400))   // an idle pre-warm, if there is one
    const t1 = performance.now()
    window.__shim.set(125)
    document.body.getBoundingClientRect()
    const change = performance.now() - t1

    const after = {
      'matchMedia, length bound (µs)': matchMediaCost('(min-width: 800px)'),
      'matchMedia, resolution (µs)': matchMediaCost('(min-resolution: 2dppx)'),
      'matchMedia, no bound (µs)': matchMediaCost('(prefers-reduced-motion: reduce)'),
      'getBoundingClientRect (µs)': rectCost(),
    }

    // A streamed reply: 2000 nodes appended in one batch, a third of them with a viewport unit.
    const runs = []
    for (let round = 0; round < 5; round += 1) {
      const frag = document.createDocumentFragment()
      for (let i = 0; i < 2000; i += 1) {
        const node = document.createElement('div')
        if (i % 3 === 0) node.style.height = '2vh'
        node.textContent = 'streamed'
        frag.append(node)
      }
      const t = performance.now()
      document.body.append(frag)
      await new Promise((resolve) => setTimeout(resolve, 0))
      runs.push(performance.now() - t)
    }
    runs.sort((a, b) => a - b)
    return { before, after, install, change, stream: runs[2] }
  }, { body: BODY, scale: 100 })

  await page.close()
  return out
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] })
const runs = []
for (let i = 0; i < ROUNDS; i += 1) runs.push(await measure(browser))
await browser.close()

const pick = (key, phase = 'after') => median(runs.map((r) => r[phase][key]))
const rows = [...Object.keys(runs[0].before)].map((key) => ({
  metric: key,
  'before (µs)': pick(key, 'before').toFixed(2),
  'after (µs)': pick(key).toFixed(2),
  'x': (pick(key) / pick(key, 'before')).toFixed(1),
}))

console.log(`\n${TARGET}`)
console.table(rows)
console.log({
  'install (ms)': median(runs.map((r) => r.install)).toFixed(1),
  'first scale change (ms)': median(runs.map((r) => r.change)).toFixed(1),
  'stream 2000 nodes (ms)': median(runs.map((r) => r.stream)).toFixed(1),
})
