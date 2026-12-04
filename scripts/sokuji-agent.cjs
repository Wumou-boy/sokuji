#!/usr/bin/env node
'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { parseArgs, TextDecoder } = require('node:util');
const { agentControlCommunicate, normalizeWorkspaceId, isWorkspaceKey, isReplayLanguageTag, SETTINGS_CATEGORIES, MAX_REQUEST_BYTES } = require('../electron/agent-control.js');

const HELP = `Usage: sokuji-agent [--profile <userData>] [--json] <command>

  doctor                  Check the Windows connection and session status
  status                  Read the selected provider, input mode and session status
  usage summary [--month YYYY-MM]
                          Read session Token counts and local quota snapshots
  mode text               Open Text translation, including during meetings
  text translate --stdin [--source auto] [--target zh]
                          Send piped text with the selected text provider
  text status             Show request state and reported tokens
  text models [--provider ID] [--model ID] [--ocr-model ID]
                          Read or change the text and screenshot model settings
  text result             Print the current result
  text cancel             Stop the active text translation
  mode meeting            Show Online Meeting while idle
  meeting background [--stdin]
                          Check support and draft presence; pipe this meeting's agenda to set it (empty clears it)
  mode face-to-face       Show Face to Face while idle
  face start              Start Face to Face with the selected microphone
  face replay [--local-speakers] [--third-language CODE]
                          Test Face to Face with synthetic audio supplied at launch
                          and optionally add a temporary third subtitle language
  face stop               Stop Face to Face and release its microphone
  audio inputs            Read audio devices, participant source and speech routes
  audio system-check [--endpoint-label <exact-label>]
                          Check the selected source or a Windows playback device locally
  voice benchmark --round N
                          Compare three Qwen voices with the synthetic audio supplied at launch
  credentials status      Check whether OpenAI, Qwen and workspace keys are configured
  notes check bailian     Test Bailian with a built-in sample transcript
  notes check compatible  Test the configured compatible endpoint with the same sample
  start                   Start an incoming-audio, subtitles-only session
  stop                    End the current session
  logs enable             Enable Sokuji diagnostic logging
  logs list [--limit N]    Read recent caption-translation and echo diagnostics
  captions [--limit N]    Read recent paired caption metadata
           [--include-text]  Include the actual source and translation text
  configure qwen-beijing --stdin
                          Configure the shared Bailian Beijing endpoint
  configure qwen-workspace --workspace <id> --stdin
                          Configure a Beijing workspace with its own key
  configure qwen-defaults Select Qwen LiveTranslate and Bailian API notes
  settings open <category> Open a Settings category and focus the app window
  settings status         Read the current Settings view without focusing the window
  glossary import <file> [--apply]
                          Preview a UTF-8 CSV glossary, or apply it with --apply
  glossary export <file>  Export the glossary to a new UTF-8 CSV file

Enable control by launching the same Windows executable with --agent-control;
it can be a second launch while Sokuji is already open. The path defaults to
the installed Windows profile. Set SOKUJI_AGENT_PROFILE or pass --profile for
a test profile.
Commands return JSON. Limits range from 1 to 100, with 20 as the default.`;

const commands = {
  doctor: 'status',
  status: 'status',
  'usage summary': 'usage.summary',
  'mode text': 'view.set-mode',
  'text models': 'text.models',
  'text translate': 'text.translate', 'text status': 'text.status', 'text result': 'text.result', 'text cancel': 'text.cancel',
  'mode meeting': 'view.set-mode',
  'meeting background': 'meeting.background',
  'mode face-to-face': 'view.set-mode',
  'face start': 'face-to-face.start',
  'face replay': 'face-to-face.replay',
  'face stop': 'face-to-face.stop',
  'audio inputs': 'audio.inputs',
  'audio system-check': 'audio.system-check',
  'voice benchmark': 'voice.benchmark',
  'credentials status': 'credentials.status',
  'notes check bailian': 'notes.check',
  'notes check compatible': 'notes.check',
  start: 'session.start',
  stop: 'session.stop',
  'logs enable': 'logs.enable',
  'logs list': 'logs.list',
  captions: 'captions.list',
  'configure qwen-beijing': 'provider.configure-qwen-beijing',
  'configure qwen-workspace': 'provider.configure-qwen-workspace',
  'configure qwen-defaults': 'provider.configure-qwen-defaults',
  'settings open': 'settings.open',
  'settings status': 'settings.status',
  'glossary import': 'glossary.preview',
  'glossary export': 'glossary.export',
};

