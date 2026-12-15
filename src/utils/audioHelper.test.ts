import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  detectWebSpeechSupport,
  getAudioSourceDisplayName,
  isLikelyMobileUserAgent,
  isValidAudioUrl,
  resolvePartAudioUrl,
  sanitizeAudioUrl,
} from './audioHelper.ts';
import {
  resolveSafeUploadFilePath,
  saveAudioBufferAtomic,
  validateAudioUpload,
} from '../../server/audio.ts';
import { validateImportedExams } from './examLogic.ts';

test('isValidAudioUrl accepts safe server uploads and http/https URLs', () => {
  assert.equal(isValidAudioUrl('/uploads/audio-170000-abcdef.mp3'), true);
  assert.equal(isValidAudioUrl('/uploads/tts-1234567890abcdef.wav'), true);
  assert.equal(isValidAudioUrl('/uploads/part_1-track.M4A'), true);
  assert.equal(isValidAudioUrl('https://cdn.example.com/audio/listening-part1.mp3'), true);
  assert.equal(isValidAudioUrl('http://media.example.org/test.wav?token=123'), true);
});

test('isValidAudioUrl rejects unsafe schemes, path traversal, and non-audio upload paths', () => {
  assert.equal(isValidAudioUrl('javascript:alert(1)'), false);
  assert.equal(isValidAudioUrl('data:audio/mp3;base64,AAAA'), false);
  assert.equal(isValidAudioUrl('file:///etc/passwd'), false);
  assert.equal(isValidAudioUrl('ftp://example.com/a.mp3'), false);
  assert.equal(isValidAudioUrl('/uploads/../server.ts'), false);
  assert.equal(isValidAudioUrl('/uploads/payload.html'), false);
  assert.equal(isValidAudioUrl('/uploads/sub/audio.mp3'), false);
  assert.equal(isValidAudioUrl('   '), false);
  assert.equal(isValidAudioUrl(undefined), false);
});

test('resolvePartAudioUrl prefers part audioUrl over exam audioUrl and ignores invalid URLs', () => {
  assert.equal(
    resolvePartAudioUrl(
      { audioUrl: '/uploads/part1.mp3' },
      { audioUrl: 'https://cdn.example.com/full.mp3' }
    ),
    '/uploads/part1.mp3'
  );
  assert.equal(
    resolvePartAudioUrl(
      { audioUrl: 'javascript:evil()' },
      { audioUrl: 'https://cdn.example.com/full.mp3' }
    ),
    'https://cdn.example.com/full.mp3'
  );
  assert.equal(resolvePartAudioUrl({}, {}), undefined);
});

test('detectWebSpeechSupport detects missing API and mobile in-app WebViews', () => {
  const noApi = detectWebSpeechSupport({
    speechSynthesis: undefined,
    SpeechSynthesisUtterance: undefined,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
  });
  assert.equal(noApi.supported, false);
  assert.equal(noApi.isMobile, true);

  const fbWebView = detectWebSpeechSupport({
    speechSynthesis: { speak: () => {}, cancel: () => {} },
    SpeechSynthesisUtterance: function () {},
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) FBAN/FBIOS',
  });
  assert.equal(fbWebView.supported, false);
  assert.equal(fbWebView.isMobile, true);

  const desktopChrome = detectWebSpeechSupport({
    speechSynthesis: { speak: () => {}, cancel: () => {} },
    SpeechSynthesisUtterance: function () {},
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/125.0.0.0',
  });
  assert.equal(desktopChrome.supported, true);
  assert.equal(desktopChrome.isMobile, false);
  assert.equal(isLikelyMobileUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8)'), true);
});

test('getAudioSourceDisplayName formats uploads and remote URLs cleanly', () => {
  assert.equal(getAudioSourceDisplayName('/uploads/audio-1.mp3'), 'audio-1.mp3');
  assert.equal(
    getAudioSourceDisplayName('https://cdn.example.com/demo/part1.mp3'),
    'cdn.example.com/.../part1.mp3'
  );
  assert.equal(sanitizeAudioUrl('  /uploads/test.wav  '), '/uploads/test.wav');
});

test('validateAudioUpload verifies valid WAV, MP3, and M4A magic headers and rejects spoofed files', () => {
  // Minimal valid RIFF/WAVE header
  const wavBuf = Buffer.alloc(44);
  wavBuf.write('RIFF', 0, 'ascii');
  wavBuf.writeUInt32LE(36, 4);
  wavBuf.write('WAVE', 8, 'ascii');
  const wavRes = validateAudioUpload(wavBuf, 'listening-part1.wav', 'audio/wav');
  assert.equal(wavRes.ok, true);
  if (wavRes.ok) {
    assert.equal(wavRes.ext, '.wav');
    assert.equal(wavRes.mimeType, 'audio/wav');
  }

  // Minimal ID3 MP3 header
  const mp3Buf = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfb]);
  const mp3Res = validateAudioUpload(mp3Buf, 'track.mp3', 'audio/mpeg');
  assert.equal(mp3Res.ok, true);

  // Minimal M4A ftyp box header
  const m4aBuf = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]);
  const m4aRes = validateAudioUpload(m4aBuf, 'voice.m4a', 'audio/mp4');
  assert.equal(m4aRes.ok, true);

  // Reject HTML disguised as .mp3
  const htmlSpoof = Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>', 'utf8');
  const spoofRes = validateAudioUpload(htmlSpoof, 'evil.mp3', 'audio/mpeg');
  assert.equal(spoofRes.ok, false);

  // Reject disallowed extension
  const exeRes = validateAudioUpload(wavBuf, 'script.html', 'text/html');
  assert.equal(exeRes.ok, false);
});

test('saveAudioBufferAtomic and resolveSafeUploadFilePath confine files inside uploads directory', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-upload-test-'));
  try {
    const wavBuf = Buffer.alloc(44);
    wavBuf.write('RIFF', 0, 'ascii');
    wavBuf.write('WAVE', 8, 'ascii');

    const saved = saveAudioBufferAtomic(tmpDir, wavBuf, '.wav', 'audio');
    assert.ok(saved.url.startsWith('/uploads/audio-'));
    assert.ok(saved.url.endsWith('.wav'));
    assert.equal(fs.existsSync(saved.filePath), true);

    const safeLookup = resolveSafeUploadFilePath(tmpDir, saved.fileName);
    assert.equal(safeLookup.ok, true);
    if (safeLookup.ok) {
      assert.equal(safeLookup.mimeType, 'audio/wav');
      assert.equal(safeLookup.filePath, saved.filePath);
    }

    assert.equal(resolveSafeUploadFilePath(tmpDir, '../portal-store.json').ok, false);
    assert.equal(resolveSafeUploadFilePath(tmpDir, 'nested/audio.mp3').ok, false);
    assert.equal(resolveSafeUploadFilePath(tmpDir, 'bad.js').ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('validateImportedExams preserves valid audioUrl and strips unsafe audioUrl schemes', () => {
  const res = validateImportedExams({
    id: 'listening-custom-1',
    title: 'Listening Custom Audio',
    skill: 'listening',
    durationMinutes: 30,
    audioUrl: 'javascript:alert(1)',
    parts: [
      {
        partNumber: 1,
        rubricCode: 'demoLPart1',
        title: 'Part 1',
        instruction: 'Listen carefully.',
        type: 'listening_mcq',
        audioUrl: '/uploads/audio-123.mp3',
        questions: [],
      },
    ],
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.exams[0].audioUrl, undefined);
    assert.equal(res.exams[0].parts[0].audioUrl, '/uploads/audio-123.mp3');
  }
});
