import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'
import { hasFfmpeg, makeVideo, useTempData } from './helpers.js'

const dir = useTempData()
process.env.MINICUT_ROOTS = dir
const skip = hasFfmpeg() ? false : 'ffmpeg не найден'
const ops = await import('../src/ops.js')

const W = 90
const H = 160
const FS = W * H
const gray = (file) =>
  execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-vf', `scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-'],
    {
      maxBuffer: 1 << 28,
    },
  )

// 20 клипов дробной длины и дорожка-двойник тех же клипов на точных стартах: кадры должны совпасть,
// а основная дорожка не уезжать от секунд, на которых стоят оверлеи (раньше накапливался дрейф в кадры).
test('оверлей совпадает с основной дорожкой по кадрам', { skip }, async () => {
  const media = await ops.importMedia(makeVideo(dir, 'src.mp4', 12))
  let t = 0
  let src = 0
  const plan = []
  for (let i = 0; i < 20; i++) {
    const len = 0.37 + (i % 3) * 0.013
    plan.push([src, src + len, t])
    src += len + 0.1
    t += len
  }
  for (const [a, b] of plan) ops.addClip(media.id, a, b)
  const track = ops.addOverlayTrack()
  for (const [a, b, s] of plan) {
    const clip = ops.addClip(media.id, a, b, undefined, track.id ?? 'overlay')
    ops.moveClipToTrack(clip.id, track.id ?? 'overlay', s)
  }
  const overlays = ops
    .getProject()
    .tracks.filter((x) => x.id !== 'main')
    .map((x) => x.id)
  const opts = (name) => ({ output: path.join(dir, name), width: W, height: H, crf: 30, preset: 'ultrafast' })
  for (const id of overlays) ops.setTrack(id, { hidden: true })
  await ops.render(opts('main.mp4'))
  for (const id of overlays) ops.setTrack(id, { hidden: false })
  await ops.render(opts('both.mp4'))
  const a = gray(path.join(dir, 'main.mp4'))
  const b = gray(path.join(dir, 'both.mp4'))
  const n = Math.min(a.length, b.length) / FS
  const err = (i, j) => {
    let s = 0
    for (let k = 0; k < FS; k += 7) s += Math.abs(a[i * FS + k] - b[j * FS + k])
    return s / (FS / 7)
  }
  let aligned = 0
  let total = 0
  for (let i = 3; i < n - 3; i++) {
    let best = 0
    for (let d = -3; d <= 3; d++) if (err(i + d, i) < err(i + best, i)) best = d
    total += 1
    if (best === 0) aligned += 1
  }
  assert.ok(aligned / total > 0.9, `совпало ${aligned} из ${total} кадров`)
})
