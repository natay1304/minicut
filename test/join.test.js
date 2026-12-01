import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { hasFfmpeg, makeVideo, useTempData } from './helpers.js'

const dir = useTempData()
process.env.MINICUT_ROOTS = dir
const skip = hasFfmpeg() ? false : 'ffmpeg не найден'
const ops = await import('../src/ops.js')

const mainClips = () => ops.getProject().tracks.find((t) => t.id === 'main').clips

test('joinClips склеивает часть клипов и все клипы, undo возвращает', { skip }, async () => {
  const media = await ops.importMedia(makeVideo(dir, 'a.mp4', 3))
  const a = ops.addClip(media.id, 0, 1)
  const b = ops.addClip(media.id, 1, 2)
  const c = ops.addClip(media.id, 2, 3)
  const before = mainClips().length
  await assert.rejects(() => ops.joinClips({ clipIds: [a.id] }), /минимум два/)
  await assert.rejects(() => ops.joinClips({ clipIds: [a.id, c.id] }), /подряд/)
  const part = await ops.joinClips({ clipIds: [a.id, b.id] })
  assert.equal(mainClips().length, before - 1)
  assert.ok(Math.abs(part.duration - 2) < 0.3)
  assert.equal(mainClips()[0].id, part.clipId)
  const all = await ops.joinClips({ name: 'Всё' })
  assert.equal(mainClips().length, 1)
  assert.ok(Math.abs(all.duration - 3) < 0.3)
  ops.undo()
  ops.undo()
  assert.equal(mainClips().length, before)
})

test('joinClips replace=false только добавляет файл', { skip }, async () => {
  const before = mainClips().map((c) => c.id)
  const out = path.join(dir, 'joined.mp4')
  const res = await ops.joinClips({ replace: false, output: out })
  assert.equal(res.replaced, false)
  assert.deepEqual(
    mainClips().map((c) => c.id),
    before,
  )
  assert.ok(ops.getProject().media.some((m) => m.id === res.mediaId))
})
