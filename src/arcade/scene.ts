import {
  BufferAttribute, BufferGeometry, CanvasTexture, DirectionalLight, Group, HemisphereLight,
  MathUtils, PerspectiveCamera, Points, PointsMaterial, Scene, Sprite, SpriteMaterial,
  WebGLRenderer,
} from 'three';
import { EXIT, speedX, SPEED_Y, type Drop, type Flight, type FlightEvent, type WaveTheme } from '../sim/flight';
import { createBomb, createStar, createStormOrb, Kitten } from './models';
import { Pilot, Landing, falling } from './actors';
import { NOVA_PULL, WAVE_SPEED } from './timing';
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

const skyFilters: Record<WaveTheme, string> = {
  clair: '',
  brise: 'hue-rotate(-10deg) saturate(1.08)',
  baron: 'hue-rotate(18deg) saturate(1.1)',
  bulles: 'hue-rotate(-22deg) saturate(1.16) brightness(1.03)',
  orage: 'hue-rotate(34deg) saturate(1.18) brightness(.93)',
  volt: 'hue-rotate(46deg) saturate(1.25) brightness(.9)',
  cometes: 'hue-rotate(24deg) saturate(1.2)',
  ciseaux: 'hue-rotate(-16deg) saturate(1.14)',
  jumeaux: 'hue-rotate(62deg) saturate(1.18) brightness(.94)',
  cyclone: 'hue-rotate(-30deg) saturate(1.22) brightness(.96)',
  meteores: 'hue-rotate(30deg) saturate(1.24) brightness(.95)',
  bourrasque: 'hue-rotate(14deg) saturate(1.18) brightness(.95)',
  supercellule: 'hue-rotate(52deg) saturate(1.28) brightness(.89)',
};

export class SkyScene {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(35, 1, .1, 90);
  private readonly renderer: WebGLRenderer;
  private readonly pilot = new Pilot();
  private readonly ship = this.pilot.model;
  private readonly arsenal = new Arsenal(this.scene, this.ship);
  private readonly fx = new Effects(this.scene);
  private readonly figures = new Map<number, Group>();
  private readonly rescues: Landing[] = [];
  private readonly swept: { figure: Group; delay: number }[] = [];
  private readonly dust = air();
  private readonly sky = document.querySelector<HTMLElement>('#sky')!;
  private readonly halos = {
    cat: new SpriteMaterial({ map: this.dust.material.map, opacity: .62, depthWrite: false }),
    comet: new SpriteMaterial({ map: this.dust.material.map, color: 0xffb82e, opacity: .9, depthWrite: false }),
    star: new SpriteMaterial({ map: this.dust.material.map, color: 0xfff242, depthWrite: false }),
    bomb: new SpriteMaterial({ map: this.dust.material.map, color: 0xff4e2b, depthWrite: false }),
    storm: new SpriteMaterial({ map: this.dust.material.map, color: 0x36e9ff, opacity: .88, depthWrite: false }),
  };
  private readonly flash = new Sprite(new SpriteMaterial({
    map: this.dust.material.map, color: 0xfffbe3, transparent: true, depthWrite: false,
  }));
  private jolt = 0;
  private direction = 0;
  private novaAge = 1;
  private speed = 0;
  private pan = 0;
  private lift = 0;
  private wind = 0;
  private time = 0;

  constructor(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
    if (!context) throw new Error('WebGL 2 indisponible');
    this.renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    const key = new DirectionalLight(0xfff5e3, 2.25);
    key.position.set(-5, 8, 6);
    const rim = new DirectionalLight(0xffefbc, 3);
    rim.position.set(4, 4, -5);
    this.scene.add(new HemisphereLight(0xfffaff, 0x9cbcff, 2), key, rim, this.ship, this.dust, this.flash);
  }

