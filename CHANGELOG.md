# Changelog

## Unreleased

- Up to 30 overlay tracks (was 10)
- Tracks by mouse: a "+ new track" row above the timeline (click to add, or drop a clip on it to create the track and move the clip in one step); the × on any overlay track except the first deletes it, asking first when it has clips (`removeOverlayTrack` takes `force`)
- Speed field sets the speed you want for all clips (it shows the current one) instead of a multiplier
- Preview draws `fade` filters
- Preview matches the export: `crop`, `pad` and numeric `scale` in a clip's `vfilters` are now drawn in the preview (a screen recording cropped and moved to the bottom half no longer shows uncropped), and when paused on a clip with `vfilters` the preview shows the exact frame rendered by the same ffmpeg graph as the export (appears about 2 s after stopping)
- Export: overlays (including the person cut-outs) no longer drift against the main track. Main-track clips are snapped to the frame grid by cumulative time instead of each clip rounding its own frame count (the main track used to run late by a frame or two over many clips), and overlay frames are aligned to main frames exactly (the overlay filter showed them one frame early)
- Join clips: `join_clips` renders all main-track clips, or a consecutive part of them (`clipIds`), into one video file (trims, speed, volume, filters baked in) and replaces them with a single clip; `replace: false` only creates the file
- Make a clip longer than its file: `extend_clip` (and the "Удлинить" field in the clip panel) holds the last frame up to the wanted length, keeps alpha in webm and pads audio with silence. Pictures (png, jpg, webp, gif) can now be imported: they become a 5 s clip that `extend_clip` stretches as long as needed
- Subtitles: "Удалить все" and "Пересоздать из речи" buttons in the Text panel; MCP tools `clear_texts` and `regenerate_subtitles`
- Preview shows colour filters: `vfilters` with `eq`, `colorbalance`, `curves` (presets and points), `hue=s` and `vignette` are drawn in the preview through an SVG filter, so the colour grade is visible right away and matches the export closely (an approximation; timed zoom and other filters still show only in the export, the preview says so next to the clip name)
- Export colour: clips are converted to limited-range BT.709 and the file is tagged, so QuickTime no longer shows full-range camera footage with extra contrast
- Mute a track: a speaker button on every track (including main) silences it in the preview and the export without touching clip volume or mute settings. MCP `set_track` takes `muted` (and `hidden`, each optional)
- Several projects can export at once: the export dialog closes on start, tabs stay usable, progress and buttons follow the active tab, and a result window reports the finished file. The server log has `export start/done/failed` lines
- Hide tracks: a dot next to an overlay track's name hides it from the preview, `get_frame` and the export while its clips stay on the timeline (the project length follows the visible tracks). MCP tool `set_track { track, hidden }`; the main track can't be hidden
- Empty overlay tracks are removed: a track that a move or delete just emptied disappears on its own (the first overlay track stays, and a track you added yourself is not touched). New tool `remove_empty_tracks` cleans up older leftovers
- Fix: moving a clip to another track (`move_clip_to_track`) dropped its `speed`, `vfilters` and `afilters` and placed it using the unsped length. Both are kept now
- Person matte: `clipIds` mattes several clips in one call, and consecutive pieces share one matte track instead of one track each; the matte plays at the source clip's speed
- Docs: English MCP guide (`docs/MCP.en.md`), tool table, projects and tabs for parallel sessions, a "graphics behind the person" recipe, troubleshooting for stale MCP processes
- Person matte: MCP tool `matte_person` (plus `matte_status` and `cancel_matte`) cuts a person out of a clip locally with rembg and puts the result on a new top overlay track, at the same position, crop and speed, so graphics on lower tracks sit behind the person. `mode: "cutout"` gives a transparent `.webm`, `mode: "matte"` a black-and-white mask video. Runs in the background with progress in the editor status line; a repeat run of the same range reuses the saved file. One-time setup: `npm run setup:matte` (docs/MATTE.md)
- Project tabs: open several projects at once and switch between them like browser tabs (click, × or middle click to close, `+` to open or create, Alt+1…9 and Alt+[ / ] to switch). Each tab keeps its own playhead, selection and undo history. A dot on a tab means that project changed in the background
- Several sessions can edit different projects at the same time: every MCP session works on its own project, `new_project` and `load_project` open a tab without taking the user's focus. The HTTP API takes the project from the `X-Project` header or `?project=`
- Each project has its own preview file and its own export slot (two projects can render at once)

## 0.3.1

- Subtitle color: «Цвет — всем стилям» button; captions snap to each other and no longer overlap while dragging
- Delete key removes the selected caption (click it on the caption lane first)
- Clip panel: speed is at the top and in the heading (×N); project speed shows the current value; changing the speed of a main-track clip now moves the captions and overlay starts with the video (before, they stayed on the old timeline and drifted)

## 0.3.0

- Clip speed (0.25 to 4): field and presets (0.5× to 4×) in the clip panel, ×N badge on the timeline; project-wide speed change (`scale_speed`, form next to «Убрать паузы»); captions and overlays follow
- Per-clip ffmpeg filter chains (`vfilters`, `afilters`) applied in export and preview
- Export codecs: H.265, VP9 (.webm), ProRes (.mov) and a target bitrate
- MCP: `get_frame` and `get_media_frame` (look at the result), `probe`, `ffmpeg_help`, `ffmpeg_run` (build new files with ffmpeg inside the safe folders, with filter and path restrictions)

## 0.2.0

- Crop and shift a clip with the mouse on the preview: drag the frame, pan inside it, scroll to zoom
- Clip `region`: cover part of the frame instead of the whole canvas (full frame, top half, bottom half, or custom `{x,y,w,h}`), so two videos can split the screen
- Local speech recognition with whisper.cpp: `transcribe`, `get_transcript`, `find_in_transcript`, `find_repeats`, `cut_source_range`, `subtitles_from_transcript`, a transcript panel in the editor, and `npm run setup:speech` for macOS, Windows and Linux
- The API and events send `wordCount` instead of every word
- Subtitles get their own lane on the timeline: drag a caption to move it, drag its edges to change start and end (snaps to clip edges and the playhead)
- Export path field suggests folders and finished videos in a dropdown while you type, and remembers the last folder
- The preview now places the picture exactly like the export (no black bands that the export does not have)
- Panels can be resized with the mouse (library width, properties width, timeline height); sizes are remembered, double-click resets

## 0.1.0

First public release.

- Local web editor for vertical videos (1080×1920): main track plus up to 10 overlay tracks, trim, split, snap, multi-select, undo/redo
- Per-clip scale, position, volume, mute and fades; text and subtitles (`.srt`, `.ass`) with styles; silence removal; multiple projects
- ffmpeg export with progress and cancel, fast preview; captions rendered with bundled fonts (Cormorant, Manrope, JetBrains Mono)
- HTTP API and MCP server for Claude (`npm run mcp:install`)
- Local-only security model: Host/Origin checks, JSON-only POST, path allow-list
- Tests (node:test), ESLint, Prettier, CI
