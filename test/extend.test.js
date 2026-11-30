import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'
import { hasFfmpeg, makeVideo, useTempData } from './helpers.js'

const dir = useTempData()
process.env.MINICUT_ROOTS = dir
const skip = hasFfmpeg() ? false : 'ffmpeg не найден'
const ops = await import('../src/ops.js')

const clipOf = (id) =>
  ops
    .getProject()
    .tracks.flatMap((t) => t.clips)
    .find((c) => c.id === id)
const mediaOf = (id) => ops.getProject().media.find((m) => m.id === id)

test('extendClip замораживает последний кадр и удлиняет клип', { skip }, async () => {
  const media = await ops.importMedia(makeVideo(dir, 'short.mp4', 2))
  const clip = ops.addClip(media.id, 0, 2)
  const result = await ops.extendClip(clip.id, { duration: 5 })
  assert.equal(result.duration, 5)
  const after = clipOf(clip.id)
  assert.equal(after.in, 0)
  assert.ok(Math.abs(after.out - 5) < 0.001)
  assert.ok(Math.abs(mediaOf(after.mediaId).duration - 5) < 0.2)
  await assert.rejects(() => ops.extendClip(clip.id, { duration: 3 }), /больше/)
  await assert.rejects(() => ops.extendClip(clip.id, { duration: 99999 }), /Длительность/)
  ops.undo()
  assert.equal(clipOf(clip.id).out, 2)
})

test('картинка импортируется как 5-секундный клип и удлиняется', { skip }, async () => {
  const png = path.join(dir, 'logo.png')
  execFileSync('ffmpeg', [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=red:s=320x180',
    '-frames:v',
    '1',
    png,
  ])
  const media = await ops.importMedia(png)
  assert.equal(media.name, 'logo.png')
  assert.ok(Math.abs(media.duration - 5) < 0.2)
  assert.equal(media.width, 320)
  const clip = ops.addClip(media.id)
  assert.ok(clip.out > 4.8)
  await ops.extendClip(clip.id, { duration: 9 })
  assert.ok(Math.abs(clipOf(clip.id).out - 9) < 0.001)
})

test('clearTexts удаляет все подписи, undo возвращает', { skip }, () => {
  ops.addText({ text: 'раз', start: 0, end: 1 })
  ops.addText({ text: 'два', start: 1, end: 2 })
  assert.deepEqual(ops.clearTexts(), { removed: 2 })
  assert.equal(ops.getProject().texts.length, 0)
  ops.undo()
  assert.equal(ops.getProject().texts.length, 2)
})
