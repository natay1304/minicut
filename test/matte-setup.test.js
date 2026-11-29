import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { useTempData } from './helpers.js'

useTempData()
process.env.MINICUT_HOME = mkdtempSync(path.join(os.tmpdir(), 'minicut-home-'))
delete process.env.MINICUT_MATTE_PYTHON
const engine = await import('../src/matte/engine.js')
const ops = await import('../src/ops.js')

test('без окружения маска не готова и подсказывает команду установки', () => {
  const status = engine.matteStatus()
  assert.equal(status.ready, false)
  assert.equal(status.missing.length, 2)
  assert.match(status.hint, /setup:matte/)
})

test('matte без установки отвечает понятной ошибкой, не запускает задачу', async () => {
  ops.addText({ text: 'x', start: 0, end: 1 })
  await assert.rejects(() => ops.matte({ clipId: 'c1' }), /setup:matte/)
  await assert.rejects(() => ops.matte({}), /clipId/)
  await assert.rejects(() => ops.matte({ clipId: 'c1', mode: 'x' }), /cutout или matte/)
  await assert.rejects(() => ops.matte({ clipId: 'c1', size: 50 }), /size/)
  assert.equal(ops.matteState().running, null)
  assert.throws(() => ops.cancelMatte(), /не считается/)
})

test('размеры: рабочий для нейросети и выходной не больше maxSide, чётные', () => {
  const sizes = engine.matteSizes(1080, 1920, { size: 640, maxSide: 1920 })
  assert.deepEqual(sizes.work, { width: 360, height: 640 })
  assert.deepEqual(sizes.out, { width: 1080, height: 1920 })
  const big = engine.matteSizes(3840, 2160, { size: 640, maxSide: 1920 })
  assert.deepEqual(big.out, { width: 1920, height: 1080 })
  assert.equal(big.work.width % 2, 0)
  assert.equal(engine.matteSizes(100, 50).out.width, 100)
})

test('аргументы ffmpeg: вырезка с альфой в vp9, маска в h264', () => {
  const base = {
    source: '/v.mp4',
    from: 2,
    duration: 3,
    fps: 30,
    work: { width: 360, height: 640 },
    out: { width: 1080, height: 1920 },
  }
  const cut = engine.matteArgs({ ...base, mode: 'cutout', output: '/o.webm' })
  assert.ok(cut.decode.includes('rawvideo') && cut.decode.includes('rgb24'))
  assert.ok(cut.encode.join(' ').includes('alphamerge'))
  assert.ok(cut.encode.includes('libvpx-vp9') && cut.encode.includes('yuva420p'))
  assert.equal(cut.encode.at(-1), '/o.webm')
  const mask = engine.matteArgs({ ...base, mode: 'matte', output: '/o.mp4' })
  assert.ok(mask.encode.includes('libx264'))
  assert.equal(mask.encode.join(' ').includes('alphamerge'), false)
})
