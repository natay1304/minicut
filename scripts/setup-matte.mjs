#!/usr/bin/env node
// Устанавливает всё для маски человека: python-окружение с rembg и модель сегментации.
//   npm run setup:matte                    окружение + модель u2net_human_seg (~170 МБ, пакеты ещё ~0,3 ГБ)
//   npm run setup:matte -- --model silueta другая модель (silueta ~45 МБ, u2net, isnet-general-use)
//   npm run setup:matte -- --check         только показать состояние, ничего не менять
//   npm run setup:matte -- --yes           без вопроса (для запуска не в терминале)
import readline from 'node:readline/promises'
import { DEFAULT_MODEL, matteHome, matteStatus } from '../src/matte/engine.js'
import {
  MODEL_SIZES,
  findInstaller,
  installEnvironment,
  installModel,
  installerHint,
} from '../src/matte/setup.js'

const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const valueOf = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const model = valueOf('--model') || DEFAULT_MODEL

const status = matteStatus(model)
console.log(`Система: ${process.platform} ${process.arch}. Папка minicut для маски: ${matteHome()}`)
console.log(`Python-окружение: ${status.python ? `есть (${status.python})` : 'не создано'}`)
console.log(`Модель ${model}: ${status.model ? `есть (${status.model})` : 'не скачана'}`)

if (flag('--check')) process.exit(status.ready ? 0 : 1)
if (status.ready) {
  console.log('Всё уже установлено.')
  process.exit(0)
}

let installer = null
if (!status.python) {
  installer = findInstaller()
  if (!installer) {
    console.error(`Не нашёл, чем создать окружение. ${installerHint()}`)
    process.exit(1)
  }
}

const steps = []
if (!status.python) {
  steps.push(
    installer.kind === 'uv'
      ? 'создать окружение через uv (python 3.12) и поставить rembg, onnxruntime'
      : `создать окружение через ${installer.python} и поставить rembg, onnxruntime`,
  )
}
if (!status.model) steps.push(`скачать модель ${model} ${MODEL_SIZES[model] || ''}`)
console.log(`\nСейчас будет: ${steps.join('; ')}.`)

if (!flag('--yes')) {
  if (!process.stdin.isTTY) {
    console.error('Запуск не в терминале: добавьте --yes, чтобы подтвердить установку.')
    process.exit(2)
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  const answer = (await rl.question('Продолжить? [Y/n] ')).trim().toLowerCase()
  rl.close()
  if (answer && !['y', 'yes', 'д', 'да'].includes(answer)) {
    console.log('Отменено.')
    process.exit(0)
  }
}

try {
  if (!status.python) await installEnvironment(installer)
  if (!status.model) await installModel(model)
} catch (err) {
  console.error(`\nНе получилось: ${err.message}`)
  process.exit(1)
}
console.log(
  matteStatus(model).ready ? '\nГотово: маска доступна.' : '\nУстановка прошла, но модель не найдена.',
)
