import test from 'node:test'
import assert from 'node:assert/strict'
import { fadeOpacity, fxInfo } from '../public/js/fx.js'

test('fade по альфе: превью повторяет появление прозрачностью', () => {
  const info = fxInfo('format=yuva420p,fade=t=in:st=0:d=0.5:alpha=1')
  assert.equal(info.partial, false)
  assert.deepEqual(
    [0, 0.25, 0.5, 2].map((t) => fadeOpacity(info.fades, t)),
    [0, 0.5, 1, 1],
  )
})

test('fade без альфы остаётся только в экспорте', () => {
  assert.equal(fxInfo('fade=t=in:st=0:d=1').partial, true)
})
