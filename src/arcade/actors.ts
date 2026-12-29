import { MathUtils } from 'three';
import { EXIT, speedX, type Drop, type Flight, type Rescue } from '../sim/flight';
import { Kitten, Ship } from './models';

const { clamp, damp, lerp, smoothstep } = MathUtils;

// Ressort amorti résolu analytiquement, y compris quand une image dure 100 ms.
class Joint {
  value = 0;
  speed = 0;
  constructor(private frequency: number, private friction: number) {}

  step(goal: number, dt: number) {
    const { frequency: w, friction: f } = this;
    const x = this.value - goal, v = this.speed;
    const c = Math.cos(w * dt), s = Math.sin(w * dt) / w, decay = Math.exp(-f * dt);
    this.value = goal + decay * (x * c + (v + f * x) * s);
    this.speed = decay * (v * c - (v * f + (w * w + f * f) * x) * s);
    return this.value;
  }
}

export class Pilot {
  readonly model = new Ship();
  private bank = new Joint(23, 14);
  private ears = new Joint(29, 10);
  private scarf = new Joint(17, 8);
  private gaze = 0;
  private lastSpeed = 0;
  private attention = 0;
  private side = 0;

  reset() {
    this.gaze = this.lastSpeed = this.attention = this.side = 0;
    for (const joint of [this.bank, this.ears, this.scarf]) joint.value = joint.speed = 0;
  }

  catch(e: Rescue) {
    if (!e.wing) return;
    this.bank.speed -= e.wing * Math.min(7, 2 + Math.hypot(e.vx, e.vy) * .24);
    this.attention = .22;
    this.side = e.wing;
  }

  fly(s: Flight, time: number, dt: number, quiet: boolean) {
    const { ship, drops } = s;
    const model = this.model;
    const speed = ship.vx / speedX(s.width);
    const change = speed - this.lastSpeed;
    this.lastSpeed = speed;
    if (quiet) this.reset();
    else {
      this.bank.speed -= 3.6 * change;
      this.ears.speed += 5 * change;
      this.scarf.speed -= 6 * change;
    }
    const roll = quiet ? 0 : clamp(this.bank.step(-.26 * speed, dt), -.47, .47);
    model.position.set(ship.x, ship.y, 0);
    model.rotation.set(.12 - (quiet ? 0 : ship.vy * .009), -ship.x * .018 - roll * .6, roll);
    // Le pilote suit le prochain chat, mais se retourne d'abord vers son passager.
    this.attention -= dt;
    let look = 0, nearest = Infinity;
    for (const d of drops) {
      if (d.kind !== 'cat') continue;
      const dist = Math.abs(d.y - ship.y) + .6 * Math.abs(d.x - ship.x);
      if (dist < nearest) {
        look = clamp((d.x - ship.x) * .25, -1, 1);
        nearest = dist;
      }
    }
    this.gaze = quiet ? 0 : damp(this.gaze, this.attention > 0 ? this.side : look, 13, dt);
    model.head.rotation.set(quiet ? 0 : -.08 + .04 * Math.sin(time * 4), this.gaze * .45, -.55 * roll);
    const bend = quiet ? 0 : this.ears.step(.17 * speed, dt);
    for (let i = 0; i < 2; i++) {
      const twitch = Math.max(0, Math.sin(time * 3 + i * .28) - .93);
      model.ears[i].rotation.z = quiet ? 0 : bend + (i ? -1 : 1) * twitch * 3;
    }
    model.scarf.rotation.z = quiet ? 0 : this.scarf.step(ship.vy * .027 - .25 * speed + .22 * Math.sin(time * 17), dt);
    model.scarf.scale.x = quiet ? 1 : 1 + speed * .28;
    return roll;
  }
}

export function falling(cat: Kitten, d: Drop, ship: Flight['ship'], time: number, quiet: boolean) {
  const dx = ship.x - d.x, dy = ship.y - d.y;
  const reach = quiet ? 0 : 1 - smoothstep(Math.hypot(dx, dy), 1.5, 5);
  const panic = quiet || d.vy >= 0 ? 0 : 1 - smoothstep((d.y - EXIT) / -d.vy, .35, 1.5);
  const phase = time * (6 + d.variant * .65) + d.id * 2.5;
  const wave = quiet ? 0 : .26 * Math.sin(phase) + panic * .72 * Math.sin(phase * 3.1);
  cat.head.rotation.set(reach * .19, reach * clamp(dx * .16, -.36, .36), wave * .19);
  cat.tail.rotation.z = wave * 1.4;
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1;
    const angle = Math.atan2(dy, dx * side);
    cat.paws[i].rotation.z = side * lerp(wave - .2 * panic, clamp(angle - .45, -1.75, .9), reach);
    cat.paws[i].scale.x = 1 + reach * .36;
  }
}

