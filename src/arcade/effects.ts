import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage,
  InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry,
  RingGeometry, Scene, Shape, ShapeGeometry, SphereGeometry,
} from 'three';
import type { Flight, FlightEvent } from '../sim/flight';

const spectrum = [0xff3460, 0xff841d, 0xffed39, 0x40ffd6, 0x399cff, 0x9a50ff, 0xff6ac6];
const snow = 0xffffff, gold = 0xffdb29, blue = 0x2de8ff;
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

  follow(dt: number, ship: Flight['ship'], roll: number, charged: boolean): void {
    const c = Math.cos(roll), s = Math.sin(roll);
    if (dt > 0) {
      const drift = dt * (10 + Math.max(0, -ship.vy));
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
      const w = (0.19 + 0.12 * tail) * Math.sqrt(tail) * (charged ? 1.4 : 1);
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

type Burst = { type: 'catch' | 'star' | 'bomb' | 'blast' | 'nova' | 'ready'; x: number; y: number; age: number; phase: number };

export class Effects {
  private readonly motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly jets = [new Exhaust(-1.3), new Exhaust(1.3)];
  private readonly sparkles = new Batch(glint(), 384);
  private readonly confetti = new Batch(new BoxGeometry(1, 1, 0.19), 256, true);
  private readonly clouds = new Batch(new SphereGeometry(1, 12, 8), 128, true);
  private readonly fireballs = new Batch(fireball(), 96);
  private readonly sparks = new Batch(new SphereGeometry(1, 8, 5), 256);
  private readonly rings = new Batch(shockwave(false), 24);
  private readonly rainbow = new Batch(shockwave(true), 2);
  private readonly batches = [this.sparkles, this.confetti, this.clouds, this.fireballs, this.sparks, this.rings, this.rainbow];
  private readonly bursts: Burst[] = [];

  constructor(scene: Scene) {
    scene.add(...this.jets, ...this.batches);
  }

  onEvent(e: FlightEvent): void {
    if (this.motion.matches || e.type === 'wave' || e.type === 'end' || e.type === 'miss') return;
    this.bursts.push({ type: e.type === 'kill' ? 'bomb' : e.type, x: e.x, y: e.y, age: 0, phase: Math.random() * tau });
  }

  reset(): void {
    this.bursts.length = 0;
    for (const jet of this.jets) jet.clearTrail();
    for (const batch of this.batches) batch.count = 0;
  }

  update(dt: number, s: Flight, roll = 0): void {
    if (this.motion.matches) return this.reset();
    const charged = s.charge === 100;
    for (const jet of this.jets) jet.follow(dt, s.ship, roll, charged);
    for (const batch of this.batches) batch.count = 0;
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
      if (b.type === 'bomb' || b.type === 'blast') this.fire(b);
      else this.celebrate(b, nova);
    }
    for (const batch of this.batches) batch.upload();
  }

  private fire({ x, y, age, phase, type }: Burst): void {
    const size = type === 'blast' ? 0.75 : 1;
    const spread = 1 - Math.exp(-age * 9);
    if (age < 0.32) this.rings.put(x, y, -1.6, flame[3], (1 + spread * 3.7) * size);
    for (let i = 0; i < 10; i++) {
      const a = phase + i * tau / 10, dx = Math.cos(a), dy = Math.sin(a);
      const dist = size * (1.4 + 0.54 * Math.sin(i * 4)) * spread;
      const puff = size * Math.sin(Math.PI * age / 0.8) * (0.5 + 0.12 * Math.cos(i * 5));
      this.clouds.put(x + dx * dist, y + dy * dist + age * age * 2, -1.3, smoke[i % 3], puff);
      if (age < 0.65) {
        const ember = size * (1 - age / 0.65);
        this.sparks.put(x + dx * dist * 2.2, y + dy * dist * 2.2 + age * (3 - age * 6), -0.65,
          flame[i % 4], ember * 0.12, ember * 0.21, a + age * 8);
      }
      if (age > 0.37) continue;
      const hot = 1 - age / 0.38;
      this.fireballs.put(x + dx * dist * 0.76, y + dy * dist * 0.76, -0.85, snow, hot * size * 1.36);
      this.sparks.put(x + dx * dist * 2.6, y + dy * dist * 2.6, 0.85, i % 2 ? gold : snow,
        hot * 0.115, hot * 0.94, a - Math.PI / 2);
    }
    if (age < 0.3) {
      this.fireballs.put(x, y, -0.71, snow, size * (1 - age / 0.3) * 2.2);
      this.sparkles.put(x, y, 1.2, snow, (1 - age / 0.3) * 1.7 * size);
    }
  }

  private celebrate({ x, y, age, phase, type }: Burst, nova: boolean): void {
    const t = age / (nova ? 1.25 : 0.8), remain = 1 - t;
    const size = nova ? 5 : type === 'catch' ? 1 : 1.35;
    const radius = size * (1 - Math.exp(-age * 6));
    const count = nova ? 84 : 12;
    if (nova) {
      this.rainbow.put(x, y, -1.7, snow, age * 51);
      this.rings.put(x, y, -1.5, snow, age * 56);
      this.rings.put(x, y, -1.5, blue, age * 36);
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
