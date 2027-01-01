import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage,
  InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry,
  RingGeometry, Scene, Shape, ShapeGeometry, SphereGeometry,
} from 'three';
import { NOVA_PULL, WAVE_SPEED } from './timing';
import type { Flight, FlightEvent } from '../sim/flight';

const spectrum = [0xff3460, 0xff841d, 0xffed39, 0x40ffd6, 0x399cff, 0x9a50ff, 0xff6ac6];
const snow = 0xffffff, gold = 0xffdb29, blue = 0x2de8ff, pink = 0xff7ae6, violet = 0x8e4dff;
const flame = [0xff3a28, 0xff7719, 0xffc619, 0xfff675, 0xfffed9];
const smoke = [0x5e406a, 0x77527b, 0xde8761];
const tau = 2 * Math.PI;

function glint(): ShapeGeometry {
  const shape = new Shape();
  shape.moveTo(0, 1);
  shape.quadraticCurveTo(0.08, 0.1, 0.8, 0);
  shape.quadraticCurveTo(0.08, -0.1, 0, -1);
  shape.quadraticCurveTo(-0.08, -0.1, -0.8, 0);
  shape.quadraticCurveTo(-0.08, 0.1, 0, 1);
  return new ShapeGeometry(shape, 4);
}

function shockwave(rainbow: boolean): RingGeometry {
  const bands = rainbow ? [snow, ...spectrum.slice().reverse(), snow, snow, snow] : [snow, snow, snow, snow];
  const circle = new RingGeometry(rainbow ? 0.83 : 0.90, 1, 96, bands.length - 1);
  const colors = new Float32Array(circle.attributes.position.count * 4);
  for (let i = 0; i < bands.length; i++) {
    const color = new Color(bands[i]);
    for (let k = i * 97; k < (i + 1) * 97; k++) {
      color.toArray(colors, 4 * k);
      colors[4 * k + 3] = i === 0 || i === bands.length - 1 ? 0 : 0.86;
    }
  }
  circle.setAttribute('color', new BufferAttribute(colors, 4));
  return circle;
}

function fireball(): SphereGeometry {
  const shape = new SphereGeometry(1, 18, 12);
  const { position } = shape.attributes;
  const colors = new Float32Array(position.count * 3);
  const tint = new Color();
  for (let i = 0; i < position.count; i++) {
    const z = Math.max(0, position.getZ(i));
    tint.setHex(flame[Math.floor(z * z * (flame.length - 1))]).toArray(colors, 3 * i);
  }
  shape.setAttribute('color', new BufferAttribute(colors, 3));
  return shape;
}

// Chaque forme coûte un appel de dessin, même si la supernova fait exploser
// toutes les bombes à la fois. Seule la partie active des tampons est envoyée.
class Batch extends InstancedMesh {
  private readonly transform = new Object3D();
  private readonly tint = new Color();

  constructor(geometry: BufferGeometry, capacity: number, lit = false) {
    const gradient = geometry.attributes.color?.itemSize === 4;
    super(geometry, lit ? new MeshStandardMaterial({ roughness: 0.6 }) :
      new MeshBasicMaterial({ vertexColors: geometry.hasAttribute('color'), transparent: gradient, depthWrite: !gradient }), capacity);
    this.count = 0;
    this.frustumCulled = false;
    this.instanceMatrix.setUsage(DynamicDrawUsage);
    this.setColorAt(0, this.tint);
    this.instanceColor!.setUsage(DynamicDrawUsage);
  }

  put(x: number, y: number, z: number, color: number, w: number, h = w, angle = 0, spin = 0): void {
    if (this.count === this.instanceMatrix.count) return;
    const obj = this.transform;
    obj.position.set(x, y, z);
    obj.scale.set(w, h, w);
    obj.rotation.set(spin, spin * 0.6, angle);
    obj.updateMatrix();
    this.setMatrixAt(this.count, obj.matrix);
    this.setColorAt(this.count++, this.tint.setHex(color));
  }

  upload(): void {
    if (!this.count) return;
    for (const buffer of [this.instanceMatrix, this.instanceColor!]) {
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, this.count * buffer.itemSize);
      buffer.needsUpdate = true;
    }
  }
}

