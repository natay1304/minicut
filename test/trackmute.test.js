import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasFfmpeg, makeVideo, useTempData } from './helpers.js'

const dir = useTempData()
process.env.MINICUT_ROOTS = dir
const skip = hasFfmpeg() ? false : 'ffmpeg не найден'
const ops = await import('../src/ops.js')
const { parseFx } = await import('../public/js/fx.js')

const track = (id) => ops.getProject().tracks.find((t) => t.id === id)

test('setTrack muted выключает и возвращает звук дорожки, в том числе main', { skip }, async () => {
  const media = await ops.importMedia(makeVideo(dir, 'm.mp4', 4))
  ops.addClip(media.id, 0, 4)
  assert.deepEqual(ops.setTrack('main', { muted: true }), { id: 'main', muted: true })
  assert.equal(track('main').muted, true)
  assert.throws(() => ops.setTrack('main', { hidden: true }), /Основную/)
  assert.throws(() => ops.setTrack('main', {}), /hidden или muted/)
  assert.throws(() => ops.setTrack('main', { muted: 'да' }), /muted/)
  ops.setTrack('main', { muted: false })
  assert.equal('muted' in track('main'), false)
})

test('muted переживает сохранение и откат', { skip }, async () => {
  const media = await ops.importMedia(makeVideo(dir, 'm2.mp4', 4))
  ops.addClip(media.id, 0, 4)
  ops.setTrack('main', { muted: true })
  const reopened = ops.runIn(ops.tabsInfo().active, () => ops.getProject())
  assert.equal(reopened.tracks.find((t) => t.id === 'main').muted, true)
  ops.undo()
  assert.equal('muted' in track('main'), false)
})

test('parseFx разбирает eq, colorbalance, curves, hue и vignette', () => {
  const g =
    "scale=w='trunc(iw*(1+0.08*t/3)/2)*2':h=-2:eval=frame,crop=1080:1920,colorbalance=rs=0.03:bs=-0.04,eq=contrast=1.1:saturation=0.9:gamma=0.97,curves=preset=medium_contrast,vignette=PI/5"
  const fx = parseFx(g)
  assert.deepEqual(
    fx.ops.map((o) => o.kind),
    ['tone', 'tone', 'sat', 'tone'],
  )
  assert.equal(fx.vignette, true)
  assert.equal(fx.unsupported, true) // зум во времени виден только в экспорте
  const tone = fx.ops[1].fns[0]
  assert.ok(tone(0.2) < 0.2 + 0.1 && tone(0.5) > 0.4 && tone(0.5) < 0.6)
  assert.equal(parseFx('').ops.length, 0)
  assert.equal(parseFx('boxblur=2').unsupported, true)
})
