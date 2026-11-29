// Установка окружения для маски: python-окружение с rembg и модель сегментации человека.
// Используется командой npm run setup:matte. Предпочитает uv (сам ставит нужный python),
// иначе берёт python 3.10+ из PATH.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { DEFAULT_MODEL, matteHome, modelsDir, validModel, venvDir, venvPython } from './engine.js'

export const MODEL_SIZES = {
  u2net_human_seg: '~170 МБ',
  silueta: '~45 МБ',
  u2net: '~170 МБ',
  'isnet-general-use': '~170 МБ',
}

const PACKAGES = ['rembg', 'onnxruntime', 'numpy', 'pillow']

function run(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', windowsHide: true, ...options })
    child.on('error', (err) => reject(new Error(`${cmd}: ${err.message}`)))
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} завершился с кодом ${code}`)),
    )
  })
}

function has(cmd, args = ['--version']) {
  return spawnSync(cmd, args, { stdio: 'ignore', windowsHide: true }).status === 0
}

/** Какой инструмент создаст окружение: 'uv', путь к python 3.10+ или null. */
export function findInstaller() {
  if (has('uv')) return { kind: 'uv' }
  for (const name of ['python3.12', 'python3.11', 'python3.10', 'python3', 'python']) {
    const out = spawnSync(name, ['-c', 'import sys;print(sys.version_info[0]*100+sys.version_info[1])'], {
      encoding: 'utf8',
      windowsHide: true,
    })
    if (out.status === 0 && Number(out.stdout.trim()) >= 310) return { kind: 'python', python: name }
  }
  return null
}

export function installerHint() {
  return 'Нужен uv (https://docs.astral.sh/uv/, brew install uv) или python 3.10+ в PATH.'
}

export async function installEnvironment(installer) {
  mkdirSync(matteHome(), { recursive: true })
  if (installer.kind === 'uv') {
    await run('uv', ['venv', '--python', '3.12', venvDir()])
    await run('uv', ['pip', 'install', '--python', venvPython(), ...PACKAGES])
    return
  }
  await run(installer.python, ['-m', 'venv', venvDir()])
  await run(venvPython(), ['-m', 'pip', 'install', '--upgrade', 'pip'])
  await run(venvPython(), ['-m', 'pip', 'install', ...PACKAGES])
}

export async function installModel(name = DEFAULT_MODEL) {
  if (!validModel(name)) throw new Error('Некорректное имя модели')
  mkdirSync(modelsDir(), { recursive: true })
  await run(venvPython(), ['-c', `from rembg import new_session; new_session('${name}')`], {
    env: { ...process.env, U2NET_HOME: modelsDir() },
  })
}
