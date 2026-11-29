import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { useTempData } from './helpers.js'

useTempData()
const ops = await import('../src/ops.js')

test('новый проект открывается вкладкой и не затирает прежний', () => {
  const first = ops.tabsInfo().active
  ops.addText({ text: 'в первом', start: 0, end: 1 })
  ops.newProject('второй', { activate: false })
  const info = ops.tabsInfo()
  assert.deepEqual(info.open, [first, 'второй'])
  assert.equal(info.active, first)
  assert.equal(ops.getProject().texts.length, 1)
  assert.equal(
    ops.runIn('второй', () => ops.getProject().texts.length),
    0,
  )
})

test('правки и undo идут в свой проект', () => {
  ops.runIn('второй', () => ops.addText({ text: 'во втором', start: 0, end: 1 }))
  assert.equal(ops.getProject().texts.length, 1)
  assert.equal(
    ops.runIn('второй', () => ops.getProject().texts.length),
    1,
  )
  ops.runIn('второй', () => ops.undo())
  assert.equal(
    ops.runIn('второй', () => ops.getProject().texts.length),
    0,
  )
  assert.equal(ops.getProject().texts.length, 1)
})

test('параллельные задачи не путают проекты', async () => {
  const work = (name, text) =>
    ops.runIn(name, async () => {
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20))
      ops.addText({ text, start: 0, end: 1 })
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20))
      return ops.getProject().texts.map((item) => item.text)
    })
  const [second, first] = await Promise.all([work('второй', 'B'), work(ops.tabsInfo().open[0], 'A')])
  assert.deepEqual(second, ['B'])
  assert.deepEqual(first, ['в первом', 'A'])
})

test('loadProject переключает активную вкладку, closeProject закрывает', () => {
  const [first] = ops.tabsInfo().open
  ops.loadProject('второй')
  assert.equal(ops.tabsInfo().active, 'второй')
  const closed = ops.closeProject('второй')
  assert.equal(closed.name, first)
  assert.deepEqual(ops.tabsInfo().open, [first])
  // файл остался: проект можно открыть снова с теми же данными
  ops.loadProject('второй', { activate: false })
  assert.equal(
    ops.runIn('второй', () => ops.getProject().texts.length),
    1,
  )
  assert.equal(ops.tabsInfo().active, first)
})

test('сохранить как переносит вкладку под новое имя', () => {
  ops.runIn('второй', () => ops.saveProjectAs('третий'))
  const info = ops.tabsInfo()
  assert.equal(info.open.includes('третий'), true)
  assert.equal(info.open.includes('второй'), false)
  assert.equal(
    ops.runIn('третий', () => ops.getProject().name),
    'третий',
  )
})

test('у каждого проекта своё превью, имя проверяется', () => {
  assert.notEqual(ops.previewFile('третий'), ops.previewFile(ops.tabsInfo().active))
  assert.equal(existsSync(ops.previewFile('третий')), false)
  assert.throws(() => ops.runIn('../x', () => 1), /Некорректное имя/)
  assert.throws(() => ops.requireProject('нет-такого'), /не найден/)
  assert.throws(() => ops.closeProject('нет-такого'), /не открыт/)
})
