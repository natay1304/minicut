# minicut

**English** · [Русский](README.ru.md)

A small local web video editor for vertical videos (reels, 1080×1920). Cut on a timeline by hand, or let Claude do it for you through MCP: both work on the same project, live.

![minicut](docs/screenshot.jpg)

[![CI](https://github.com/natay1304/minicut/actions/workflows/ci.yml/badge.svg)](https://github.com/natay1304/minicut/actions/workflows/ci.yml)

## Features
- Main track (ripple) plus up to 30 overlay tracks
- Hide any overlay track to compare with and without a layer (left out of the preview and the export, clips stay)
- Per-clip scale, position, volume, mute and fades; multi-select, snapping, undo/redo (100 steps)
- **Crop tool** (button «Кадрировать» on the preview): drag the sides of a clip's frame, pan and zoom the picture inside it; presets for full frame, top half and bottom half
- **Split screen**: a clip can cover only part of the canvas (`region`), so two videos share one frame; the preview matches the export exactly
- Text and subtitles with styles, `.srt` and `.ass` import
- Silence removal
- **Project tabs**: open several projects at once and switch like browser tabs; each keeps its own playhead and undo history, and a dot shows that a project changed in the background. Claude sessions work on separate projects at the same time, so you can check one while it edits another
- Resizable panels (library, properties, timeline): drag the dividers, double-click resets
- **Local speech recognition** (whisper.cpp): transcript with word timings, find phrases, detect repeated takes, cut by text, captions from the transcript. Nothing leaves your machine (details: [docs/SPEECH.md](docs/SPEECH.md), in Russian)
- **Person matte** (rembg, local): `matte_person` cuts the person out of a clip and puts the result on a new top overlay track, so graphics on lower tracks go behind them. Runs in the background with progress in the editor (details: [docs/MATTE.md](docs/MATTE.md), in Russian)
- ffmpeg export with progress, cancel and a fast low-quality preview
- MCP server (stdio): everything the UI does is available to Claude
- Local only: no accounts, no cloud, nothing leaves your machine

## Requirements
- Node.js 20+
- ffmpeg and ffprobe in `PATH` (`brew install ffmpeg` on macOS)

## Quick start
```bash
git clone https://github.com/natay1304/minicut.git
cd minicut
npm install
npm start    # http://127.0.0.1:4317
```
On macOS you can also double-click `scripts/start.command`. Developed and tested on macOS; Linux and Windows should work (Node + ffmpeg) but are untested.

## Use it with Claude (MCP)
```bash
npm run mcp:install                # print the config with your absolute paths
npm run mcp:install -- --code      # register in Claude Code
npm run mcp:install -- --desktop   # add to Claude Desktop / Cowork (backs up your config)
```
Restart the app, then ask Claude: *"Import `/path/to/talk.mp4`, remove the pauses and put it on the main track."* You watch the result live at http://127.0.0.1:4317. The MCP server starts the editor by itself if it isn't running. Setup, examples, tools and troubleshooting: [docs/MCP.en.md](docs/MCP.en.md) (also [in Russian](docs/MCP.md)); the full tool table is in [docs/API.md](docs/API.md) (Russian).

Main tools: `get_project`, `import_media`, `add_clip`, `split`, `trim`, `set_clip`, `move_clip_to_track`, `add_text`, `import_subtitles`, `transcribe`, `find_repeats`, `cut_source_range`, `remove_silence`, `matte_person`, `get_frame`, `preview`, `render`, `undo`. Each Claude session works on its own project tab, so you can check one project while Claude edits another.

## Limitations
- Speech recognition needs a one-time setup (`npm run setup:speech`, about 570 MB for the default model) and is tested on macOS; the Windows setup is automated but not tested on a real machine.
- The person matte needs a one-time setup (`npm run setup:matte`: a Python environment with rembg plus a 170 MB model, uv or Python 3.10+ required) and is slow on CPU (about 0.4 s per frame); tested on macOS only.
- The HTTP API has no authentication. It binds to `127.0.0.1` only; never expose it to a network.
- Homebrew's ffmpeg has no libass/drawtext, so captions are rendered to a PNG track (fonts ship in `public/fonts`).
- The UI is desktop-only for now (mouse, wide screen). The mobile layout has not been tested. There are no automated UI tests.
- Most documentation under `docs/` is in Russian for now. Translations are welcome.

## Configuration (environment variables)
| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4317` | server port (binds to `127.0.0.1` only) |
| `MINICUT_DATA` | `./data` | projects, previews and temp files |
| `MINICUT_ROOTS` | home and temp folders | folders you may import from and export to (separate with `:`) |
| `MINICUT_HOME` | `~/.minicut` | speech and matte tools and models |
| `MINICUT_MATTE_PYTHON` | | Python with rembg, if you don't use `npm run setup:matte` |
| `MINICUT_LOG` | `info` | `debug`, `info`, `warn`, `error` |

## Security
Only `127.0.0.1`/`localhost` are accepted: foreign `Host` and `Origin` headers are rejected, `POST` accepts JSON only, import and export are limited to `MINICUT_ROOTS`, hidden folders (`~/.ssh` etc.) are blocked and file extensions are checked. See [SECURITY.md](SECURITY.md).

## Development
```bash
npm test           # node:test, data is isolated in a temp folder
npm run lint       # ESLint
npm run format     # Prettier
```
See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## License
MIT
