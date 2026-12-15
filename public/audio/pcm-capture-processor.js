// AudioWorkletProcessor for PulseSocial Gemini Live API
// Captures mono mic audio at hardware sampleRate, resamples to 16000 Hz Int16 LE PCM,
// and streams 40ms frames (640 samples = 1280 bytes) via transferable ArrayBuffer.

const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 640; // 40ms @ 16kHz

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.muted = false;
    this.buffer = new Int16Array(CHUNK_SAMPLES);
    this.bufferOffset = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (msg && msg.type === 'mute') {
        this.muted = Boolean(msg.muted);
        if (this.muted) {
          this.bufferOffset = 0;
        }
      }
    };
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    const channel = input[0];

    // Compute RMS for VU meter even when muted=false
    let sumSq = 0;
    for (let i = 0; i < channel.length; i++) {
      const s = Number.isFinite(channel[i]) ? channel[i] : 0;
      sumSq += s * s;
    }
    const rmsPct = this.muted ? 0 : Math.min(100, Math.round(Math.sqrt(sumSq / channel.length) * 420));

    if (this.muted) {
      return true;
    }

    const inputRate = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : TARGET_SAMPLE_RATE;
    const ratio = inputRate / TARGET_SAMPLE_RATE;
    const outLen = Math.max(1, Math.floor(channel.length / ratio));

    for (let i = 0; i < outLen; i++) {
      const srcPos = i * ratio;
      const idx0 = Math.floor(srcPos);
      const idx1 = Math.min(idx0 + 1, channel.length - 1);
      const frac = srcPos - idx0;

      const s0 = Number.isFinite(channel[idx0]) ? channel[idx0] : 0;
      const s1 = Number.isFinite(channel[idx1]) ? channel[idx1] : s0;
      const interp = s0 + (s1 - s0) * frac;
      const clamped = Math.max(-1, Math.min(1, interp));
      this.buffer[this.bufferOffset++] =
        clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);

      if (this.bufferOffset >= CHUNK_SAMPLES) {
        const chunkCopy = new Int16Array(this.buffer);
        this.port.postMessage(
          { type: 'audio', pcm16: chunkCopy.buffer, rms: rmsPct },
          [chunkCopy.buffer]
        );
        this.bufferOffset = 0;
      }
    }

    return true;
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
