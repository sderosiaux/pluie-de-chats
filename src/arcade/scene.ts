import {
  BufferAttribute, BufferGeometry, CanvasTexture, DirectionalLight, Group, HemisphereLight,
  MathUtils, PerspectiveCamera, Points, PointsMaterial, Scene, Sprite, SpriteMaterial,
  WebGLRenderer,
} from 'three';
import { EXIT, type Drop, type Flight, type FlightEvent } from '../sim/flight';
import { createBomb, createKitten, createShip, createStar } from './models';
import { Effects } from './effects';
import { Arsenal } from './arsenal';

const distance = 32;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

// La taille des commandes change le cadrage, jamais la largeur de simulation.
// Le dernier chaton doit rester visible en entier avant de franchir EXIT.
function measureViewport() {
  const w = window.innerWidth, h = window.innerHeight;
  const hudMargin = MathUtils.clamp(.105 * h, 57, 102);
  const scale = Math.max(1, Math.min(w / 11, (h - 2 * hudMargin) / 16.8));
  const width = Math.min(34, w / scale);
  const top = document.querySelector('.status')!.getBoundingClientRect().bottom;
  const bottom = document.querySelector('.bottom')!.getBoundingClientRect().top - 8;
  const lowest = EXIT - 1.25;
  const unit = Math.max(1, Math.min(scale, (bottom - top) / (7.5 - lowest)));
  const centerY = Math.min(h / 2, bottom + lowest * unit);
  return { w, h, unit, width, centerY };
}

let view: ReturnType<typeof measureViewport>;
export const viewport = () => view;

function haloTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const g = canvas.getContext('2d')!;
  const light = g.createRadialGradient(48, 48, 0, 48, 48, 48);
  light.addColorStop(0, '#fff');
  light.addColorStop(.48, '#ffffff88');
  light.addColorStop(1, '#ffffff00');
  g.fillStyle = light;
  g.fillRect(0, 0, 96, 96);
  return new CanvasTexture(canvas);
}

function air() {
  const coords = new Float32Array(3 * 180);
  for (let i = 0; i < coords.length; i += 3) {
    coords[i] = (Math.random() - .5) * 68;
    coords[i + 1] = (Math.random() - .5) * 42;
    coords[i + 2] = -4 - Math.random() * 24;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(coords, 3));
  const material = new PointsMaterial({ size: .15, transparent: true, opacity: .62, depthWrite: false, map: haloTexture() });
  return new Points(geo, material);
}

export class SkyScene {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(35, 1, .1, 90);
  private readonly renderer: WebGLRenderer;
  private readonly ship = createShip();
  private readonly arsenal = new Arsenal(this.scene, this.ship);
  private readonly fx = new Effects(this.scene);
  private readonly figures = new Map<number, Group>();
  private readonly rescues: { kitten: Group; x: number; y: number; age: number }[] = [];
  private readonly dust = air();
  private readonly sky = document.querySelector<HTMLElement>('#sky')!;
  private readonly halos = {
    cat: new SpriteMaterial({ map: this.dust.material.map, opacity: .62, depthWrite: false }),
    star: new SpriteMaterial({ map: this.dust.material.map, color: 0xfff242, depthWrite: false }),
    bomb: new SpriteMaterial({ map: this.dust.material.map, color: 0xff4e2b, depthWrite: false }),
  };
  private roll = 0;
  private jolt = 0;
  private pulse = 0;
  private pan = 0;
  private lift = 0;
  private time = 0;

  constructor(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
    if (!context) throw new Error('WebGL 2 indisponible');
    this.renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    const key = new DirectionalLight(0xfff5e3, 2.25);
    key.position.set(-5, 8, 6);
    const rim = new DirectionalLight(0xffefbc, 3);
    rim.position.set(4, 4, -5);
    this.scene.add(new HemisphereLight(0xfffaff, 0x9cbcff, 2), key, rim, this.ship, this.dust);
  }

