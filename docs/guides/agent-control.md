# Local agent control on Windows

The command interface is disabled by default. To enable it while Sokuji is
already running, launch the same installed executable again with
`--agent-control`, for example `& 'C:\Program Files\Sokuji\AED Translator.exe' --agent-control`.
Electron forwards that exact-executable launch to the running app, which starts
an authenticated Windows named pipe in its current user-data directory. A
normal launch and the diagnostics-only launch do not accept general agent
commands.

To package the Windows portable app, set `AED_WINDOWS_PORTABLE=1` when running
`npm run package`. This gives the ZIP's launcher the name `AED Translator.exe`.

Run `node scripts/sokuji-agent.cjs --help` from this checkout. From a different
directory, use the absolute path to the script or install a local command shim.
Pass `--profile <user-data-dir>` or set `SOKUJI_AGENT_PROFILE` for a custom
profile. The CLI defaults to the installed Windows profile.

```powershell
sokuji-agent --json doctor
sokuji-agent status
sokuji-agent usage summary --month 2026-11
sokuji-agent credentials status
sokuji-agent notes check bailian
sokuji-agent notes check compatible
sokuji-agent logs enable
sokuji-agent start
sokuji-agent captions --limit 10
sokuji-agent stop
sokuji-agent logs list --limit 20
sokuji-agent settings open words
sokuji-agent meeting background
sokuji-agent settings status
sokuji-agent glossary import .\terms.csv
sokuji-agent glossary import .\terms.csv --apply
sokuji-agent glossary export .\terms-export.csv
```

`meeting background` reports whether the active online meeting service supports an agenda and whether a draft exists. Pipe UTF-8 text to `meeting background --stdin` to set it, or an empty string to clear it. A successful Start consumes the draft. It is kept in memory only.

`status` also reports `translationPlayback` (manual rate and the optional live
catch-up limit) and `captionViews` (main window and subtitle overlay). These
fields describe preferences, not the instantaneous output speed.

`settings open <category>` opens the selected Settings category and restores,
shows, and focuses the existing app window. Categories are `lineup`, `words`,
`accounts`, `written-models`, `models`, `audio`, `display`, `history`, `usage`, and `general`.
`settings status` reads the current category and does not focus or show the
window.

`glossary import <file>` reads a UTF-8 CSV and previews it without changing the
glossary. Add `--apply` to commit the import. The CLI reports numeric summary
fields only. `glossary export <file>` writes the current glossary as UTF-8 with
a BOM, refuses to overwrite an existing file, and prints only the output path
and byte and entry counts. CSV is sent through the existing authenticated local pipe and
is limited by its request and response frame sizes.

`usage summary` reads the current month by default. It returns current and recent
session Token counts, monthly use and the latest free-quota snapshots. It makes
no provider requests.

`start` uses incoming audio and turns off translated audio for that session.
It opens the selected provider using the app's existing configuration.
The status includes the app mode and the face-to-face phase. Incoming-audio
`start` is available from the Online Meeting mode.
Use `mode meeting` or `mode face-to-face` to open a mode while idle.
With a synthetic PCM fixture supplied at launch via `--face-replay-pcm`,
`face replay --local-speakers` exercises local speaker attribution for that
Qwen session. This does not save a preference or change the selected provider.
Face to Face uses the translation service from the meeting line-up and the microphone
selected under Settings → Audio. Choose two or three of that service's text output
languages in Face to Face. For fixture playback, `face replay --third-language de`
temporarily adds German when the service supports it and the first two slots use other languages.
Use `face start` to open that microphone and
`face stop` to release it. `status` shows the startup stage, audio frame count,
subtitle coverage and speaker numbers. In Face to Face, `faceToFace.inputPeak`
is the latest input peak on a 0–1 scale. It returns to zero after 300 ms without
audio or when capture stops. `faceToFace.peak` retains the highest PCM16
sample magnitude in the run (0–32768). With `--face-replay-pcm=<path>` at launch, `face replay` uses a 1–180 second
synthetic 24 kHz mono PCM16LE fixture with the same translation runtime. Use
`face stop` after the captions finish. The status reports how many source
turns needed a second Qwen LiveTranslate direction and the submitted PCM sample
count, alongside the recent subtitle and speaker metadata. For Qwen fixture
replays it also reports the primary connection count and each speech range's
timestamps, provider speaker ID, and displayed AED number.
Use `audio inputs` to read the selected microphone, Windows default devices,
virtual microphone output, and configured speech routes without opening an
audio stream. `participantApplications` lists the applications Windows discovered
with audio sessions. `microphoneEchoMode` reports the configured echo mode.
`participantCaptureWidened` indicates a capture covering more than one application.
The system playback mix is the default participant source. A specific app or endpoint can be selected manually.
`audio system-check` briefly opens the selected input. Pass `--endpoint-label` to measure a named physical playback device without changing the saved source.
`systemOutputForm` in `audio inputs` reports the detected system output form and transport used for the startup headphone reminder.

