import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasFfmpeg, makeVideo, useTempData } from './helpers.js'

const dir = useTempData()
process.env.MINICUT_ROOTS = dir
const skip = hasFfmpeg() ? false : 'ffmpeg не найден'
const ops = await import('../src/ops.js')
const { framePlan } = await import('../src/ops/render.js')

const track = (id) => ops.getProject().tracks.find((t) => t.id === id)

test('setTrack скрывает и показывает оверлей-дорожку, main скрыть нельзя', { skip }, async () => {
  const media = await ops.importMedia(makeVideo(dir, 'h.mp4', 4))
  ops.addClip(media.id, 0, 4)
  const over = ops.addClip(media.id, 0, 2, undefined, 'overlay2')
  assert.deepEqual(ops.setTrack('overlay2', { hidden: true }), { id: 'overlay2', hidden: true })
  assert.equal(track('overlay2').hidden, true)
  assert.equal(track('overlay2').clips.length, 1)
  assert.throws(() => ops.setTrack('main', { hidden: true }), /Основную/)
  assert.throws(() => ops.setTrack('overlay2', {}), /hidden/)
  assert.throws(() => ops.setTrack('overlay9', { hidden: true }), /не найдена/)
  ops.setTrack('overlay2', { hidden: false })
  assert.equal('hidden' in track('overlay2'), false)
  assert.equal(over.id.length > 0, true)
})

test('скрытая дорожка сохраняется в файле проекта и откатывается undo', { skip }, () => {
  ops.setTrack('overlay2', { hidden: true })
  const reopened = ops.runIn(ops.tabsInfo().active, () => ops.getProject())
  assert.equal(reopened.tracks.find((t) => t.id === 'overlay2').hidden, true)
  ops.undo()
  assert.equal('hidden' in track('overlay2'), false)
})

test('скрытая дорожка не попадает в кадр и в длительность экспорта', { skip }, async () => {
  await ops.newProject('hide-render')
  const media = await ops.importMedia(makeVideo(dir, 'long.mp4', 6))
  const imported = await ops.importMedia(makeVideo(dir, 'main.mp4', 2))
  ops.addClip(imported.id, 0, 2)
  const long = ops.addClip(media.id, 0, 6, undefined, 'overlay')
  ops.setTrack('overlay', { hidden: true })
  const shown = await ops.frame({ time: 1 })
  assert.equal(shown.time, 1)
  // длительность берётся только по видимым дорожкам: скрытый длинный оверлей её не растягивает
  await assert.rejects(() => ops.frame({ time: 4 }), /time должен быть от 0 до 2 с/)
  ops.setTrack('overlay', { hidden: false })
  const wide = await ops.frame({ time: 4 })
  assert.equal(wide.time, 4)
  assert.equal(long.id.length > 0, true)
  assert.equal(typeof framePlan, 'function')
})
