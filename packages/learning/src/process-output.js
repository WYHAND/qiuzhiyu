// Compiler and tool processes on Chinese Windows write their diagnostics in the
// system code page (GBK), not UTF-8, even when stdout is a pipe. Decoding those
// bytes as UTF-8 turns 「草稿.c」 into 「��.c」. Sniff per stream instead.
//
// ASCII is valid in both encodings, so UTF-8 is tried first and GBK is used only
// when the bytes cannot be UTF-8 at all. An English Windows install therefore
// keeps behaving exactly as before.

const MIN_TRIM = 3;

function strictUtf8(bytes) {
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true; } catch { return false; }
}

export function detectEncoding(value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  if (!bytes.length) return 'utf-8';
  for (let cut = 0; cut <= Math.min(MIN_TRIM, bytes.length - 1); cut++) {
    if (strictUtf8(bytes.subarray(0, bytes.length - cut))) return 'utf-8';
  }
  return 'gbk';
}

function decoderFor(encoding) {
  try { return new TextDecoder(encoding); } catch { return new TextDecoder('utf-8'); }
}

// One per stream: a chunk may end in the middle of a multi-byte character, so the
// decoder keeps the remainder internally ({ stream: true }).
export class ProcessText {
  constructor() {
    this.decoder = null;
    this.pending = Buffer.alloc(0);
  }
  push(chunk) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (!bytes.length) return '';
    if (!this.decoder) {
      this.pending = Buffer.concat([this.pending, bytes]);
      // Decide on the first meaningful chunk; short chunks are joined so a split
      // multi-byte character cannot be mistaken for GBK.
      if (this.pending.length < 8) return '';
      this.decoder = decoderFor(detectEncoding(this.pending));
      const text = this.decoder.decode(this.pending);
      this.pending = Buffer.alloc(0);
      return text;
    }
    return this.decoder.decode(bytes, { stream: true });
  }
  flush() {
    if (!this.decoder) {
      if (!this.pending.length) return '';
      this.decoder = decoderFor(detectEncoding(this.pending));
      const text = this.decoder.decode(this.pending);
      this.pending = Buffer.alloc(0);
      return text;
    }
    return this.decoder.decode();
  }
}
