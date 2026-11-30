import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasFfmpeg, makeVideo, useTempData } from './helpers.js'

const dir = useTempData()
process.env.MINICUT_ROOTS = dir
const skip = hasFfmpeg() ? false : 'ffmpeg не найден'
const ops = await import('../src/ops.js')

const ids = () => ops.getProject().tracks.map((t) => t.id)

test('дорожка, опустевшая после переноса или удаления, исчезает; первая остаётся', { skip }, async () => {
  const media = await ops.importMedia(makeVideo(dir, 'e.mp4', 6))
  const a = ops.addClip(media.id, 0, 2, undefined, 'overlay3')
  const b = ops.addClip(media.id, 2, 4, undefined, 'overlay4')
  const c = ops.addClip(media.id, 4, 6, undefined, 'overlay')
  assert.deepEqual(ids(), ['main', 'overlay', 'overlay2', 'overlay3', 'overlay4'])
  ops.moveClipToTrack(a.id, 'overlay4')
  assert.deepEqual(ids(), ['main', 'overlay', 'overlay2', 'overlay4'])
  ops.remove(b.id, 'overlay4')
  ops.remove(a.id, 'overlay4')
  assert.equal(ids().includes('overlay4'), false)
  ops.removeClips([c.id])
  assert.equal(ids().includes('overlay'), true)
})

test('намеренно созданная пустая дорожка не пропадает от чужих правок', { skip }, async () => {
  const media = await ops.importMedia(makeVideo(dir, 'f.mp4', 4))
  const a = ops.addClip(media.id, 0, 2, undefined, 'overlay')
  const fresh = ops.addOverlayTrack()
  ops.remove(a.id, 'overlay')
  assert.equal(ids().includes(fresh), true)
})

test('removeEmptyTracks чистит старые пустые дорожки', { skip }, () => {
  const before = ids()
  const result = ops.removeEmptyTracks()
  assert.equal(
    result.removed.every((id) => before.includes(id)),
    true,
  )
  assert.equal(
    ops.getProject().tracks.every((t) => t.id === 'main' || t.id === 'overlay' || t.clips.length),
    true,
  )
})