  resize(): void {
    view = measureViewport();
    const { w, h, unit, centerY } = view;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2, Math.sqrt(3500000 / (w * h))));
    this.renderer.setSize(w, h, false);
    this.camera.fov = MathUtils.radToDeg(2 * Math.atan(h / (2 * unit * distance)));
    this.camera.setViewOffset(w, h, 0, h / 2 - centerY, w, h);
    this.fx.reset();
    this.clearRescues();
    this.novaAge = 1;
  }

  reset(): void {
    for (const obj of this.figures.values()) this.scene.remove(obj);
    this.figures.clear();
    this.clearRescues();
    this.pilot.reset();
    this.arsenal.reset();
    this.fx.reset();
    this.jolt = this.speed = this.pan = this.lift = this.wind = this.time = 0;
    this.novaAge = 1;
    this.flash.visible = false;
    this.sky.style.setProperty('--pan', '0');
    this.sky.style.setProperty('--lift', '0');
    this.sky.style.filter = '';
  }

  private clearRescues() {
    for (const rescue of this.rescues) this.scene.remove(rescue.cat);
    for (const entry of this.swept) this.scene.remove(entry.figure);
    this.rescues.length = this.swept.length = 0;
  }

  events(events: FlightEvent[]): void {
    if (reduced.matches) return;
    const nova = events.find((e): e is Extract<FlightEvent, { type: 'nova' }> =>
      e.type === 'nova' && (!e.core || e.core === 'nova'));
    for (const e of events) {
      // La simulation sauve tout au même tick. La lumière, elle, se propage
      // à partir du lieu du déclenchement, même si le pilote s'est déplacé.
      const delay = nova && 'x' in e ? NOVA_PULL + Math.hypot(e.x - nova.x, e.y - nova.y) / WAVE_SPEED : 0;
      this.fx.onEvent(e, delay);
      this.arsenal.event(e, delay);
      if (e.type === 'transmute') {
        const old = this.figures.get(e.id);
        if (old) {
          this.scene.remove(old);
          this.figures.delete(e.id);
        }
      }
      if (e.type === 'catch') {
        const cat = this.figures.get(e.id);
        if (!(cat instanceof Kitten)) continue;
        cat.setBubble(false);
        this.figures.delete(e.id);
        this.pilot.catch(e);
        const landing = new Landing(cat, e, delay);
        const twin = e.twin && this.rescues.find(r => r.event.id === e.twin);
        if (twin) landing.pair(twin);
        this.rescues.push(landing);
      }
      if (delay && (e.type === 'blast' || e.type === 'star')) {
        const figure = this.figures.get(e.id);
        if (figure) {
          this.figures.delete(e.id);
          this.swept.push({ figure, delay });
        }
      }
      if (e.type === 'bomb' && e.damage) {
        this.jolt = Math.min(.34, .14 + Math.hypot(e.vx, e.vy) * .01);
        this.direction = Math.atan2(e.vy, e.vx);
      }
      if (e.type === 'kill' && e.variant && !nova) {
        this.jolt = .28;
        this.direction = Math.atan2(e.vy, e.vx);
      }
      if (e.type === 'nova' && (!e.core || e.core === 'nova')) {
        this.novaAge = 0;
        this.flash.position.set(e.x, e.y, -.5);
      }
      if (e.type === 'wave') {
        this.sky.style.filter = skyFilters[e.theme];
      }
    }
  }

  private place(d: Drop, ship: Flight['ship']): void {
    let figure = this.figures.get(d.id);
    if (!figure) {
      figure = d.kind === 'cat' ? new Kitten(d.variant)
        : d.kind === 'star' ? createStar()
        : d.kind === 'storm' ? createStormOrb()
        : createBomb();
      const haloKind = d.kind === 'cat' && d.comet ? 'comet' : d.kind;
      const light = new Sprite(this.halos[haloKind]);
      light.position.z = -.65;
      light.scale.setScalar(d.comet ? 3.8 : d.kind === 'star' || d.kind === 'storm' ? 3.4 : 2.9);
      figure.add(light);
      this.figures.set(d.id, figure);
      this.scene.add(figure);
    }
    const angle = this.time * 2.8 + d.id * 3.7;
    const wobble = Math.sin(angle);
    if (figure instanceof Kitten) {
      falling(figure, d, ship, this.time, reduced.matches);
      figure.setBubble(!!d.bubble, reduced.matches ? 0 : Math.sin(angle * 1.6));
    }
    const dive = reduced.matches ? 0 : MathUtils.smoothstep(d.y, 7.5, 10.9);
    // Les nouveaux arrivants quittent la profondeur avant d'atteindre le pilote.
    const depth = 1 + .28 * dive;
    figure.position.set(d.x * depth, d.y * depth, distance * (1 - depth));
    if (d.kind === 'storm') {
      const spin = reduced.matches ? 0 : this.time * 4.2 + d.id;
      figure.rotation.set(.28 * Math.sin(spin * .7), spin * .9, -spin * .55);
    } else {
      const charging = d.comet && d.y > 8.2 && d.vy > -3.8;
      const turn = d.kind === 'star' ? Math.sin(angle * .85) * .89 : Math.cos(angle) * .24;
      const tilt = charging && !reduced.matches ? .48 * Math.sin(this.time * 18 + d.id) : wobble * (d.kind === 'cat' ? .32 : .19);
      figure.rotation.set(d.y * .024 + .1 * wobble, -d.x * .024 + turn,
        tilt + dive * (d.id % 2 ? 1 : -1) * Math.PI);
    }
    const arrival = MathUtils.smoothstep(11 - d.y, 0, 2.25);
    const pulse = d.comet ? 1.08 + .07 * Math.sin(this.time * 14 + d.id)
      : d.kind === 'star' || d.kind === 'storm' ? 1 + wobble * .09 : 1.06;
    figure.scale.setScalar(arrival * pulse);
  }

  private land(s: Flight, dt: number, roll: number): void {
    for (let i = this.rescues.length - 1; i >= 0; i--) {
      const r = this.rescues[i];
      if (r.update(s, dt, roll)) {
        this.scene.remove(r.cat);
        this.rescues.splice(i, 1);
      }
    }
    for (let i = this.swept.length - 1; i >= 0; i--) {
      const entry = this.swept[i];
      entry.delay -= dt;
      if (entry.delay > 0) continue;
      this.scene.remove(entry.figure);
      this.swept.splice(i, 1);
    }
  }

  private frameCamera(s: Flight, dt: number, quiet: boolean) {
    const velocity = Math.hypot(s.ship.vx / speedX(s.width), s.ship.vy / SPEED_Y);
    this.speed = quiet ? 0 : MathUtils.damp(this.speed, velocity, 7, dt);
    this.novaAge = quiet ? 1 : Math.min(1, this.novaAge + dt);
    const t = this.novaAge - NOVA_PULL;
    const pull = t < 0 ? -Math.sin(Math.PI * this.novaAge / NOVA_PULL) : 0;
    const burst = t < 0 || this.novaAge === 1 ? 0 : Math.sin(t * 12) * Math.exp(-t * 6);
    this.flash.visible = t >= 0 && t < .21;
    if (this.flash.visible) {
      this.flash.scale.setScalar(19 + t * 120);
      this.flash.material.opacity = .92 * (1 - t / .21);
    }
    if (t >= 0 && t < dt) {
      this.jolt = .18;
      this.direction = Math.PI / 2;
    }
    this.jolt = quiet ? 0 : this.jolt * Math.exp(-dt * 13);
    const shake = this.jolt * Math.cos(this.time * 92);
    const cross = this.jolt * .44 * Math.sin(this.time * 75);
    // Travelling compensé : la focale change avec la vitesse, mais un pixel
    // au sol garde ses coordonnées de visée et la jauge reste sur le pilote.
    const z = distance - this.speed * 3.5;
    this.camera.fov = MathUtils.radToDeg(2 * Math.atan(view.h / (2 * view.unit * z)));
    this.camera.updateProjectionMatrix();
    this.camera.position.set(shake * Math.cos(this.direction) - cross * Math.sin(this.direction),
      shake * Math.sin(this.direction) + cross * Math.cos(this.direction), z + pull * .95 + burst * 3.8);
  }

  render(s: Flight, dt: number): void {
    const quiet = reduced.matches;
    this.time = quiet ? 0 : this.time + dt;
    const roll = this.pilot.fly(s, this.time, dt, quiet);
    this.frameCamera(s, dt, quiet);
    this.pan = quiet ? 0 : MathUtils.damp(this.pan, s.ship.x / s.width, 3, dt);
    this.lift = quiet ? 0 : MathUtils.damp(this.lift, (s.ship.y + 7.5) / 14, 3, dt);
    this.wind = quiet ? 0 : MathUtils.damp(this.wind, s.wind, 2.2, dt);
    this.sky.style.setProperty('--pan', this.pan.toFixed(4));
    this.sky.style.setProperty('--lift', this.lift.toFixed(4));
    for (const [id, obj] of this.figures) {
      if (!s.drops.some(d => d.id === id)) {
        this.scene.remove(obj);
        this.figures.delete(id);
      }
    }
    for (const d of s.drops) this.place(d, s.ship);
    if (quiet) this.clearRescues();
    else this.land(s, dt, roll);
    this.dust.position.x = -this.pan * 6;
    const dots = this.dust.geometry.attributes.position;
    if (!quiet) {
      for (let i = 0; i < dots.count; i++) {
        const y = dots.getY(i) - dt * (1.6 + i % 5 + this.speed * 6);
        const x = dots.getX(i) + dt * this.wind * (4.5 + (i % 4) * 1.8);
        dots.setY(i, y < -21 ? y + 42 : y);
        dots.setX(i, x > 34 ? x - 68 : x < -34 ? x + 68 : x);
      }
      dots.needsUpdate = true;
    }
    this.arsenal.update(dt, s);
    this.fx.update(dt, s, roll);
    this.renderer.render(this.scene, this.camera);
  }
}