// Flou de mouvement local, intégré dans les sillages. Les silhouettes
// et la zone de jeu restent nettes, sans seconde passe plein écran.
function streak(): PlaneGeometry {
  const bar = new PlaneGeometry(1, 1, 4, 8);
  const p = bar.attributes.position;
  const c = new BufferAttribute(new Float32Array(p.count * 4), 4);
  for (let i = 0; i < p.count; i++) {
    const width = 1 - Math.abs(p.getX(i) * 2);
    c.setXYZW(i, 1, 1, 1, width * width * Math.sin((p.getY(i) + .5) * Math.PI) * .52);
  }
  bar.setAttribute('color', c);
  return bar;
}

const plume = [0x7847ff, 0x446cff, blue, snow, blue, 0x446cff, 0x7847ff].map(c => new Color(c));
const rainbowPlume = spectrum.map(c => new Color(c));
const rows = 48;
const lifetime = 0.23;

// La traînée est un ruban continu. L'âge des points commande la dérive des
// gaz et l'effilement pour préserver la longueur à basse fréquence d'affichage.
class Exhaust extends Mesh<PlaneGeometry, MeshBasicMaterial> {
  private readonly path = Array.from({ length: rows }, () => ({ x: 0, y: 0, age: 0 }));
  private length = 0;

  constructor(private readonly offset: number) {
    const shape = new PlaneGeometry(1, 1, plume.length - 1, rows - 1);
    (shape.attributes.position as BufferAttribute).setUsage(DynamicDrawUsage);
    shape.setAttribute('color', new BufferAttribute(new Float32Array(rows * plume.length * 4), 4).setUsage(DynamicDrawUsage));
    super(shape, new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide }));
    this.material.forceSinglePass = true;
    this.frustumCulled = false;
    this.clearTrail();
  }

  clearTrail(): void {
    this.visible = false;
    this.length = 0;
  }

  follow(dt: number, ship: Flight['ship'], roll: number, charged: boolean, combo: number): void {
    const c = Math.cos(roll), s = Math.sin(roll);
    const thrust = 1 + Math.max(-.42, Math.min(.6, -this.offset * ship.vx * .022)) + .09 * (combo - 1);
    if (dt > 0) {
      const drift = dt * (10 * thrust + Math.max(0, -ship.vy));
      this.length = Math.min(this.length + 1, rows);
      for (let i = this.length - 1; i > 0; i--) {
        const p = this.path[i], old = this.path[i - 1];
        p.x = old.x;
        p.y = old.y - drift;
        p.age = old.age + dt;
      }
    }
    const head = this.path[0];
    head.x = ship.x + this.offset * c + 0.58 * s;
    head.y = ship.y + this.offset * s - 0.58 * c;
    const { position, color } = this.geometry.attributes;
    for (let i = 0; i < this.length; i++) {
      const p = this.path[i];
      const tail = Math.max(0, 1 - p.age / (charged ? lifetime * 1.6 : lifetime));
      const prev = this.path[i - 1] ?? p;
      const angle = i ? Math.atan2(p.x - prev.x, prev.y - p.y) : roll;
      const w = (0.19 + 0.12 * tail) * Math.sqrt(tail * thrust) * (charged ? 1.4 : 1);
      const wx = w * Math.cos(angle), wy = w * Math.sin(angle);
      for (let j = 0; j < plume.length; j++) {
        const idx = i * plume.length + j;
        const u = (j - 3) / 3, tint = charged ? rainbowPlume[j] : plume[j];
        position.setXYZ(idx, p.x + u * wx, p.y + u * wy, 0);
        color.setXYZW(idx, tint.r, tint.g, tint.b, (1 - u * u) * Math.min(1, tail * 1.8));
      }
      if (!tail) { this.length = i + 1; break; }
    }
    position.needsUpdate = color.needsUpdate = true;
    this.visible = this.length > 1;
    this.geometry.setDrawRange(0, Math.max(0, this.length - 1) * (plume.length - 1) * 6);
  }
}

type Burst = {
  type: FlightEvent['type']; x: number; y: number; vx: number; vy: number;
  age: number; phase: number; power: number; electric?: boolean;
  toX?: number; toY?: number; core?: 'nova' | 'chrono' | 'pulsar';
};