`voice benchmark --round 1` compares a preset, the selected fixed Qwen
voice, and per-turn voice cloning against the same synthetic sample. Add
`--first-speaker-only` to measure the first utterance with first-speaker cloning in a separate run.
Start the app with `--agent-control --voice-benchmark-pcm=<path>` and supply
one to eight seconds of 24 kHz mono PCM16LE. Use rounds 1, 2, and 3 to rotate
the order. It uses the saved Bailian key, sends the sample for translation,
and reports timings and sample counts.
Inspect `status` before starting. Start and stop only when the current request
authorizes the corresponding action.

`logs list` returns caption request metadata, including status, elapsed time
and safe error categories. It includes speech boundary and caption delta event
times without the caption contents. Capture entries report the participant
backend and the echo cancellation mode requested and applied to the microphone.
Detected echo appears as `audio.echo.warning` with cause, delay, and correlation.
`captions` omits text unless `--include-text` is
present. Use that option only when the caller intends to read the caption
content. Keep the endpoint credential files in the app profile.

`sokuji-agent configure qwen-beijing --stdin` adds Bailian Beijing to the current
profile while Sokuji is idle. Pipe one API key from a credential source into
standard input. This keeps the current provider and language pair. Use
`credentials status` to check whether OpenAI and Qwen have keys configured.
Both commands return only status information.

`sokuji-agent configure qwen-workspace --workspace <id> --stdin` selects the
dedicated Beijing workspace connection and saves its key separately in the
same profile. Pipe the company workspace key to standard input. Use
`credentials status` to check the workspace key's presence.

`sokuji-agent configure qwen-defaults` selects Qwen 3.8 LiveTranslate and
Bailian API notes in the current profile while AED is idle. It preserves the selected notes model.
It keeps the selected Qwen connection and saved credentials. `status` reports
the selected translation and notes services and the Qwen models when selected.

`notes check` runs the built-in synthetic transcript through a configured notes
service. It leaves the notes provider and meeting settings as selected, and
does not write a history record. It may incur model usage at the chosen service.

Commands emit one JSON object. Success is `{"ok":true,"data":...}` with exit
status 0. Failure is `{"ok":false,"error":{"code":"...","message":"..."}}`
with exit status 1. A missing endpoint usually means the app was launched
without the flag or the CLI is using the wrong profile.


## Standalone text translation (AED V0.4.1)

`sokuji-agent mode text` opens the third tab. A meeting or face-to-face session can keep running. To submit a draft, use the repository CLI with UTF-8 standard input. PowerShell 7 example:

```powershell
'明日の会議は午前10時です。' | node scripts/sokuji-agent.cjs text translate --stdin --source auto --target zh
node scripts/sokuji-agent.cjs text status
node scripts/sokuji-agent.cjs text result
```

`text models` reports the current provider and its two models. Selecting a provider restores that provider's text and screenshot OCR selections for the next request. For example, `text models --provider bailian --model qwen-mt-plus --ocr-model qwen3.5-ocr` configures Bailian. A compatible server requires its own vision model ID for screenshots. Use `settings open written-models` to show the same controls in the app.

The first command submits using the selected text provider and returns immediately. Poll status for completion, or use `text cancel` to stop. Status contains request state and reported usage. Only `text result` returns the translated contents. To keep a translation in local History, use **Save** on the text tab. To resume the live view, use `mode meeting` or `mode face-to-face`.
