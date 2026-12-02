import assert from 'node:assert/strict'
import { test } from 'node:test'
import { geometryOf } from '../public/js/fx.js'

test('crop + pad: верхняя часть источника уходит в нижнюю половину кадра', () => {
  const g = geometryOf('crop=1080:960:0:77,format=yuva420p,pad=1080:1920:0:960:color=black@0', 1080, 1920)
  assert.equal(g.W, 1080)
  assert.equal(g.H, 1920)
  assert.deepEqual(g.C, { x: 0, y: 960, w: 1080, h: 960 })
  assert.equal(g.S.y, 960 - 77)
  assert.equal(g.partial, false)
})

test('crop без x и y центрируется, выражения iw/ih считаются', () => {
  const g = geometryOf('crop=iw/2:ih/2', 1000, 800)
  assert.deepEqual(g.C, { x: 0, y: 0, w: 500, h: 400 })
  assert.equal(g.S.x, -250)
  assert.equal(g.S.y, -200)
})

test('scale с числами масштабирует кадр, время во фильтре помечает частичным', () => {
  const fixed = geometryOf('scale=540:-2', 1080, 1920)
  assert.equal(fixed.W, 540)
  assert.equal(fixed.H, 960)
  const timed = geometryOf("scale=w='trunc(iw*(1.04-0.04*t/4)/2)*2':h=ih:eval=frame", 1080, 1920)
  assert.equal(timed.partial, true)
})

test('без геометрических фильтров геометрии нет', () => {
  assert.equal(geometryOf('eq=contrast=1.1', 1080, 1920), null)
  assert.equal(geometryOf('', 1080, 1920), null)
})