export class Effects {
  private readonly motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly jets = [new Exhaust(-1.3), new Exhaust(1.3)];
  private readonly sparkles = new Batch(glint(), 448);
  private readonly confetti = new Batch(new BoxGeometry(1, 1, 0.19), 256, true);
  private readonly clouds = new Batch(new SphereGeometry(1, 12, 8), 128, true);
  private readonly fireballs = new Batch(fireball(), 96);
  private readonly sparks = new Batch(new SphereGeometry(1, 8, 5), 256);
  private readonly rings = new Batch(shockwave(false), 32);
  private readonly rainbow = new Batch(shockwave(true), 2);
  private readonly streaks = new Batch(streak(), 128);
  private readonly batches = [this.streaks, this.sparkles, this.confetti, this.clouds, this.fireballs, this.sparks, this.rings, this.rainbow];
  private readonly bursts: Burst[] = [];
  private detail = 1;
  private frameTime = 1 / 60;

  constructor(scene: Scene) {
    scene.add(...this.jets, ...this.batches);
  }

  onEvent(e: FlightEvent, delay: number): void {
    if (this.motion.matches || e.type === 'wave' || e.type === 'end' || e.type === 'miss') return;
    if (e.type === 'arc') {
      this.bursts.push({
        type: 'arc', x: e.x, y: e.y, toX: e.toX, toY: e.toY,
        vx: 0, vy: 0, phase: Math.random() * tau, power: 1, age: -delay, electric: true,
      });
      return;
    }
    if (e.type === 'shield' || e.type === 'transmute') {
      this.bursts.push({
        type: e.type, x: e.x, y: e.y, vx: 0, vy: 0,
        phase: Math.random() * tau, power: 1.15, age: -delay,
      });
      return;
    }
    const vx = 'vx' in e ? e.vx : 0, vy = 'vy' in e ? e.vy : 0;
    const speed = Math.hypot(vx, vy);
    const phase = Math.random() * tau;
    let power = .88 + Math.min(.44, speed * .023);
    const electric = (e.type === 'impact' && e.damage === 0) ||
      ((e.type === 'bomb' || e.type === 'blast') && e.variant === 3);
    if (e.type === 'impact') power = e.damage === 0 ? .78 : Math.min(1.45, .54 + e.damage * .19);
    if (e.type === 'catch') {
      power = .68 + e.multiplier * .09 + (e.late || e.twin || e.bubbled || e.comet ? .38 : 0) + Math.min(.21, speed * .009);
      if (e.bubbled) this.bursts.push({ type: 'pop', x: e.x, y: e.y, vx, vy, phase, power: 1.08, age: -delay });
    }
    if (e.type === 'kill' && e.variant) {
      power = 1.35;
      for (const side of [-1, 1]) {
        this.bursts.push({ type: 'bomb', x: e.x + side * 1.5, y: e.y + .65, vx: vx + side * 9, vy,
          phase: phase + side, power: .86, age: -delay - (side < 0 ? .08 : .18) });
      }
    }
    const core = e.type === 'nova' ? (e.core ?? 'nova') : undefined;
    const preDelay = e.type === 'nova' && core === 'nova' ? -NOVA_PULL : -delay;
    this.bursts.push({ type: e.type, x: e.x, y: e.y, vx, vy, phase, power, electric, core, age: preDelay });
  }

  reset(): void {
    this.bursts.length = 0;
    for (const jet of this.jets) jet.clearTrail();
    for (const batch of this.batches) batch.count = 0;
  }

