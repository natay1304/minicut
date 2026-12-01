# Connect Claude to minicut (MCP)

**English** · [Русский](MCP.md)

The MCP server gives Claude the same operations the editor has: import, cutting, overlays, captions, export. You watch the result live in the browser while Claude edits the project through tools.

```
Claude ──MCP (stdio)──► src/mcp.js ──HTTP──► minicut (http://127.0.0.1:4317) ◄── browser
```

## 1. Install
You need Node 20+ and ffmpeg (`brew install ffmpeg`), then in the project folder:

```bash
npm install
npm run mcp:install              # print the config and commands with your absolute paths
npm run mcp:install -- --code    # register in Claude Code (all folders)
npm run mcp:install -- --desktop # add to Claude Desktop and Cowork (backs up your config)
```

The script fills in the absolute paths to `node` and this copy's `src/mcp.js`. By hand:

- **Claude Code:** `claude mcp add --scope user minicut -- /path/to/node /path/to/minicut/src/mcp.js`. The project folder already has a `.mcp.json`, so MCP connects by itself there.
- **Claude Desktop and Cowork:** add an `mcpServers` block to `claude_desktop_config.json` (on macOS it is in `~/Library/Application Support/Claude/`), then quit and reopen the app completely:
  ```json
  { "mcpServers": { "minicut": { "command": "/absolute/path/to/node", "args": ["/absolute/path/to/minicut/src/mcp.js"] } } }
  ```
- **Any other MCP client:** `node /path/to/minicut/src/mcp.js`, stdio transport.

Use the absolute path to `node`: apps don't see `nvm` and can't find a bare `node`. `which node` shows it. Re-run `npm run mcp:install` after changing the Node version.

## 2. Check it works
1. In a new Claude session ask: "Show me the minicut project". Claude calls `get_project`.
2. Open http://127.0.0.1:4317. If the server isn't running, MCP starts it at the first call and stops it with the client. To keep the editor running on its own, run `npm start` first; MCP will connect to it.
3. Claude's edits appear in the browser at once, no reload.

## 3. What to ask for
Examples:
- "Import `/Users/me/Videos/talk.mp4`, remove the pauses and put it on the main track."
- "Add `/Users/me/Videos/graphic.webm` on the second track from second 3, scale 0.5, top right."
- "Load the subtitles from `/Users/me/Videos/talk.srt` and move the `sub` style higher."
- "Transcribe the video, find repeated takes, keep the last ones and make subtitles" (run `npm run setup:speech` once first).
- "Cut the person out of this clip and put the infographic behind them" (run `npm run setup:matte` once first, see [MATTE.md](MATTE.md), in Russian).
- "Make a quick preview"; the final `render` only after you say so.

