import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { hasFfmpeg, makeVideo, useTempData } from './helpers.js'

const dir = useTempData()
process.env.MINICUT_ROOTS = dir
const ops = await import('../src/ops.js')
const { matteIdle, placeMatte, timelineStart } = await import('../src/ops/matte.js')
const { matteStatus } = await import('../src/matte/engine.js')

const clipFor = (id) =>
  ops
    .getProject()
    .tracks.flatMap((t) => t.clips)
    .find((c) => c.id === id)

test('клип с маской: новая верхняя дорожка, позиция, кадрирование и скорость исходного', () => {
  const media = { id: 'm1', path: '/v.mp4', name: 'v.mp4', duration: 10, width: 1080, height: 1920, fps: 30 }
  const project = {
    media: [media],
    tracks: [
      {
        id: 'main',
        kind: 'ripple',
        clips: [
          { id: 'c1', mediaId: 'm1', in: 0, out: 4, speed: 2 },
          { id: 'c2', mediaId: 'm1', in: 4, out: 8 },
        ],
      },
      { id: 'overlay', kind: 'free', clips: [{ id: 'c3', mediaId: 'm1', in: 0, out: 2, start: 5 }] },
    ],
  }
  assert.equal(timelineStart(project, 'c1'), 0)
  assert.equal(timelineStart(project, 'c2'), 2)
  assert.equal(timelineStart(project, 'c3'), 5)
})

test('placeMatte кладёт клип над всеми дорожками и одним шагом отменяется', async () => {
  if (!hasFfmpeg()) return
  const file = makeVideo(dir, 'src.mp4', 4)
  const media = await ops.importMedia(file)
  const clip = ops.addClip(media.id, 1, 3)
  ops.setClip(clip.id, { scale: 1.2, x: 0.1, speed: 2 })
  ops.addOverlayTrack()
  const before = ops.getProject()
  const out = path.join(dir, 'fake-matte.mp4')
  makeVideo(dir, 'fake-matte.mp4', 2)
  const info = { duration: 2, width: 320, height: 568, fps: 30 }
  const placed = placeMatte({ project: before, sourceId: clip.id, file: out, info, label: 'человек · src' })
  const after = ops.getProject()
  assert.equal(placed.track, 'overlay3')
  const added = clipFor(placed.clip.id)
  assert.equal(added.muted, true)
  assert.equal(added.scale, 1.2)
  assert.equal(added.speed, 2)
  assert.equal(added.start, 0)
  assert.equal(added.out, 2)
  assert.equal(after.media.at(-1).hasAudio, false)
  ops.undo()
  const undone = ops.getProject()
  assert.equal(
    undone.tracks.some((t) => t.id === 'overlay3'),
    false,
  )
  assert.equal(undone.media.length, before.media.length)
})

const ready = matteStatus().ready
test(
  'настоящая маска короткого клипа (нужен npm run setup:matte)',
  { skip: !ready || !hasFfmpeg() },
  async () => {
    const media = await ops.importMedia(makeVideo(dir, 'real.mp4', 2))
    const clip = ops.addClip(media.id, 0, 0.5)
    const started = await ops.matte({ clipId: clip.id, size: 320 })
    assert.equal(started.started, true)
    assert.equal(started.frames, 15)
    await assert.rejects(() => ops.matte({ clipId: clip.id }), /уже считается/)
    await matteIdle()
    const state = ops.matteState()
    assert.equal(state.running, null)
    assert.equal(state.last.status, 'done')
    assert.match(state.last.output, /\.webm$/)
    const overlay = ops.getProject().tracks.find((t) => t.id === state.last.track)
    assert.equal(overlay.clips.length, 1)
    // повторный запуск того же диапазона берёт готовый файл
    const again = await ops.matte({ clipId: clip.id, size: 320 })
    assert.equal(again.cached, true)
  },
)
