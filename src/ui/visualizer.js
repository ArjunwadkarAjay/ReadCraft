// Radial audio visualiser around the play button. Uses a real analyser for audio
// clips (Sarvam/OpenAI voices) and a synthetic wave for browser speech.
export class Visualizer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.playing = false;
    this.audioCtx = null;
    this.analyser = null;
    this.data = null;
    this.t = 0;
    this.levels = new Float32Array(64);
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = r.width * dpr;
    this.canvas.height = r.height * dpr;
  }

  connect(audio) {
    try {
      this.audioCtx ??= new AudioContext();
      if (!this.analyser) {
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.smoothingTimeConstant = 0.75;
        this.analyser.connect(this.audioCtx.destination);
        this.data = new Uint8Array(this.analyser.frequencyBinCount);
      }
      this.audioCtx.resume();
      this.audioCtx.createMediaElementSource(audio).connect(this.analyser);
      this.hasAudio = true;
    } catch {
      this.hasAudio = false;
    }
  }

  loop(ts) {
    requestAnimationFrame(this.loop);
    if (!this.canvas.isConnected || this.canvas.offsetParent === null) return;
    const { ctx, canvas, levels } = this;
    const w = canvas.width, h = canvas.height;
    const cx = w / 2, cy = h / 2;
    const base = Math.min(w, h) * 0.3;
    this.t = ts / 1000;
    const n = levels.length;
    let real = false;
    if (this.playing && this.analyser) {
      this.analyser.getByteFrequencyData(this.data);
      real = this.data.some((v) => v > 0);
    }
    for (let i = 0; i < n; i++) {
      let target;
      if (real) target = this.data[Math.floor((i / n) * this.data.length * 0.7)] / 255;
      else if (this.playing) target = 0.25 + 0.35 * Math.abs(Math.sin(this.t * 3 + i * 0.5) * Math.cos(this.t * 1.7 + i * 0.23));
      else target = 0.04 + 0.03 * Math.sin(this.t * 1.5 + i * 0.4);
      levels[i] += (target - levels[i]) * 0.18;
    }
    const style = getComputedStyle(canvas);
    const c1 = style.getPropertyValue("--accent").trim() || "#6d5efc";
    const c2 = style.getPropertyValue("--accent-2").trim() || "#c026d3";
    ctx.clearRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, c1);
    grad.addColorStop(1, c2);
    ctx.strokeStyle = grad;
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(2, (Math.PI * 2 * base) / n / 2.2);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      const len = base * 0.08 + levels[i] * base * 0.55;
      ctx.globalAlpha = 0.35 + levels[i] * 0.65;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * base, cy + Math.sin(a) * base);
      ctx.lineTo(cx + Math.cos(a) * (base + len), cy + Math.sin(a) * (base + len));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}
