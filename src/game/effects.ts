import * as THREE from "three";
import type { Encounter, Launch, Vec3 } from "./encounter";
import { clamp, trajectory } from "./encounter";

const tau = Math.PI * 2;
const material = (color: number, opacity: number) =>
  new THREE.MeshBasicMaterial({
    color,
    opacity,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

function ring(
  radius: number,
  width: number,
  opacity: number,
  start = 0,
  arc = tau,
  color = 0xbeffd2,
) {
  const mesh = new THREE.Mesh(
    new THREE.RingGeometry(radius, radius + width, 120, 1, start, arc),
    material(color, opacity),
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

export function groundMark() {
  const group = new THREE.Group();
  group.position.y = 0.009;
  group.add(
    ring(0.81, 0.009, 0.65),
    ring(1.04, 0.009, 0.88),
    ring(1.095, 0.005, 0.48),
  );
  for (let i = 0; i < 4; i++) {
    group.add(ring(1.045, 0.019, 0.98, (i * tau) / 4 + 0.15, 0.29));
  }
  const ticks: number[] = [];
  for (let i = 0; i < 60; i++) {
    const a = (i * tau) / 60,
      r = i % 5 === 0 ? 1.148 : 1.122;
    ticks.push(
      Math.cos(a) * 1.102,
      0,
      Math.sin(a) * 1.102,
      Math.cos(a) * r,
      0,
      Math.sin(a) * r,
    );
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(ticks, 3));
  group.add(
    new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({
        color: 0xc4ffe0,
        transparent: true,
        opacity: 0.54,
      }),
    ),
  );
  return group;
}

function makeTexture(star: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 96;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
  g.addColorStop(0, star ? "#ffffff" : "rgba(10,20,9,.68)");
  g.addColorStop(
    star ? 0.15 : 0.42,
    star ? "rgba(255,255,255,.63)" : "rgba(12,23,11,.44)",
  );
  g.addColorStop(1, star ? "rgba(255,255,255,0)" : "rgba(14,22,8,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 96, 96);
  if (star) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * tau) / 8,
        r = i % 2 ? 4 : 32;
      const x = 48 + Math.cos(a) * r,
        y = 48 + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = "rgba(255,255,255,.92)";
    ctx.fill();
  }
  return new THREE.CanvasTexture(canvas);
}

export function contactShadow() {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1.72, 1.05),
    new THREE.MeshBasicMaterial({
      map: makeTexture(false),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, 0.004, 0.015);
  return mesh;
}

function cloud(count: number, size: number, map: THREE.Texture, color: number) {
  const geo = new THREE.BufferGeometry();
  const data = new THREE.BufferAttribute(
    new Float32Array(count * 3),
    3,
  ).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", data);
  const mat = new THREE.PointsMaterial({
    color,
    size,
    map,
    opacity: 0.93,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { data, points, mat, geo };
}

export class FieldEffects {
  group = new THREE.Group();
  private glow = makeTexture(true);
  private idle = cloud(16, 0.063, this.glow, 0xe5ffc0);
  private sparks = cloud(72, 0.084, this.glow, 0xffefab);
  private trail = cloud(22, 0.088, this.glow, 0xc4ffda);
  private guide = cloud(18, 0.036, this.glow, 0xe0ffe9);
  private trailBuffer: Vec3[] = [];
  private trailAge = 0;
  constructor() {
    this.group.add(
      this.idle.points,
      this.sparks.points,
      this.trail.points,
      this.guide.points,
    );
    this.guide.points.visible = false;
  }
  useSoftwareParticles() {
    // SVGRenderer draws untextured rectangular points. At this size they read as motes.
    this.idle.mat.size = 0.015;
    this.sparks.mat.size = 0.032;
    this.trail.mat.size = 0.026;
    this.guide.mat.size = 0.014;
  }

  preview(from: Vec3, launch: Launch | null) {
    this.guide.points.visible = !!launch;
    if (!launch) return;
    for (let i = 0; i < 18; i++) {
      const p = trajectory(from, launch, (i + 1) * 0.042);
      this.guide.data.setXYZ(i, p.x, p.y, p.z);
    }
    this.guide.data.needsUpdate = true;
  }
  update(game: Encounter, clock: number, dt: number) {
    const { phase, time, position: p } = game;
    for (let i = 0; i < 16; i++) {
      const a = i * 2.4 + clock * (0.055 + (i % 4) * 0.014),
        r = 0.68 + (i % 5) * 0.19;
      const y = 0.15 + ((i * 0.23 + clock * 0.065) % 1.85);
      this.idle.data.setXYZ(i, Math.cos(a) * r, y, Math.sin(a) * r);
    }
    this.idle.data.needsUpdate = true;
    this.idle.mat.opacity = 0.56 + 0.12 * Math.sin(clock * 1.4);
    this.sparks.points.visible = [
      "impact",
      "absorbing",
      "escaped",
      "success",
    ].includes(phase);
    if (this.sparks.points.visible) {
      const absorb = phase === "absorbing";
      const origin =
        phase === "escaped" || phase === "success" || phase === "impact"
          ? p
          : { x: 0, y: 0.8, z: 0 };
      const progress = clamp(time / (phase === "impact" ? 0.26 : 0.95), 0, 1);
      this.sparks.mat.opacity = absorb ? 0.9 : (1 - progress) * 0.96;
      this.sparks.mat.color.setHex(
        phase === "success"
          ? 0xffdc78
          : phase === "escaped"
            ? 0xffe6a1
            : 0xa8ffe2,
      );
      for (let i = 0; i < 72; i++) {
        const angle = i * 2.39996,
          dy = (2 * (i + 0.5)) / 72 - 1,
          lateral = Math.sqrt(1 - dy * dy);
        let x: number, y: number, z: number;
        if (absorb) {
          const u = (time * 1.2 + i / 72) % 1,
            radius = (1 - u) * (0.5 + 0.19 * Math.sin(i));
          const a = angle + u * 5;
          x = radius * Math.cos(a) + p.x * u;
          y = 0.08 + (1 - u) * (1.1 + dy * 0.6) + p.y * u;
          z = radius * Math.sin(a) + p.z * u;
        } else {
          const r =
            progress *
            (0.5 + (i % 7) * 0.13) *
            (phase === "impact" && game.style === "fast" ? 1.5 : 1);
          x = origin.x + Math.cos(angle) * lateral * r;
          z = origin.z + Math.sin(angle) * lateral * r;
          y = origin.y + dy * r + progress * 0.43;
        }
        this.sparks.data.setXYZ(i, x, y, z);
      }
      this.sparks.data.needsUpdate = true;
    }
    this.trail.points.visible = phase === "thrown";
    if (phase === "thrown") {
      this.trailAge += dt;
      if (this.trailAge >= 0.018 || !this.trailBuffer.length) {
        this.trailAge = 0;
        this.trailBuffer.unshift({ ...p });
        if (this.trailBuffer.length > 22) this.trailBuffer.pop();
      }
      this.trail.mat.color.setHex(
        game.kind === "premium"
          ? 0xffcc66
          : game.kind === "advanced"
            ? 0x88dfff
            : 0xe7ffc7,
      );
      const count = Math.min(
        this.trailBuffer.length,
        game.style === "fast" ? 22 : game.style === "curve" ? 18 : 10,
      );
      this.trail.geo.setDrawRange(0, count);
      for (let i = 0; i < count; i++) {
        const q = this.trailBuffer[i],
          r =
            game.style === "curve" ? Math.sin((i / count) * Math.PI) * 0.09 : 0;
        this.trail.data.setXYZ(
          i,
          q.x + r * Math.cos(i * 0.9 + clock * 24),
          q.y + r * Math.sin(i * 0.9 + clock * 24),
          q.z,
        );
      }
      this.trail.data.needsUpdate = true;
    } else this.trailBuffer.length = 0;
  }
}

export class FieldAudio {
  enabled = true;
  private ctx: AudioContext | null = null;
  unlock() {
    if (!this.enabled) return;
    const AudioCtor =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtor) return;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtor();
      } catch {
        return;
      }
    }
    if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => {});
  }
  play(event: string) {
    if (!this.enabled || !this.ctx || this.ctx.state !== "running") return;
    const notes: Record<string, number[]> = {
      held: [370],
      thrown: [510, 315],
      impact: [220, 560],
      shaking: [250, 320],
      success: [524, 659, 784, 1047],
      escaped: [680, 380, 240],
      missed: [140],
    };
    const frequencies = notes[event];
    if (!frequencies) return;
    const ctx = this.ctx;
    frequencies.forEach((frequency, i) => {
      const when = ctx.currentTime + 0.074 * i;
      const oscillator = ctx.createOscillator(),
        gain = ctx.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, when);
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(0.055, when + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.145);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start(when);
      oscillator.stop(when + 0.15);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
      };
    });
  }
  dispose() {
    if (this.ctx) void this.ctx.close().catch(() => {});
  }
}
