import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'
import { tempoChain } from '../src/ffmpeg.js'
import { clipLength } from '../src/ops/project.js'
import { wordsOnTimeline } from '../src/speech/words.js'
import { hasFfmpeg, makeVideo, useTempData } from './helpers.js'

const dir = useTempData()
process.env.MINICUT_ROOTS = dir
const skip = hasFfmpeg() ? false : 'ffmpeg не найден'
const ops = await import('../src/ops.js')

test('длина клипа делится на скорость', () => {
  assert.equal(clipLength({ in: 0, out: 4 }), 4)
  assert.equal(clipLength({ in: 1, out: 5, speed: 2 }), 2)
  assert.equal(clipLength({ in: 0, out: 2, speed: 0.5 }), 4)
})

test('atempo: цепочка для скоростей вне 0.5–2', () => {
  assert.deepEqual(tempoChain(1), [])
  assert.deepEqual(tempoChain(1.5), ['atempo=1.500'])
  assert.deepEqual(tempoChain(4), ['atempo=2.000', 'atempo=2.000'])
  assert.deepEqual(tempoChain(0.25), ['atempo=0.500', 'atempo=0.500'])
})

test('слова на таймлайне учитывают скорость клипа', () => {
  const words = [{ text: 'раз', start: 2, end: 3 }]
  const out = wordsOnTimeline(words, [{ mediaId: 'm1', in: 0, out: 4, speed: 2 }], 'm1')
  assert.deepEqual(out, [{ text: 'раз', start: 1, end: 1.5 }])
})

test('скорость клипа: проверка границ и разрез по таймлайну', { skip }, async () => {
  const file = makeVideo(dir, 'a.mp4', 4)
  await ops.newProject('speed-test')
  const media = await ops.importMedia(file)
  const clip = ops.addClip(media.id, 0, 4)
  assert.throws(() => ops.setClip(clip.id, { speed: 9 }), /Скорость/)
  ops.setClip(clip.id, { speed: 2 })
  const [left, right] = ops.split(clip.id, 1)
  assert.equal(left.out, 2)
  assert.equal(right.in, 2)
  assert.equal(right.speed, 2)
})

test('scaleSpeed сдвигает подписи и оверлеи', { skip }, async () => {
  const file = makeVideo(dir, 'b.mp4', 4)
  await ops.newProject('speed-all')
  const media = await ops.importMedia(file)
  ops.addClip(media.id, 0, 4)
  ops.addText({ start: 2, end: 4, text: 'привет' })
  ops.scaleSpeed(2)
  const project = ops.getProject()
  assert.equal(project.tracks[0].clips[0].speed, 2)
  assert.deepEqual([project.texts[0].start, project.texts[0].end], [1, 2])
  assert.throws(() => ops.scaleSpeed(3), /вне пределов/)
  ops.scaleSpeed(0.5)
  assert.equal(ops.getProject().tracks[0].clips[0].speed, undefined)
})

test('экспорт: длительность и звук учитывают скорость', { skip }, async () => {
  const file = makeVideo(dir, 'c.mp4', 4)
  await ops.newProject('speed-render')
  const media = await ops.importMedia(file)
  const clip = ops.addClip(media.id, 0, 4)
  ops.setClip(clip.id, { speed: 2 })
  const out = path.join(dir, 'out.mp4')
  await ops.render({ output: out, width: 160, height: 284, fps: 30, crf: 30, preset: 'ultrafast' })
  const info = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', out]),
  )
  assert.ok(Math.abs(Number(info.format.duration) - 2) < 0.15, `duration ${info.format.duration}`)
})

test('фильтры клипа: проверка и попадание в команду экспорта', { skip }, async () => {
  const file = makeVideo(dir, 'd.mp4', 2)
  await ops.newProject('clip-filters')
  const media = await ops.importMedia(file)
  const clip = ops.addClip(media.id, 0, 2)
  assert.throws(() => ops.setClip(clip.id, { vfilters: 'reverse' }), /недоступен/)
  assert.throws(() => ops.setClip(clip.id, { vfilters: 'movie=/etc/passwd' }), /запрещён/)
  assert.throws(() => ops.setClip(clip.id, { vfilters: 'eq=contrast=1.2;hue=s=0' }), /одна цепочка/)
  ops.setClip(clip.id, { vfilters: 'eq=saturation=0', afilters: 'volume=0.5' })
  assert.equal(ops.getProject().tracks[0].clips[0].vfilters, 'eq=saturation=0')
  const out = path.join(dir, 'filtered.mp4')
  await ops.render({ output: out, width: 160, height: 284, fps: 30, crf: 30, preset: 'ultrafast' })
  const pix = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-i',
      out,
      '-frames:v',
      '1',
      '-vf',
      'format=rgb24,crop=2:2:80:140',
      '-f',
      'rawvideo',
      '-',
    ],
    { encoding: 'buffer' },
  )
  assert.ok(Math.abs(pix[0] - pix[1]) < 6 && Math.abs(pix[1] - pix[2]) < 6, 'кадр должен быть серым')
  ops.setClip(clip.id, { vfilters: null })
  assert.equal(ops.getProject().tracks[0].clips[0].vfilters, undefined)
})