// Le point d'attache suit l'aile. Les pattes et la queue gardent leur élan
// indépendamment de la trajectoire de sauvetage, sans corps physique dans le jeu.
export class Landing {
  private age: number;
  private duration: number;
  private side = 0;
  private fromX: number;
  private fromY: number;
  private spin: number;
  private head = new Joint(19, 8);
  private paws = new Joint(15, 6);
  private tail = new Joint(20, 5);
  private speed: number;

  constructor(readonly cat: Kitten, readonly event: Rescue, delay: number) {
    this.age = -delay;
    this.speed = Math.hypot(event.vx, event.vy);
    this.duration = (event.wing ? .54 : event.by === 'nova' ? .44 : .38) + .025 * Math.sin(event.id);
    this.fromX = event.x;
    this.fromY = event.y;
    this.spin = cat.rotation.z;
    this.head.speed = clamp(-event.vx, -9, 9);
    this.paws.speed = Math.min(14, this.speed);
    this.tail.speed = -this.paws.speed;
  }

  pair(other: Landing) {
    const side = this.fromX < other.fromX ? -1 : 1;
    for (const r of [this, other]) {
      r.side = r === this ? side : -side;
      r.fromX = r.cat.position.x;
      r.fromY = r.cat.position.y;
      r.duration = .49;
      r.age = 0;
    }
  }

  update(s: Flight, dt: number, roll: number) {
    const { cat, event, side } = this;
    const before = this.age;
    this.age += dt;
    if (this.age < 0) return false;
    const t = this.age / this.duration;
    if (t >= 1) return true;
    const { x, y } = s.ship;
    const wing = event.wing;
    let bounce = 0;
    if (side) {
      // Les museaux se touchent, puis les deux chats bondissent ensemble.
      const approach = smoothstep(t, 0, .38);
      const leap = smoothstep(t, .48, 1);
      bounce = Math.sin(leap * Math.PI);
      const offset = side * (.64 + .64 * bounce) * (1 - leap);
      cat.position.set(lerp(this.fromX, x + offset, approach),
        lerp(this.fromY, y + 1.52 * (1 - leap) + bounce, approach), 1 + bounce);
      if (before < this.duration * .38 && t >= .38) {
        this.head.speed -= side * 12;
        this.paws.speed = 10;
      }
    } else if (wing) {
      const grip = smoothstep(t, 0, .19), leap = smoothstep(t, .42, 1);
      bounce = Math.sin(leap * Math.PI);
      const offset = wing * 1.42 * (1 - leap);
      cat.position.set(lerp(this.fromX, x + offset * Math.cos(roll), grip),
        lerp(this.fromY, y + offset * Math.sin(roll) + .34 + 1.3 * bounce, grip), 1 + bounce);
    } else {
      const approach = smoothstep(t, 0, 1);
      bounce = Math.sin(Math.PI * t);
      const drift = event.by === 'nova' ? (this.fromX - x) * .18 : event.vx * .028;
      cat.position.set(lerp(this.fromX, x, approach) + drift * bounce,
        lerp(this.fromY, y, approach) + bounce * Math.min(1.7, .72 + this.speed * .034), 1 + bounce);
    }
    const size = (1 - smoothstep(t, .53, 1)) * (1 - .25 * smoothstep(t, 0, .25));
    const squeeze = .18 * Math.sin(Math.min(1, t * 4) * Math.PI);
    cat.scale.set(size * (1 + squeeze), size * (1 - squeeze + .1 * bounce), size);
    cat.rotation.set(0, -(side || wing) * .4 * (1 - t), this.spin * (1 - t) - (side || wing) * bounce * .42);
    cat.head.rotation.set(0, 0, this.head.step((side || wing) * .16, dt));
    const bend = this.paws.step(wing && t < .42 ? -1.65 : .55, dt);
    cat.paws[0].rotation.z = -bend;
    cat.paws[1].rotation.z = bend;
    cat.tail.rotation.z = this.tail.step(.43 * bounce, dt);
    return false;
  }
}