Claude gets short instructions automatically (the server's `instructions` field). The key rules:
- projects are open as tabs; each Claude session works on its own project (the one active at its first call, or one created with `new_project` / `load_project`), and your tabs don't switch, so you can watch one project while Claude edits another;
- times are in seconds; tracks are `main` (clips play one after another) and `overlay` … `overlay30` (a clip sits at `start`, a higher number draws on top);
- `get_project` first, then small steps and a check after each; every change can be undone with `undo`;
- `scale: 1` covers the canvas, `x` and `y` are offsets in canvas fractions, `volume` is 0 to 2;
- export only when asked, to a `.mp4` path inside the allowed folders.

## 4. Projects, tabs and parallel work
Projects are open as tabs in the editor. Each Claude session (a chat in Claude Code, Cowork or Desktop) starts its own MCP process and binds to **one** project: the tab that was active at its first call, or the one made by `new_project` or opened by `load_project`. From then on it edits only that project, even if you switch tabs. `new_project` and `load_project` open a tab without taking your focus: a red dot appears next to a tab's name when its project changes in the background.

So you can watch and edit one project yourself while Claude cuts another, and two chats can edit two different projects at once. Two chats in the same project work too, but their edits mix: a project has one history and one `undo`.

## 5. Person matte and "behind the person"
`matte_person` cuts the person out of a clip and puts the result on a new top overlay track. One-time setup: `npm run setup:matte`; details and speed in [MATTE.md](MATTE.md) (Russian). To get graphics behind a person:

1. Call `matte_person` with the `clipId` of the clip that shows the person (or `clipIds` for several pieces: they go one after another onto a single matte track, and each clip's speed is kept). It returns at once and works in the background: poll `matte_status` (percent, then "done" with the id of the new clip). Start with a short piece, about 0.4 s per frame.
2. Put the graphic, infographic or card on a track **below** the top one (`move_clip_to_track`, `set_clip` with `start`). Whatever is lower is drawn behind the person.
3. Check the result with `get_frame` at the second you care about.

Note: captions from the Text panel (`add_text`) are always drawn above every track and never go behind the person. A title that must sit behind the person has to be a clip (for example a transparent `.webm` with the text) on a lower track.

## 6. Tools
Full list with the matching HTTP operations: [API.md](API.md) (Russian).

| Group | Tools |
| --- | --- |
| Project | `get_project`, `list_projects`, `new_project`, `load_project`, `save_project_as`, `set_canvas`, `undo`, `redo` |
| Clips and tracks | `import_media`, `add_clip`, `split`, `trim`, `remove_clip(s)`, `move_clip`, `move_clip_to_track`, `set_clip(s)`, `scale_speed`, `add_overlay_track`, `remove_overlay_track`, `remove_empty_tracks`, `set_track` (hide or show a track) |
| Captions | `add_text`, `set_text`, `remove_text`, `set_style`, `import_subtitles`, `import_transcript` |
| Speech | `speech_status`, `transcribe`, `cancel_transcribe`, `get_transcript`, `find_in_transcript`, `find_repeats`, `cut_source_range`, `subtitles_from_transcript` |
| Pauses | `detect_silence`, `remove_silence` |
| Matte | `matte_person`, `matte_status`, `cancel_matte` |
| Look | `get_frame`, `get_media_frame`, `probe`, `preview` |
| ffmpeg | `ffmpeg_help`, `ffmpeg_run` |
| Export | `render`, `cancel_render` |

### ffmpeg through MCP
Claude can use ffmpeg without the UI, but only through vetted tools (minicut builds the command, there is no shell):

| Tool | What it does |
| --- | --- |
| `get_frame` | the project frame at a timeline second, exactly as exported (layout, crop, captions), JPEG. Claude checks its own edit by eye |
| `get_media_frame` | a frame of a source file or a project's media |
| `probe` | file info: format, duration, streams, codecs |
| `ffmpeg_help` | what ffmpeg can do on this computer: filters, codecs, formats, a filter's options |
| `set_clip` with `speed`, `vfilters`, `afilters` | clip speed (0.25–4) and ffmpeg filter chains on a clip: color, blur, denoise, compressor and so on. Applied in export and the quick preview |
| `scale_speed` | speed the whole project up or down by N, with captions and overlays following |
| `ffmpeg_run` | build a new file: stabilize, color grade, music, generated backgrounds, conversion, GIF. The result can go straight into the library (`importAs`) |
| `render` with `videoCodec`, `videoBitrate` | H.264 (default), H.265, VP9 (.webm), ProRes (.mov) |

Safety limits of `ffmpeg_run` and clip filters:
- inputs and output only inside the allowed folders (`MINICUT_ROOTS`), no hidden ones;
- an existing file is not overwritten without `overwrite: true`, project sources are never overwritten;
- no network and no `file:`, `http:`, `concat:` protocols; filters that read files or run commands (`movie`, `subtitles`, `lut3d`, `sendcmd` and others) and the `textfile`, `fontfile` options are blocked;
- clips can't use duration-changing filters (`trim`, `fps`, `reverse`, `atempo`…): use `speed`;
- one ffmpeg job per project at a time; `cancel_render` stops it; the default timeout is 20 minutes;
- audio-only results can't be placed on the timeline yet (only video goes into the library).

## 7. Troubleshooting
| Symptom | Cause and what to do |
| --- | --- |
| No minicut tools | The app wasn't fully restarted, or the config has no absolute path to `node`. Run `npm run mcp:install` and restart the app. |
| New tools (matte, tabs) are missing | The MCP process started before the update and keeps its old tool list. Quit the app completely (⌘Q on macOS) and reopen it; in Claude Code start a new session. |
| `matte_person`: "Не установлено…" (not installed) | Run `npm run setup:matte` once (needs uv or Python 3.10+); check with `npm run setup:matte -- --check`. |
| "server is not reachable" | Port 4317 is taken by another process or the server crashed. Check `lsof -i :4317` and the MCP log in the client window, or set another port with `PORT` in the config's `env`. |
| "outside allowed folders" | The file is outside the home and temp folders. Add the folder to `MINICUT_ROOTS` (separated with `:`) in the config's `env`. |
| Hidden folder | Paths through dot-folders (`~/.ssh`, `~/.config`) are blocked on purpose. |
| Cowork can't see a file | Cowork runs in an isolated environment: give Claude paths on your Mac, MCP runs on the host. |
| Edits don't show in the browser | Another port is open, or the tab lost its connection: reload the page. |

Variables in the client config:
```json
"minicut": { "command": "...", "args": ["..."], "env": { "PORT": "4318", "MINICUT_ROOTS": "/Users/me/Videos:/tmp" } }
```

## 8. Security
The server listens on `127.0.0.1` only, checks `Host` and `Origin`, and limits import and export to `MINICUT_ROOTS`. Never forward the port: the API has no authentication.
