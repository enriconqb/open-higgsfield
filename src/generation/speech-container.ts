/** Gemini TTS on OpenRouter returns raw PCM, measured as audio/pcm;rate=24000;channels=1. */
const DEFAULT_PCM_RATE = 24_000;

/** A container browsers already know how to decode. */
function containerMime(bytes: Buffer): string | null {
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE") {
    return "audio/wav";
  }
  if (bytes.length >= 3 && bytes.toString("ascii", 0, 3) === "ID3") return "audio/mpeg";
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return "audio/mpeg";
  if (bytes.length >= 4 && bytes.toString("ascii", 0, 4) === "OggS") return "audio/ogg";
  if (bytes.length >= 4 && bytes.toString("ascii", 0, 4) === "fLaC") return "audio/flac";
  return null;
}

function headerNumber(contentType: string, name: string): number | null {
  const match = new RegExp(`${name}=(\\d+)`, "i").exec(contentType);
  const value = match ? Number(match[1]) : Number.NaN;
  return Number.isInteger(value) && value > 0 ? value : null;
}

function wavPcm16(pcm: Buffer, sampleRate: number, channels: number): Buffer {
  const data = pcm.length % (channels * 2) === 0 ? pcm : Buffer.concat([pcm, Buffer.alloc((channels * 2) - (pcm.length % (channels * 2)))]);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** Bytes an `<audio>` element can play, with the MIME that names them. */
export function playableSpeech(bytes: Buffer, contentType: string): { bytes: Buffer; mime: string } {
  const stored = containerMime(bytes);
  if (stored) return { bytes, mime: stored };
  const type = contentType.split(";")[0]?.trim().toLowerCase() || "";
  const rawPcm = type === "audio/pcm" || type === "audio/l16" || type === "audio/wav" || type === "audio/x-wav";
  if (!rawPcm) return { bytes, mime: type || "application/octet-stream" };
  const channels = headerNumber(contentType, "channels") ?? 1;
  const rate = headerNumber(contentType, "rate") ?? DEFAULT_PCM_RATE;
  return { bytes: wavPcm16(bytes, rate, channels), mime: "audio/wav" };
}