  resize(): void {
    view = measureViewport();
    const { w, h, unit, centerY } = view;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2, Math.sqrt(3500000 / (w * h))));
    this.renderer.setSize(w, h, false);
    this.camera.fov = MathUtils.radToDeg(2 * Math.atan(h / (2 * unit * distance)));
    this.camera.setViewOffset(w, h, 0, h / 2 - centerY, w, h);
    this.fx.reset();
  }

  reset(): void {
    for (const obj of this.figures.values()) this.scene.remove(obj);
    this.figures.clear();
    for (const rescue of this.rescues) this.scene.remove(rescue.kitten);
    this.rescues.length = 0;
    this.arsenal.reset();
    this.fx.reset();
    this.jolt = this.roll = this.pulse = this.pan = this.lift = this.time = 0;
    this.sky.style.setProperty('--pan', '0');
    this.sky.style.setProperty('--lift', '0');
    this.sky.style.filter = '';
  }

  event(e: FlightEvent): void {
    this.fx.onEvent(e);
    if (reduced.matches) return;
    if (e.type === 'catch') {
      const kitten = this.figures.get(e.id);
      if (kitten) {
        this.figures.delete(e.id);
        this.rescues.push({ kitten, x: e.x, y: e.y, age: 0 });
      }
    }
    if (e.type === 'bomb' || (e.type === 'miss' && e.damage)) this.jolt = .26;
    if (e.type === 'nova') this.pulse = 1;
    if (e.type === 'wave') {
      const hue = [0, 17, -11, 32][(e.wave - 1) % 4];
      this.sky.style.filter = `hue-rotate(${hue}deg)`;
    }
  }

  private place(d: Drop): void {
    let figure = this.figures.get(d.id);
    if (!figure) {
      figure = d.kind === 'cat' ? createKitten(d.variant) : d.kind === 'star' ? createStar() : createBomb();
      const light = new Sprite(this.halos[d.kind]);
      light.position.z = -.65;
      light.scale.setScalar(d.kind === 'star' ? 3.4 : 2.9);
      figure.add(light);
      this.figures.set(d.id, figure);
      this.scene.add(figure);
    }
    const dive = reduced.matches ? 0 : MathUtils.smoothstep(d.y, 7.5, 10.9);
    // Les nouveaux arrivants quittent la profondeur avant d'atteindre le pilote.
    const depth = 1 + .28 * dive;
    figure.position.set(d.x * depth, d.y * depth, distance * (1 - depth));
    const angle = this.time * 2.8 + d.id * 3.7;
    const wobble = Math.sin(angle);
    const turn = d.kind === 'star' ? Math.sin(angle * .85) * .89 : Math.cos(angle) * .24;
    figure.rotation.set(d.y * .024 + .1 * wobble, -d.x * .024 + turn,
      wobble * (d.kind === 'cat' ? .32 : .19) + dive * (d.id % 2 ? 1 : -1) * Math.PI);
    const arrival = MathUtils.smoothstep(11 - d.y, 0, 2.25);
    figure.scale.setScalar(arrival * (d.kind === 'star' ? 1 + wobble * .09 : 1.06));
  }

  private land(s: Flight, dt: number): void {
    for (let i = this.rescues.length - 1; i >= 0; i--) {
      const r = this.rescues[i];
      const t = Math.min(1, (r.age += dt) / (this.pulse > .25 ? .4 : .24));
      if (t >= 1) {
        this.scene.remove(r.kitten);
        this.rescues.splice(i, 1);
        continue;
      }
      const lift = Math.sin(Math.PI * t);
      const x = MathUtils.lerp(r.x, s.ship.x, t * t);
      const y = MathUtils.lerp(r.y, s.ship.y, t * t);
      r.kitten.position.set(x, y + lift, 1 + 2.4 * lift);
      r.kitten.rotation.y = 2 * Math.PI * t;
      r.kitten.scale.setScalar(1 - t * t);
    }
  }

  render(s: Flight, dt: number): void {
    const quiet = reduced.matches;
    this.time = quiet ? 0 : this.time + dt;
    this.roll = quiet ? 0 : MathUtils.damp(this.roll, -s.ship.vx * .012, 14, dt);
    this.pan = quiet ? 0 : MathUtils.damp(this.pan, s.ship.x / s.width, 3, dt);
    this.lift = quiet ? 0 : MathUtils.damp(this.lift, (s.ship.y + 7.5) / 14, 3, dt);
    this.sky.style.setProperty('--pan', this.pan.toFixed(4));
    this.sky.style.setProperty('--lift', this.lift.toFixed(4));
    this.ship.position.set(s.ship.x, s.ship.y, 0);
    this.ship.rotation.set(.12 - s.ship.vy * .009, -s.ship.x * .018 - this.roll * .6, this.roll);
    this.ship.visible = quiet || !s.invulnerable || s.invulnerable % 18 > 4;
    for (const [id, obj] of this.figures) {
      if (!s.drops.some(d => d.id === id)) {
        this.scene.remove(obj);
        this.figures.delete(id);
      }
    }
    for (const d of s.drops) this.place(d);
    this.land(s, dt);
    this.dust.position.x = -this.pan * 6;
    const dots = this.dust.geometry.attributes.position;
    if (!quiet) {
      for (let i = 0; i < dots.count; i++) {
        const y = dots.getY(i) - dt * (1.6 + i % 5);
        dots.setY(i, y < -21 ? y + 42 : y);
      }
      dots.needsUpdate = true;
    }
    this.jolt = Math.max(0, this.jolt - dt);
    this.pulse = Math.max(0, this.pulse - dt * 1.6);
    this.camera.position.set(this.jolt * Math.cos(this.time * 95), this.jolt * Math.sin(this.time * 82),
      distance + this.pulse * Math.sin((1 - this.pulse) * 6) * 2.6);
    this.arsenal.update(dt, s);
    this.fx.update(dt, s, this.roll);
    this.renderer.render(this.scene, this.camera);
  }
}
