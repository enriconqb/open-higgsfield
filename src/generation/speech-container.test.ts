import assert from "node:assert/strict";
import test from "node:test";

import { playableSpeech } from "./speech-container";

test("Gemini PCM at 24000 Hz becomes a WAV an audio element can open", () => {
  const pcm = Buffer.from([0xfe, 0xff, 0xfe, 0xff, 0xfb, 0xff]);
  const playable = playableSpeech(pcm, "audio/pcm;rate=24000;channels=1");
  assert.equal(playable.mime, "audio/wav");
  assert.equal(playable.bytes.toString("ascii", 0, 4), "RIFF");
  assert.equal(playable.bytes.toString("ascii", 8, 12), "WAVE");
  assert.equal(playable.bytes.readUInt16LE(20), 1);
  assert.equal(playable.bytes.readUInt16LE(22), 1);
  assert.equal(playable.bytes.readUInt32LE(24), 24000);
  assert.equal(playable.bytes.readUInt16LE(34), 16);
  assert.equal(playable.bytes.readUInt32LE(40), 6);
});

test("an MP3 body is left as MPEG", () => {
  const mp3 = Buffer.from("ID3rest-of-frame");
  const playable = playableSpeech(mp3, "audio/mpeg");
  assert.equal(playable.mime, "audio/mpeg");
  assert.equal(playable.bytes, mp3);
});