  update(dt: number, s: Flight, roll = 0): void {
    if (this.motion.matches) return this.reset();
    // Le budget ne touche qu'aux éléments décoratifs, avec hystérésis.
    if (dt > 0) this.frameTime += (dt - this.frameTime) * .045;
    if (this.frameTime > .026) this.detail = .55;
    if (this.frameTime < .019) this.detail = 1;
    const charged = s.charge === 100;
    for (const jet of this.jets) jet.follow(dt, s.ship, roll, charged, s.multiplier);
    for (const batch of this.batches) batch.count = 0;
    this.trails(s, roll);
    if (s.invulnerable) {
      const pulse = Math.sin(s.invulnerable * .24);
      this.rings.put(s.ship.x, s.ship.y, -.7, pulse > 0 ? blue : snow, 2.15 + .18 * pulse);
    } else if (s.shield) {
      const breath = .08 * Math.sin(s.tick * .08);
      this.rings.put(s.ship.x, s.ship.y, -.65, blue, 2.25 + breath);
    }
    if (s.chronoTicks > 0) {
      const pulse = .16 * Math.sin(s.tick * .15);
      this.rings.put(s.ship.x, s.ship.y, -.75, violet, 3.1 + pulse);
    }
    if (s.multiplier >= 5) {
      for (const side of [-1, 1]) {
        for (let i = 0; i < 6; i++) {
          const t = (s.tick / 36 + i / 6) % 1;
          const drift = .37 * Math.sin(t * tau + i);
          this.sparkles.put(s.ship.x + side * (1.3 + drift) - s.ship.vx * t * .1,
            s.ship.y - .52 + side * roll - t * 3.8, .35, i % 2 ? gold : snow, .13 * (1 - t), .28 * (1 - t));
        }
      }
    }
    if (charged) {
      for (let i = 0; i < 7; i++) {
        const a = i * tau / 7 + s.tick * .034;
        const z = Math.sin(a);
        const size = .14 + .055 * z;
        this.sparkles.put(s.ship.x + Math.cos(a) * 2.05, s.ship.y + z * .8, z * 1.3,
          i % 2 ? gold : snow, size, size * 1.45, a * .5);
      }
    }
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.age += dt;
      const nova = b.type === 'nova';
      if (b.age >= (nova ? 1.25 : 0.8)) {
        this.bursts.splice(i, 1);
        continue;
      }
      if (b.age < 0) {
        if (nova) this.pull(b);
        continue;
      }
      if (b.type === 'arc') {
        if (b.age >= .24) this.bursts.splice(i, 1);
        else this.lightningArc(b);
        continue;
      }
      if (b.type === 'shield' || b.type === 'transmute') {
        if (b.age >= .5) this.bursts.splice(i, 1);
        else this.alchemical(b);
        continue;
      }
      if (b.type === 'pop') this.bubblePop(b);
      else if (b.type === 'bomb' || b.type === 'blast' || b.type === 'kill') this.fire(b);
      else if (b.type === 'graze' || b.type === 'impact') this.shower(b);
      else this.celebrate(b, nova);
    }
    for (const batch of this.batches) batch.upload();
  }

  private trails(s: Flight, roll: number) {
    const { x, y, vx, vy } = s.ship;
    const speed = Math.hypot(vx, vy);
    if (speed > 5) {
      for (const side of [-1, 1]) {
        this.streaks.put(x + 1.25 * side - vx * .044, y + roll * side - vy * .044, -.8,
          s.multiplier === 5 ? gold : blue, .85, speed * .16, Math.atan2(-vx, vy));
      }
    }
    for (const d of s.drops) {
      if (d.comet) {
        const fast = Math.hypot(d.vx, d.vy);
        const angle = Math.atan2(-d.vx, d.vy);
        const tail = Math.max(2.1, fast * .28);
        this.streaks.put(d.x - d.vx * .09, d.y - d.vy * .09, -.55, gold, 1.15, tail, angle);
        for (let i = 0; i < 4; i++) {
          const t = (s.tick * .06 + i * .25) % 1;
          const ox = .34 * Math.sin(t * tau + d.id + i);
          this.sparkles.put(d.x + ox - d.vx * .14 * t, d.y + .45 + tail * .85 * t, .4,
            i % 2 ? gold : snow, .26 * (1 - t * .7), .36 * (1 - t * .7), t * 3);
        }
      }
    }
    for (const d of s.drones) {
      const damage = 1 - d.hp / d.maxHp;
      if (damage < .32) continue;
      const size = d.boss ? 1.8 : 1;
      for (let i = 0; i < Math.ceil(damage * 7 * this.detail); i++) {
        const t = (s.tick * .014 + i * .39) % 1;
        this.clouds.put(d.x - size - d.vx * .38 * t + Math.sin(7 * t) * .18,
          d.y + size * .19 + 2.7 * t, -1.45, smoke[i % 3], size * (.06 + .26 * damage) * (1 - t));
      }
    }
    for (const b of s.shots) {
      if (b.kind === 'laser') {
        for (const side of [-1, 1]) {
          for (let i = 0; i < 9; i++) {
            const t = (s.tick * .027 + i / 9) % 1;
            this.streaks.put(b.x + side * (.82 + .18 * b.level + .23 * Math.sin(t * 32 + s.tick * .35)),
              b.y + t * (11 - b.y), 0, 0xffb7ea, .28, 2.3, Math.sin(t * 37 + s.tick) * .22);
          }
        }
      } else if (b.kind === 'rocket') {
        this.streaks.put(b.x - b.vx * .11, b.y - b.vy * .11, -.3, gold, .58,
          Math.hypot(b.vx, b.vy) * .22, Math.atan2(-b.vx, b.vy));
      }
    }
  }

  private lightningArc({ x, y, toX = x, toY = y, age, phase }: Burst) {
    const fade = 1 - age / .24;
    const dx = toX - x, dy = toY - y;
    const len = Math.max(.2, Math.hypot(dx, dy));
    const nx = -dy / len, ny = dx / len;
    const steps = 3;
    let px = x, py = y;
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      const jag = i === steps ? 0 : .38 * Math.sin(phase + i * 3.1 + age * 55);
      const qx = x + dx * u + nx * jag, qy = y + dy * u + ny * jag;
      const sx = qx - px, sy = qy - py;
      const slen = Math.hypot(sx, sy);
      this.streaks.put((px + qx) / 2, (py + qy) / 2, .45, i % 2 ? snow : blue,
        .42 * fade, slen * 1.18, Math.atan2(-sx, sy));
      px = qx;
      py = qy;
    }
    this.sparkles.put(toX, toY, .8, snow, .48 * fade);
  }

  private alchemical({ x, y, age, phase, type }: Burst) {
    const fade = 1 - age / .5;
    const goldMode = type === 'transmute';
    const spread = 1.1 + 2.6 * (1 - Math.exp(-age * 10));
    this.rings.put(x, y, .35, goldMode ? gold : blue, spread);
    for (let i = 0; i < 10; i++) {
      const a = phase + i * tau / 10;
      this.sparkles.put(x + Math.cos(a) * spread * .9, y + Math.sin(a) * spread * .9, .8,
        i % 2 ? snow : (goldMode ? gold : blue), .34 * fade, .44 * fade, a + age * 4);
    }
  }

  private bubblePop({ x, y, age, phase, power }: Burst) {
    if (age > .46) return;
    const t = age / .46, fade = 1 - t;
    const spread = 1.25 + 1.9 * (1 - Math.exp(-age * 11));
    if (age < .26) this.rings.put(x, y, .3, age < .13 ? blue : pink, spread * power);
    const count = Math.ceil(12 * this.detail);
    for (let i = 0; i < count; i++) {
      const a = phase + i * tau / count;
      const r = spread * (.85 + .35 * Math.sin(i * 5));
      const color = i % 3 === 0 ? snow : i % 3 === 1 ? blue : pink;
      this.sparkles.put(x + Math.cos(a) * r, y + Math.sin(a) * r + age * 1.4, .75,
        color, .28 * fade, .36 * fade, a + t * 3);
    }
  }

  private pull({ x, y, age, phase }: Burst) {
    const t = 1 + age / NOVA_PULL;
    for (let i = 0; i < 32 * this.detail; i++) {
      const a = phase + i * 2.4 + .6 * t;
      const r = (.45 + (1 - t) * (3 + i % 6));
      this.streaks.put(x + r * Math.cos(a), y + r * Math.sin(a), -.8,
        i % 2 ? snow : spectrum[i % 7], .33, r * .63, a - 1.57);
    }
    this.rings.put(x, y, -.6, snow, .6 + 4 * (1 - t));
  }

  private shower({ x, y, vx, vy, age, phase, power, type, electric }: Burst) {
    if (age > .39) return;
    const graze = type === 'graze';
    const angle = Math.atan2(vy, vx);
    const fade = 1 - age / .39;
    if (electric && age < .18) this.rings.put(x, y, .35, blue, 1.05 + age * 5);
    for (let i = 0; i < 14 * this.detail; i++) {
      const a = angle + (graze ? .55 : 1.65) * Math.sin(i * 7 + phase);
      const v = (4 + i % 7) * power;
      const dx = Math.cos(a) * v + vx * .38, dy = Math.sin(a) * v + vy * .38;
      const tint = electric ? (i % 3 === 0 ? snow : i % 3 === 1 ? blue : violet) : (i % 3 ? gold : snow);
      this.sparks.put(x + dx * age, y + dy * age - 8 * age * age, .65, tint,
        .066 * fade, .47 * fade * power, Math.atan2(-dx, dy - 16 * age));
    }
  }

  private fire({ x, y, age, phase, type, power, vx, vy, electric }: Burst): void {
    const size = (type === 'blast' ? .66 : 1) * power;
    const drift = (1 - Math.exp(-age * 4)) * .08;
    x += vx * drift;
    y += vy * drift;
    const spread = 1 - Math.exp(-age * 9);
    if (age < 0.32) this.rings.put(x, y, -1.6, electric ? blue : flame[3], (1 + spread * 3.7) * size);
    const count = Math.ceil(10 * this.detail);
    for (let i = 0; i < count; i++) {
      const a = phase + i * tau / count, dx = Math.cos(a), dy = Math.sin(a);
      const dist = size * (1.4 + 0.54 * Math.sin(i * 4)) * spread;
      const puff = size * Math.sin(Math.PI * age / 0.8) * (0.5 + 0.12 * Math.cos(i * 5));
      this.clouds.put(x + dx * dist, y + dy * dist + age * age * 2, -1.3,
        electric ? violet : smoke[i % 3], puff);
      if (age < 0.65) {
        const ember = size * (1 - age / 0.65);
        this.sparks.put(x + dx * dist * 2.2, y + dy * dist * 2.2 + age * (3 - age * 6), -0.65,
          electric ? (i % 2 ? blue : pink) : flame[i % 4], ember * 0.12, ember * 0.21, a + age * 8);
      }
      if (age > 0.37) continue;
      const hot = 1 - age / 0.38;
      this.fireballs.put(x + dx * dist * 0.76, y + dy * dist * 0.76, -0.85, snow, hot * size * 1.36);
      this.sparks.put(x + dx * dist * 2.6, y + dy * dist * 2.6, 0.85,
        electric ? (i % 2 ? blue : snow) : (i % 2 ? gold : snow),
        hot * 0.115, hot * 0.94, a - Math.PI / 2);
    }
    if (age < 0.3) {
      this.fireballs.put(x, y, -0.71, snow, size * (1 - age / 0.3) * 2.2);
      this.sparkles.put(x, y, 1.2, electric ? blue : snow, (1 - age / 0.3) * 1.7 * size);
    }
  }

  private celebrate(b: Burst, nova: boolean): void {
    let { x, y } = b;
    const { age, phase, type, power, vx, vy } = b;
    const t = age / (nova ? 1.25 : 0.8), remain = 1 - t;
    const size = nova ? 5 : type === 'catch' ? power : 1.26;
    const drift = .034 * (1 - Math.exp(-age * 6));
    x += vx * drift;
    y -= vy * drift;
    const radius = size * (1 - Math.exp(-age * 6));
    const count = Math.ceil(this.detail * (nova ? 76 : 10 * size));
    if (nova) {
      const chrono = b.core === 'chrono', pulsar = b.core === 'pulsar';
      if (age < .15) this.sparkles.put(x, y, 1.5, snow, 3 * (1 - age / .15));
      if (!chrono && !pulsar) this.rainbow.put(x, y, -1.7, snow, age * WAVE_SPEED);
      this.rings.put(x, y, -1.5, pulsar ? gold : snow, age * (chrono ? 38 : 56));
      this.rings.put(x, y, -1.5, chrono ? violet : pulsar ? gold : blue, age * 34);
    } else if (age < 0.28) {
      this.rings.put(x, y, -1.5, type === 'star' ? gold : snow, 0.7 + radius * 1.9);
    }
    for (let i = 0; i < count; i++) {
      const a = phase + i * tau / count;
      const dx = Math.cos(a), dy = Math.sin(a);
      const dist = radius * (2.4 + 1.35 * Math.sin(i * 17 + phase));
      const tint = spectrum[i % spectrum.length];
      const w = Math.min(1, remain * 2) * (nova ? 0.25 : 0.19);
      this.confetti.put(x + dist * dx, y + dist * dy + age * (3 - 8 * age), i % 2 ? 0.8 : -1,
        tint, w, w * 1.8, a + t * 7, i * 9 + t * 12);
      const r = radius * (2.15 + Math.cos(i * 5)) + 0.2;
      const glow = Math.sin(Math.PI * Math.sqrt(t)) * (nova ? 0.5 : 0.3);
      this.sparkles.put(x + dx * r, y + dy * r, 0.8, i % 3 ? snow : gold, glow, glow * 1.25, a + t * 2);
      if (t < 0.36) {
        this.sparks.put(x + dx * r, y + dy * r, -1.2, i % 2 ? tint : snow,
          0.085 * remain, (1 - t / 0.36) * size, a - Math.PI / 2);
      }
    }
  }
}