test('экспорт: кодеки и несовместимые сочетания', { skip }, async () => {
  const file = makeVideo(dir, 'e.mp4', 1)
  await ops.newProject('codecs')
  const media = await ops.importMedia(file)
  ops.addClip(media.id, 0, 1)
  const small = { width: 160, height: 284, fps: 30, crf: 35, preset: 'ultrafast' }
  await assert.rejects(
    () => ops.render({ ...small, output: path.join(dir, 'v.mp4'), videoCodec: 'libvpx-vp9' }),
    /webm/,
  )
  await assert.rejects(
    () => ops.render({ ...small, output: path.join(dir, 'p.mp4'), videoCodec: 'prores_ks' }),
    /mov/,
  )
  for (const [name, codec] of [
    ['h.mp4', 'libx265'],
    ['v.webm', 'libvpx-vp9'],
  ]) {
    const out = path.join(dir, name)
    await ops.render({ ...small, output: out, videoCodec: codec })
    const info = await ops.probeFile({ path: out })
    assert.equal(info.streams.find((s) => s.type === 'video').codec, codec === 'libx265' ? 'hevc' : 'vp9')
  }
})

test('смена скорости клипа сдвигает подписи и оверлеи после него', { skip }, async () => {
  const file = makeVideo(dir, 'b.mp4', 4)
  await ops.newProject('speed-follow')
  const media = await ops.importMedia(file)
  const a = ops.addClip(media.id, 0, 4)
  ops.addClip(media.id, 0, 4)
  const text = ops.addText({ text: 'привет', start: 5, end: 7 })
  const inside = ops.addText({ text: 'внутри', start: 1, end: 3 })
  ops.setClip(a.id, { speed: 2 })
  const texts = ops.getProject().texts
  assert.equal(texts.find((t) => t.id === text.id).start, 3)
  assert.equal(texts.find((t) => t.id === text.id).end, 5)
  assert.equal(texts.find((t) => t.id === inside.id).start, 0.5)
  assert.equal(texts.find((t) => t.id === inside.id).end, 1.5)
})

test('кадр: в окно попадают только нужные куски клипов', async () => {
  const { framePlan } = await import('../src/ops/render.js')
  const clip = (inn, out, speed, extra = {}) => ({
    path: 'x',
    in: inn,
    out,
    speed,
    fadeIn: 0,
    fadeOut: 0,
    ...extra,
  })
  const planned = {
    main: [clip(0, 10, 1), clip(0, 10, 2), clip(5, 15, 1)],
    overlays: [clip(0, 10, 1, { start: 14 })],
    duration: 25,
  }
  const win = framePlan(planned, 12)
  assert.equal(win.from, 11)
  assert.equal(win.main.length, 1)
  assert.deepEqual([win.main[0].seek, win.main[0].in, win.main[0].out], [1, 1, 3.08])
  assert.equal(win.overlays.length, 0)
  assert.equal(framePlan({ ...planned, duration: 40 }, 30), null)
})

test('перенос между дорожками сохраняет скорость и фильтры, позицию считает по длине', { skip }, async () => {
  const file = makeVideo(dir, 'move.mp4', 6)
  await ops.newProject('move-speed')
  const media = await ops.importMedia(file)
  const first = ops.addClip(media.id, 0, 3)
  const second = ops.addClip(media.id, 3, 6)
  ops.setClip(first.id, { speed: 2 })
  ops.setClip(second.id, { speed: 1.5, vfilters: 'eq=brightness=0.1' })
  const moved = ops.moveClipToTrack(second.id, 'overlay2')
  assert.equal(moved.speed, 1.5)
  assert.equal(moved.vfilters, 'eq=brightness=0.1')
  // раньше позиция брала out-in без скорости: 3 с вместо 1,5 с
  assert.equal(moved.start, 1.5)
  const back = ops.moveClipToTrack(second.id, 'main')
  assert.equal(back.speed, 1.5)
})