function failure(code, message) {
  return { ok: false, error: { code, message } };
}

async function apiKeyFromPipe(workspace) {
  if (process.stdin.isTTY) return undefined;
  process.stdin.setEncoding('utf8');
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > (workspace ? 4_096 : 300)) return undefined;
  }
  const key = input.trim();
  const valid = workspace ? isWorkspaceKey(key) : /^sk-[A-Za-z0-9._-]{20,250}$/.test(key);
  return valid ? key : undefined;
}

async function run(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: {
      profile: { type: 'string' },
      provider: { type: 'string' }, model: { type: 'string' }, 'ocr-model': { type: 'string' },
      source: { type: 'string' }, target: { type: 'string' },
      limit: { type: 'string' },
      'include-text': { type: 'boolean' },
      stdin: { type: 'boolean' },
      workspace: { type: 'string' },
      round: { type: 'string' },
      'first-speaker-only': { type: 'boolean' },
      month: { type: 'string' },
      'local-speakers': { type: 'boolean' },
      'third-language': { type: 'string' },
      'endpoint-label': { type: 'string' },
      apply: { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    } });
  } catch {
    return failure('invalid_arguments', 'Invalid command options. See sokuji-agent --help.');
  }
  if (parsed.values.help) return HELP;
  const requested = ['settings', 'glossary'].includes(parsed.positionals[0])
    ? parsed.positionals.slice(0, 2).join(' ')
    : parsed.positionals.join(' ');
  let command = Object.hasOwn(commands, requested) ? commands[requested] : undefined;
  if (!command) return failure('unknown_command', 'Choose a command from sokuji-agent --help.');
  const { profile, limit, 'include-text': includeText } = parsed.values;
  const month = parsed.values.month;
  if (month !== undefined && (command !== 'usage.summary' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))) {
    return failure('invalid_arguments', 'Use --month YYYY-MM with usage summary.');
  }
  if (limit !== undefined && command !== 'logs.list' && command !== 'captions.list') {
    return failure('invalid_arguments', '--limit is available for logs list and captions.');
  }
  if (includeText && command !== 'captions.list') {
    return failure('invalid_arguments', '--include-text is available for captions.');
  }
  if (limit !== undefined && !/^(?:[1-9]|[1-9][0-9]|100)$/.test(limit)) {
    return failure('invalid_limit', 'The limit must be between 1 and 100.');
  }
  if (process.platform !== 'win32') {
    return failure('unsupported_platform', 'This version of Sokuji agent control requires Windows.');
  }
  const profileDir = profile || process.env.SOKUJI_AGENT_PROFILE
    || (process.env.APPDATA ? path.join(process.env.APPDATA, 'sokuji') : '');
  if (!profileDir) return failure('profile_required', 'Pass the Sokuji user-data path with --profile.');
  const args = {};
  for (const [option, field] of [['provider', 'provider'], ['model', 'model'], ['ocr-model', 'ocrModel']]) {
    if (parsed.values[option] === undefined) continue;
    if (command !== 'text.models') return failure('invalid_arguments', 'Model selection options apply to text models.');
    args[field] = parsed.values[option];
  }
  if (command === 'settings.open') {
    const category = parsed.positionals[2];
    if (parsed.positionals.length !== 3 || !SETTINGS_CATEGORIES.has(category)) {
      return failure('invalid_arguments', 'Choose a settings category: ' + [...SETTINGS_CATEGORIES].join(', ') + '.');
    }
    args.category = category;
  }
  if (command === 'settings.status' && parsed.positionals.length !== 2) {
    return failure('invalid_arguments', 'Use settings status without additional arguments.');
  }
  if (command === 'glossary.preview' || command === 'glossary.apply' || command === 'glossary.export') {
    if (parsed.values.apply && command !== 'glossary.preview') return failure('invalid_arguments', '--apply is available only for glossary import.');
    const filePath = parsed.positionals[2];
    if (!filePath || parsed.positionals.length !== 3) return failure('invalid_arguments', 'Specify exactly one file path for the glossary command.');
    const glossaryPath = path.resolve(filePath);
    if (command === 'glossary.preview') {
      try {
        const info = await fs.stat(glossaryPath);
        if (!info.isFile()) return failure('invalid_file', 'The glossary path must be a file.');
        if (info.size > MAX_REQUEST_BYTES) return failure('glossary_too_large', 'The glossary CSV exceeds the local command size limit.');
        const bytes = await fs.readFile(glossaryPath);
        let csv;
        try { csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch { return failure('invalid_utf8', 'The glossary CSV must contain valid UTF-8 text.'); }
        const bridgeCommand = parsed.values.apply ? 'glossary.apply' : 'glossary.preview';
        args.csv = csv;
        const frame = Buffer.byteLength(JSON.stringify({ token: '0'.repeat(64), command: bridgeCommand, args })) + 1;
        if (frame > MAX_REQUEST_BYTES) return failure('glossary_too_large', 'The glossary CSV exceeds the local command size limit.');
        command = bridgeCommand;
      } catch (error) {
        if (error?.code === 'ENOENT') return failure('file_not_found', 'The glossary CSV file was not found.');
        if (error?.code === 'EISDIR') return failure('invalid_file', 'The glossary path must be a file.');
        return failure('file_read_failed', 'The glossary CSV could not be read.');
      }
    }
    if (command === 'glossary.export') args.outputPath = glossaryPath;
  }
  if (parsed.values.apply && !['glossary.preview', 'glossary.apply'].includes(command)) {
    return failure('invalid_arguments', '--apply is available only for glossary import.');
  }
  if (parsed.values['local-speakers']) {
    if (command !== 'face-to-face.replay') return failure('invalid_arguments', '--local-speakers is available for face replay.');
    args.localSpeakers = true;
  }
  if (parsed.values['third-language'] !== undefined) {
    const language = parsed.values['third-language'];
    if (command !== 'face-to-face.replay' || !isReplayLanguageTag(language)) {
      return failure('invalid_arguments', 'Use --third-language with a supported subtitle language code for face replay.');
    }
    args.thirdLanguage = language;
  }
  if (parsed.values['endpoint-label'] !== undefined) {
    const label = parsed.values['endpoint-label'];
    if (command !== 'audio.system-check' || !label.trim() || label.length > 180) {
      return failure('invalid_arguments', 'Use --endpoint-label with audio system-check.');
    }
    args.endpointLabel = label;
  }
  if (month !== undefined) args.month = month;
  if (parsed.values['first-speaker-only'] && command !== 'voice.benchmark') return failure('invalid_arguments', '--first-speaker-only requires voice benchmark.');
  if (command === 'voice.benchmark') {
    if (!/^[1-9]$/.test(parsed.values.round ?? '')) return failure('invalid_round', 'Use --round 1 through 9.');
    args.round = Number(parsed.values.round);
    if (parsed.values['first-speaker-only']) args.firstSpeakerOnly = true;
  } else if (parsed.values.round !== undefined) {
    return failure('invalid_arguments', '--round is available for voice benchmark.');
  }
  if (command === 'view.set-mode') args.mode = parsed.positionals[1];
  if (command === 'notes.check') args.service = requested === 'notes check bailian' ? 'bailian_notes' : 'compatible_notes';
  if (limit !== undefined) args.limit = Number(limit);
  if (includeText) args.includeText = true;
  const workspace = command === 'provider.configure-qwen-workspace';
  if (parsed.values.workspace !== undefined && !workspace) {
    return failure('invalid_arguments', '--workspace is available for configure qwen-workspace.');
  }
  if (workspace) {
    const id = normalizeWorkspaceId(parsed.values.workspace);
    if (!id) return failure('invalid_workspace', 'Pass a Beijing workspace ID with --workspace.');
    args.workspaceId = id;
  }
  if (command !== 'text.translate' && (parsed.values.source !== undefined || parsed.values.target !== undefined)) {
    return failure('invalid_arguments', '--source and --target require text translate.');
  }
  if (command === 'text.translate') {
    if (!parsed.values.stdin || process.stdin.isTTY) return failure('stdin_required', 'Pipe text into text translate --stdin.');
    process.stdin.setEncoding('utf8');
    let text = '';
    for await (const piece of process.stdin) {
      text += piece;
      if (text.length > 32000) return failure('invalid_input', 'Input exceeds 16,000 characters.');
    }
    args.text = text;
    if (parsed.values.source !== undefined) args.source = parsed.values.source;
    if (parsed.values.target !== undefined) args.target = parsed.values.target;
  } else if (command === 'meeting.background' && parsed.values.stdin) {
    if (process.stdin.isTTY) return failure('stdin_required', 'Pipe the agenda on standard input.');
    process.stdin.setEncoding('utf8');
    let draft = '';
    for await (const piece of process.stdin) {
      draft += piece;
      if (Buffer.byteLength(draft) >= MAX_REQUEST_BYTES) return failure('invalid_input', 'Agenda exceeds the local command size limit.');
    }
    args.draft = draft.trim();
  } else if (workspace || command === 'provider.configure-qwen-beijing') {
    if (!parsed.values.stdin) return failure('stdin_required', 'Pipe the selected Bailian API key into the command with --stdin.');
    const key = await apiKeyFromPipe(workspace);
    if (!key) return failure('invalid_key_input', 'Standard input must contain one Bailian API key.');
    args.apiKey = key;
  } else if (parsed.values.stdin) {
    return failure('invalid_arguments', 'This command does not accept --stdin.');
  }
  try {
    const bridgeArgs = command === 'glossary.export' ? {} : args;
    const result = await agentControlCommunicate({ profileDir: path.resolve(profileDir), command, args: bridgeArgs, timeoutMs: 45_000 });
    if (result.ok && command === 'glossary.export') {
      const csv = result.data?.csv;
      if (typeof csv !== 'string') return failure('invalid_export', 'Sokuji returned an invalid glossary export.');
      const outputPath = args.outputPath;
      try {
        // Present exactly one Excel UTF-8 signature, including for a peer returning plain CSV.
        const payload = Buffer.from(csv.startsWith('\uFEFF') ? csv : '\uFEFF' + csv, 'utf8');
        const file = await fs.open(outputPath, 'wx');
        try {
          await file.writeFile(payload);
          await file.close();
        } catch (error) {
          await file.close().catch(() => {});
          await fs.unlink(outputPath).catch(() => {});
          throw error;
        }
        return { ok: true, data: { path: outputPath, bytes: payload.length, total: result.data.total } };
      } catch (error) {
        if (error?.code === 'EEXIST') return failure('output_exists', 'The export path already exists; choose a new file path.');
        return failure('file_write_failed', 'The glossary export could not be written.');
      }
    }
    if (result.ok && (command === 'glossary.preview' || command === 'glossary.apply')) {
      const data = result.data;
      const summary = {};
      if (data && typeof data === 'object') {
        for (const [key, value] of Object.entries(data)) {
          if (typeof value === 'number' && Number.isFinite(value)) summary[key] = value;
        }
      }
      return { ok: true, data: summary };
    }
    if (requested !== 'doctor' || !result.ok) return result;
    return { ok: true, data: { protocolVersion: 1, transport: 'windows-named-pipe', app: result.data } };
  } catch (error) {
    switch (error?.code) {
      case 'AGENT_CONTROL_UNAVAILABLE':
        return failure('endpoint_unavailable', 'Start Sokuji with --agent-control and verify the selected profile.');
      case 'AGENT_CONTROL_TIMEOUT':
        return failure('command_timeout', 'Sokuji did not return a result before the command deadline.');
      case 'AGENT_CONTROL_METADATA_INVALID':
        return failure('endpoint_invalid', 'The local endpoint metadata is invalid. Restart the opted-in Sokuji instance.');
      default:
        return failure('control_failed', 'Could not complete the Sokuji local control request.');
    }
  }
}

run(process.argv.slice(2)).then((result) => {
  if (typeof result === 'string') console.log(result);
  else {
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  }
}).catch(() => {
  console.log(JSON.stringify(failure('control_failed', 'Could not contact the Sokuji local agent endpoint.')));
  process.exitCode = 1;
});
