import {
  BufferAttribute, BufferGeometry, Color, CylinderGeometry, Group, LatheGeometry,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, RingGeometry, Scene, Shape,
  TorusGeometry, Vector2, Vector3,
} from 'three';
import { wingmanPos, type CoreId, type Drone, type DroneRole, type Flight, type FlightEvent, type ModuleId, type Shot, type Weapon } from '../sim/flight';
import { laserWidth, SHOT_ORIGIN_Y } from '../sim/weapons';
import { Sculpt } from './models';

const navy = 0x171d45, metal = 0x47518b, cream = 0xfff9df, gold = 0xffaa12;
const purple = 0x7722ed, pink = 0xff2158, aqua = 0x16e1ff, white = 0xffffff, sides = [-1, 1];
const paints: Record<Weapon, { shell: number; light: number; core: number }> = {
  cannon: { shell: 0x0064f6, light: 0x0cdeff, core: 0xbcffff },
  spread: { shell: 0xff4410, light: 0xff9900, core: 0xfff450 },
  tesla: { shell: 0x3b28ff, light: 0x14f1ff, core: 0xe4ffff },
  laser: { shell: 0xc518ea, light: 0xff0e94, core: 0xffb7ea },
  boomerang: { shell: 0xe86100, light: 0xffcb19, core: 0xfff8b8 },
  rocket: { shell: 0x009751, light: 0x55ed1a, core: 0xe9ff8c },
};
const enamel = new MeshStandardMaterial({ vertexColors: true, roughness: .34 });
const hit = new MeshStandardMaterial({ vertexColors: true, emissive: 0xff7c66 });
const neon = new MeshBasicMaterial({ vertexColors: true });
const luminous = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });

const shapes = new Map<string, BufferGeometry>();

function model(name: string, build: (parts: Sculpt) => void): BufferGeometry {
  let shape = shapes.get(name);
  if (!shape) {
    const p = new Sculpt();
    build(p);
    shape = p.finish();
    shapes.set(name, shape);
  }
  return shape;
}

function ring(p: Sculpt, color: number, y: number, radius: number, width: number, x = 0, z = 0) {
  p.add(new TorusGeometry(radius, width, 6, 24), color, [x, y, z], [Math.PI / 2, 0, 0]);
}

function tube(p: Sculpt, color: number, y: number, radius: number, length: number, x = 0, z = 0) {
  p.add(new CylinderGeometry(radius, radius, length, 20), color, [x, y, z]);
}

function shell(p: Sculpt, color: number, points: [number, number][]) {
  p.add(new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), 24), color, [0, 0, 0]);
}

function fin(p: Sculpt, color: number, sign: number, profile: [number, number][]) {
  const path = new Shape(profile.map(([x, y]) => new Vector2(sign * x, y)));
  p.relief(color, path, [0, 0, -.04], .017, .08);
}

function missile(p: Sculpt) {
  const { shell: green, light } = paints.rocket;
  shell(p, cream, [[0, -.41], [.184, -.41], [.205, -.34], [.205, .216], [.18, .26], [0, .26]]);
  shell(p, light, [[.206, .22], [.196, .32], [.14, .442], [.041, .576], [0, .595]]);
  tube(p, navy, .2, .21, .06);
  tube(p, green, -.155, .212, .155);
  tube(p, navy, -.409, .166, .11);
  ring(p, gold, -.467, .145, .027);
  for (const side of sides) {
    fin(p, green, side, [[.15, -.33], [.316, -.456], [.316, -.206], [.15, -.02]]);
  }
  p.oval(0xeaff9d, [-.067, .36, .144], [.037, .102, .029], -.385);
  p.oval(navy, [0, .038, .182], [.108, .108, .046]);
  p.oval(light, [0, .038, .221], [.073, .073, .027]);
}

function chakramDisc(p: Sculpt, radius = 0.56) {
  const { shell: amber, light, core } = paints.boomerang;
  p.add(new TorusGeometry(radius, radius * 0.21, 10, 32), light, [0, 0, 0]);
  p.add(new TorusGeometry(radius * 0.72, radius * 0.09, 8, 28), amber, [0, 0, 0.04]);
  p.oval(navy, [0, 0, 0], [radius * 0.36, radius * 0.36, 0.12], 0, 0, 18);
  p.oval(core, [0, 0, 0.07], [radius * 0.22, radius * 0.22, 0.09], 0, 0, 16);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    const bx = Math.cos(a) * radius * 1.08, by = Math.sin(a) * radius * 1.08;
    p.oval(pink, [bx, by, 0], [radius * 0.28, radius * 0.12, 0.07], a + 0.55);
    p.oval(core, [bx * 0.92, by * 0.92, 0.05], [radius * 0.13, radius * 0.06, 0.05], a + 0.55);
  }
}

// Le même volume sert au montage sur les ailes et aux rendus transparents de la boutique.
export function weaponGeometry(kind: Weapon) {
  return model(kind, p => {
    const { shell: paint, light, core } = paints[kind];
    shell(p, navy, [[0, -.78], [.42, -.78], [.489, -.715], [.489, -.419], [.343, .034], [0, .034]]);
    shell(p, paint, [[.441, -.68], [.529, -.59], [.55, -.54], [.55, -.182], [.452, -.095], [0, -.095]]);
    ring(p, light, -.626, .485, .044);
    ring(p, cream, -.18, .513, .038);
    p.oval(navy, [0, -.378, .508], [.241, .148, .066]);
    for (const i of [-1, 0, 1]) p.oval(core, [i * .12, -.375, .572], [.033, .079, .021], -.348);
    for (const s of sides) {
      p.oval(navy, [s * .521, -.372, 0], [.084, .198, .199]);
      p.oval(gold, [s * .574, -.372, 0], [.047, .13, .131]);
      p.oval(cream, [s * .611, -.372, 0], [.017, .064, .064]);
    }
    if (kind === 'cannon') {
      tube(p, light, .135, .411, .394);
      ring(p, navy, .115, .415, .048);
      shell(p, paint, [[.38, .221], [.486, .301], [.49, .519], [.456, .607], [.37, .608]]);
      ring(p, cream, .332, .475, .045);
      ring(p, navy, .599, .39, .083);
      ring(p, light, .642, .343, .055);
      p.oval(0x008eff, [0, .605, 0], [.305, .092, .305]);
      p.oval(core, [0, .682, 0], [.193, .055, .193]);
    } else if (kind === 'spread') {
      tube(p, metal, -.076, .487, .15);
      for (let i = 0; i < 3; i++) {
        const x = Math.sin(i * Math.PI * 2 / 3) * .322;
        const z = Math.cos(i * Math.PI * 2 / 3) * .322;
        tube(p, navy, .241, .224, .589, x, z);
        tube(p, paint, .436, .25, .347, x, z);
        ring(p, light, .221, .211, .039, x, z);
        tube(p, navy, .615, .23, .039, x, z);
        ring(p, gold, .618, .21, .043, x, z);
        p.oval(0xff6110, [x, .635, z], [.148, .055, .148]);
        p.oval(core, [x, .678, z], [.094, .029, .094]);
      }
    } else if (kind === 'tesla') {
      tube(p, navy, .26, .19, .68);
      for (const n of [0, 1, 2]) {
        const r = .44 - n * .055, y = .04 + n * .19;
        ring(p, gold, y, r, .052);
        ring(p, light, y + .055, r - .02, .036);
      }
      p.oval(paint, [0, .68, 0], [.26, .26, .26], 0, 0, 20);
      p.oval(light, [0, .72, 0], [.21, .21, .21], 0, 0, 18);
      p.oval(core, [-.05, .79, .14], [.085, .085, .06], -.3);
      for (const s of sides) {
        fin(p, gold, s, [[.38, -.08], [.58, .14], [.52, .62], [.39, .75], [.35, .42]]);
        p.oval(light, [s * .49, .45, 0], [.04, .21, .04]);
      }
    } else if (kind === 'laser') {
      tube(p, light, .224, .258, .63);
      for (const n of [0, 1, 2]) {
        ring(p, purple, .023 + n * .164, .356 - .026 * n, .079);
        ring(p, cream, .049 + n * .164, .422 - .025 * n, .021);
      }
      ring(p, gold, .52, .259, .066);
      p.oval(light, [0, .659, 0], [.25, .31, .25], 0, 0, 18);
      p.oval(core, [-.056, .743, .18], [.092, .157, .072], -.23);
      for (const s of sides) {
        fin(p, paint, s, [[.386, -.167], [.575, .023], [.46, .709], [.382, .914], [.336, .309]]);
        p.oval(core, [s * .452, .258, .071], [.029, .273, .018], s * .144);
      }
    } else if (kind === 'boomerang') {
      tube(p, navy, .08, .36, .24);
      ring(p, gold, .18, .39, .052);
      for (const s of sides) {
        fin(p, paint, s, [[.34, -.12], [.62, .16], [.58, .58], [.38, .44]]);
      }
      const disc = new Sculpt();
      chakramDisc(disc, .46);
      p.insert(disc.finish().rotateX(.35).translate(0, .52, .06));
    } else {
      tube(p, 0x015549, .042, .447, .284);
      ring(p, light, .082, .445, .052);
      ring(p, navy, .191, .424, .063);
      const warhead = new Sculpt();
      missile(warhead);
      p.insert(warhead.finish().scale(1.307, 1.307, 1.307).translate(0, .281, 0));
      for (const s of sides) {
        fin(p, light, s, [[.352, -.312], [.666, -.492], [.646, -.199], [.44, .094]]);
      }
    }
  });
}

// Figurines 3D des modules et noyaux pour les rendus transparents de l'armurerie.
export function badgeGeometry(id: ModuleId | CoreId): BufferGeometry {
  return model('badge-' + id, p => {
    switch (id) {
      case 'magnet': {
        const arch = new TorusGeometry(.52, .18, 14, 32, Math.PI);
        p.add(arch, 0xf21d3f, [0, .1, 0]);
        for (const s of sides) {
          tube(p, 0xf21d3f, -.14, .18, .48, s * .52);
          tube(p, cream, -.44, .185, .2, s * .52);
          p.oval(aqua, [s * .52, -.62, 0], [.13, .06, .13]);
        }
        p.oval(gold, [0, .12, 0], [.22, .22, .12]);
        break;
      }
      case 'dynamo': {
        tube(p, navy, 0, .34, .92);
        for (const y of [-.3, 0, .3]) {
          ring(p, aqua, y, .48, .07);
          ring(p, gold, y + .08, .42, .035);
        }
        for (const s of sides) p.oval(0x7b2cff, [0, s * .52, 0], [.38, .16, .38]);
        p.oval(white, [0, .66, 0], [.16, .16, .16]);
        break;
      }
      case 'turbo': {
        for (const s of sides) {
          const x = s * .34;
          tube(p, 0xf21d3f, .06, .24, .72, x);
          p.oval(cream, [x, .42, 0], [.238, .22, .238], 0, 0, 20);
          ring(p, gold, .41, .242, .03, x);
          tube(p, navy, -.36, .21, .18, x);
          p.oval(aqua, [x, -.52, 0], [.17, .24, .17]);
          fin(p, gold, s, [[.48, -.28], [.86, -.44], [.78, .12], [.48, .28]]);
        }
        ring(p, navy, .08, .36, .06);
        break;
      }
      case 'aegis': {
        p.oval(0x0088ee, [0, 0, -.06], [.72, .78, .24], 0, 0, 24);
        p.oval(0x52f2ff, [0, 0, .06], [.58, .64, .22], 0, 0, 22);
        p.add(new TorusGeometry(.68, .075, 10, 32), gold, [0, 0, .05]);
        p.oval(white, [-.22, .26, .24], [.16, .08, .04], .55);
        p.oval(gold, [0, -.02, .25], [.18, .22, .08]);
        break;
      }
      case 'wingman': {
        p.insert(wingmanGeometry().clone().scale(1.35, 1.35, 1.35));
        break;
      }
      case 'overclock': {
        p.oval(0x28123b, [0, 0, 0], [.62, .62, .34], 0, 0, 26);
        p.add(new TorusGeometry(.66, .075, 10, 32), 0xff2158, [0, 0, .04]);
        p.add(new TorusGeometry(.42, .055, 10, 28), gold, [0, 0, .31]);
        for (let i = 0; i < 6; i++) {
          const a = i * Math.PI / 3;
          p.oval(i % 2 ? gold : 0xff4410, [Math.cos(a) * .74, Math.sin(a) * .74, 0], [.13, .13, .1]);
        }
        p.oval(0xff5e1a, [0, 0, .28], [.28, .28, .12], 0, 0, 18);
        p.oval(0xfff48f, [0, 0, .34], [.19, .19, .1], 0, 0, 16);
        break;
      }
      case 'nova': {
        p.oval(0xff6b00, [0, 0, 0], [.54, .54, .54], 0, 0, 24);
        p.oval(0xffe135, [0, 0, .08], [.44, .44, .44], 0, 0, 22);
        p.add(new TorusGeometry(.76, .055, 8, 36), pink, [0, 0, 0], [.7, .3, 0]);
        p.add(new TorusGeometry(.76, .05, 8, 36), aqua, [0, 0, 0], [-.7, .3, .5]);
        for (let i = 0; i < 8; i++) {
          const a = i * Math.PI / 4;
          p.oval(gold, [Math.cos(a) * .68, Math.sin(a) * .68, 0], [.18, .08, .08], a);
        }
        break;
      }
      case 'chrono': {
        p.oval(0x1b2468, [0, 0, 0], [.64, .64, .26], 0, 0, 26);
        p.oval(0x88f7ff, [0, 0, .08], [.52, .52, .22], 0, 0, 24);
        p.add(new TorusGeometry(.66, .08, 10, 36), gold, [0, 0, .06]);
        tube(p, gold, .78, .12, .14);
        ring(p, gold, .9, .14, .035);
        p.oval(navy, [0, 0, .28], [.08, .08, .06]);
        p.cord(navy, .045, [0, 0, .28], [0, .32, .28]);
        p.cord(pink, .04, [0, 0, .28], [.24, -.12, .28]);
        break;
      }
      case 'pulsar': {
        p.oval(gold, [0, 0, 0], [.48, .48, .36], 0, 0, 26);
        p.oval(0xfff9b8, [-.12, .14, .34], [.14, .09, .05], .45, 0, 14);
        p.add(new TorusGeometry(.74, .06, 8, 36), 0x55ed1a, [0, 0, 0], [.45, -.35, 0]);
        for (let i = 0; i < 5; i++) {
          const a = i * Math.PI * 2 / 5 - Math.PI / 2;
          p.oval(0xff8c00, [Math.cos(a) * .66, Math.sin(a) * .66, 0], [.24, .11, .1], a);
          p.oval(0xfff6a8, [Math.cos(a) * .58, Math.sin(a) * .58, .09], [.13, .055, .05], a);
        }
        break;
      }
    }
  });
}

function wingmanGeometry(): BufferGeometry {
  return model('drone-ronron', p => {
    p.oval(0x00b7c7, [0, 0, 0], [.52, .42, .44], 0, 0, 26);
    p.oval(cream, [0, .21, 0], [.38, .22, .32], 0, 0, 22);
    ring(p, gold, .22, .37, .034);
    p.oval(navy, [0, -.03, .36], [.29, .17, .14], 0, 0, 18);
    p.oval(aqua, [0, -.02, .45], [.2, .1, .07], 0, 0, 16);
    for (const s of sides) {
      const ear = new Shape();
      ear.moveTo(s * .12, .32);
      ear.lineTo(s * .34, .6);
      ear.lineTo(s * .43, .24);
      ear.closePath();
      p.relief(gold, ear, [0, 0, -.06], .03, .12);
      p.oval(navy, [s * .54, -.06, 0], [.14, .11, .18]);
      p.oval(gold, [s * .54, .08, 0], [.09, .09, .09]);
    }
    ring(p, gold, -.28, .34, .045);
  });
}

// Les dégradés sont portés par la géométrie. Le cœur blanc reste lisible
// contre le ciel et le bord coloré se détache des nuages sans passe de bloom.
const segments = 24;
function glow(kind: Weapon, form: 'trail' | 'beam' | 'flare' | 'ray'): BufferGeometry {
  const key = kind + form;
  const cached = shapes.get(key);
  if (cached) return cached;
  const { shell, light, core } = paints[kind];
  const plane = form === 'flare' ? new RingGeometry(0, .5, 24, 12) : new PlaneGeometry(1, 1, segments, form === 'ray' ? 48 : 4);
  const position = plane.attributes.position;
  const colors = new BufferAttribute(new Float32Array(position.count * 4), 4);
  const tint = new Color();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i);
    const r = 2 * (form === 'flare' ? Math.hypot(x, y) : Math.abs(x));
    tint.setHex(r < .17 ? white : r < .25 ? core : r < .48 ? light : shell);
    const a = Math.min(1, Math.max(0, 1 - r) * 1.76);
    const tail = form === 'trail' ? y + .5 : 1;
    if (form === 'trail') position.setX(i, x * (.12 + .88 * tail));
    colors.setXYZW(i, tint.r, tint.g, tint.b, a * a * tail);
  }
  plane.setAttribute('color', colors);
  shapes.set(key, plane);
  return plane;
}

const dronePalettes: Record<string, { hull: number; mid: number; glare: number; eye: number; cheek: number; pod: number }> = {
  scout:  { hull: purple,   mid: 0x32105f, glare: 0xb879ff, eye: pink,   cheek: 0xb436ff, pod: pink },
  diver:  { hull: 0x007cf0, mid: 0x0c347a, glare: 0x8cf4ff, eye: aqua,   cheek: 0x18c4ff, pod: gold },
  bomber: { hull: 0xc21b3f, mid: 0x561029, glare: 0xff8fa3, eye: gold,   cheek: 0xff5136, pod: gold },
  baron:  { hull: purple,   mid: 0x32105f, glare: 0xb879ff, eye: pink,   cheek: 0xb436ff, pod: gold },
  volt:   { hull: 0x1f36b8, mid: 0x101c64, glare: 0x8bf8ff, eye: aqua,   cheek: 0x30d5ff, pod: aqua },
  twin0:  { hull: 0xd9164b, mid: 0x590b2a, glare: 0xff94b2, eye: gold,   cheek: 0xff4c79, pod: gold },
  twin1:  { hull: 0x008b74, mid: 0x083e3b, glare: 0x8affdf, eye: 0x6dffea, cheek: 0x1ee0b5, pod: gold },
};

function droneGeometry(role: DroneRole, parity: number) {
  const key = role === 'twins' ? 'twin' + parity : role;
  return model('coque-' + key, p => {
    const pal = dronePalettes[key];
    p.oval(pal.hull, [0, 0, 0], [.838, .682, .507], 0, 0, 24);
    p.oval(pal.mid, [0, -.031, .139], [.779, .508, .497], 0, 0, 20);
    p.oval(0x140d32, [0, -.059, .199], [.712, .434, .478], 0, 0, 22);
    p.oval(pal.glare, [-.263, .505, .257], [.143, .042, .045], .363);
    p.oval(navy, [0, -.554, 0], [.329, .204, .314]);
    p.oval(pal.eye, [0, -.669, .091], [.209, .115, .245]);
    if (role === 'bomber') {
      ring(p, gold, -.42, .48, .045);
      for (const s of sides) tube(p, navy, -.62, .11, .22, s * .28, .12);
    }
    if (role === 'volt') {
      p.add(new TorusGeometry(.96, .036, 6, 32), aqua, [0, -.08, .04], [1.22, 0, 0]);
    }
    for (const side of sides) {
      p.oval(metal, [side * .791, .126, 0], [.214, .083, .108], side * .919);
      tube(p, navy, .305, .081, .298, side * .919);
      p.oval(pal.pod, [side * .919, .306, 0], [.143, .15, .149]);
      p.oval(pal.eye, [side * .29, .023, .618], [.216, .101, .063], side * .47, side * .365);
      p.oval(0xffdf6c, [side * .277, .025, .665], [.131, .051, .051], side * .47, side * .365);
      p.oval(pal.cheek, [side * .722, -.177, .198], [.122, .204, .182], side * -.37);
      p.oval(cream, [side * .218, -.274, .553], [.048, .081, .076], side * .164);
      if (role === 'diver' || role === 'volt') {
        fin(p, pal.pod, side, [[.72, -.05], [1.14, -.34], [1.02, .08], [.75, .18]]);
      }
    }
    p.cord(pal.eye, .024, [-.239, -.234, .609], [0, -.183, .664], [.239, -.234, .609]);
  });
}

function crownGeometry(role: DroneRole) {
  const volt = role === 'volt';
  return model('couronne-' + (volt ? 'volt' : role === 'twins' ? 'duo' : 'roi'), p => {
    const crown = new Shape();
    crown.moveTo(-.338, .535);
    crown.lineTo(-.48, volt ? 1.02 : .939);
    crown.lineTo(-.184, .76);
    crown.lineTo(0, volt ? 1.18 : 1.063);
    crown.lineTo(.184, .76);
    crown.lineTo(.48, volt ? 1.02 : .939);
    crown.lineTo(.338, .535);
    crown.closePath();
    p.relief(volt ? 0x79f2ff : 0xffcb19, crown, [0, 0, -.125], .048, .267);
    ring(p, volt ? aqua : gold, .565, .36, .056);
    p.oval(volt ? 0xff36c8 : pink, [0, .737, .19], [.087, .113, .062]);
    for (const x of [-.48, 0, .48]) {
      p.oval(volt ? white : gold, [x, x ? (volt ? 1.02 : .939) : (volt ? 1.18 : 1.063), .055], [.074, .074, .074]);
    }
  });
}

function propeller() {
  return model('hélice', p => {
    p.oval(0x3f175b, [0, 0, 0], [.364, .046, .078]);
    for (const s of sides) p.oval(0xfa5bb5, [s * .295, 0, 0], [.077, .048, .059]);
    p.oval(cream, [0, .024, 0], [.083, .054, .082]);
  });
}

class Enemy extends Group {
  private readonly hull: Mesh;
  private readonly blades = sides.map(() => new Mesh(propeller(), enamel));
  private readonly bar: Mesh;
  private readonly warning = new Group();
  private readonly crown?: Mesh;
  private blow = 0;
  private sway = 0;
  private waveIn = 0;

  constructor(boss: boolean, role: DroneRole, parity: number) {
    super();
    this.hull = new Mesh(droneGeometry(role, parity), enamel);
    this.add(this.hull);
    if (boss) {
      this.crown = new Mesh(crownGeometry(role), enamel);
      this.hull.add(this.crown);
    }
    this.blades.forEach((blade, i) => {
      blade.position.set(sides[i] * .919, .485, 0);
      this.hull.add(blade);
    });
    const barWidth = 1.45;
    const frame = new Mesh(model('jauge', p => {
      p.add(new PlaneGeometry(barWidth, .206), navy, [0, 0, 0]);
      for (const s of sides) p.oval(navy, [s * barWidth / 2, 0, 0], [.103, .103, .007]);
    }), neon);
    const barTone = role === 'volt' ? 'volt' : boss ? 'roi' : 'vie';
    this.bar = new Mesh(model('barre-' + barTone, p => {
      const color = role === 'volt' ? aqua : boss ? gold : pink;
      p.add(new PlaneGeometry(barWidth, .106), color, [barWidth / 2, 0, 0]);
      for (const x of [0, barWidth]) p.oval(color, [x, 0, 0], [.053, .053, .006]);
    }), neon);
    frame.position.set(0, boss ? 1.32 : .922, .486);
    this.bar.position.set(-barWidth / 2, 0, .018);
    frame.add(this.bar);
    for (const side of boss || role === 'bomber' ? sides : [0]) {
      const flare = new Mesh(glow(role === 'volt' ? 'cannon' : 'spread', 'flare'), luminous);
      flare.position.set(side * .7, boss ? -.467 : -.702, .459);
      this.warning.add(flare);
    }
    this.add(frame);
    this.hull.add(this.warning);
    this.scale.setScalar(role === 'twins' ? 1.48 : boss ? 1.78 : role === 'bomber' ? 1.14 : 1);
  }

  impact(vx: number, damage: number, delay: number) {
    this.waveIn = delay;
    this.blow = Math.min(1.5, damage * .4);
    this.sway = Math.max(-1, Math.min(1, vx * .13));
  }

  detach(parent: Group) {
    const parts = this.crown ? [...this.blades, this.crown] : this.blades;
    for (const part of parts) parent.attach(part);
    return parts;
  }

  place(d: Drone, time: number, dt: number, quiet: boolean) {
    this.position.set(d.x, d.y, d.boss ? -.85 : -.368);
    // La jauge et le recul du boss attendent le front de la supernova.
    this.waveIn = quiet ? 0 : Math.max(0, this.waveIn - dt);
    if (this.waveIn > 0) return;
    this.hull.material = !quiet && (d.hit > 5 || this.blow > .85) ? hit : enamel;
    this.blow = quiet ? 0 : this.blow * Math.exp(-dt * 12);
    const wear = 1 - d.hp / d.maxHp;
    const wobble = .058 * Math.sin(time * 7 + d.id) + wear * (.21 + .14 * Math.sin(time * 16));
    this.hull.rotation.set(.09 + this.blow * .27, -.021 * d.x,
      quiet ? 0 : -.025 * d.vx + wobble - this.blow * this.sway * .33);
    this.hull.position.y = this.blow * .17;
    this.bar.scale.x = Math.max(0, d.hp / d.maxHp);
    this.blades[0].rotation.y = quiet ? 0 : this.blades[0].rotation.y + dt * 42 * (1 - .9 * wear);
    this.blades[1].rotation.y = quiet ? 0 : this.blades[1].rotation.y - dt * 42 * (1 - .37 * wear);
    if (this.crown) this.crown.rotation.z = quiet ? 0 : wobble * -.55;
    this.warning.visible = d.fireIn > 0 && d.fireIn <= 50;
    if (this.warning.visible) {
      for (const flare of this.warning.children) flare.scale.setScalar(quiet ? .7 : 1.03 + .26 * Math.sin(26 * time));
    }
  }
}

function pellet(kind: Exclude<Weapon, 'laser'>) {
  return model('tir-' + kind, p => {
    if (kind === 'rocket') return missile(p);
    if (kind === 'boomerang') return chakramDisc(p, .62);
    const { light, core, shell } = paints[kind];
    p.oval(shell, [0, 0, 0], [.296, .349, .289], 0, 0, 14);
    p.oval(light, [0, .034, .101], [.258, .29, .249], 0, 0, 14);
    p.oval(core, [0, .058, .258], [.163, .197, .102]);
    if (kind === 'tesla') p.add(new TorusGeometry(.38, .038, 6, 20), light, [0, 0, 0], [.8, .4, 0]);
    p.oval(white, [-.073, .139, .343], [.058, .095, .029], -.43);
  });
}

class Projectile extends Group {
  private readonly streak: Mesh;
  private readonly halo: Mesh;
  private readonly body?: Mesh;
  private readonly waves: Mesh[] = [];

  constructor(kind: Weapon) {
    super();
    this.streak = new Mesh(glow(kind, kind === 'laser' ? 'ray' : 'trail'), luminous);
    this.halo = new Mesh(glow(kind, 'flare'), luminous);
    this.add(this.streak, this.halo);
    if (kind === 'laser') {
      const hoop = model('onde', p => {
        ring(p, white, 0, .524, .021);
        ring(p, paints.laser.light, -.05, .52, .037);
      });
      for (let i = 0; i < 3; i++) {
        const circle = new Mesh(hoop, neon);
        circle.rotation.x = .267;
        this.waves.push(circle);
        this.add(circle);
      }
    } else {
      this.body = new Mesh(pellet(kind), enamel);
      this.add(this.body);
    }
  }

  place(shot: Shot, time: number) {
    const { x, y, kind, level } = shot;
    const pulse = Math.sin(time * 38);
    if (kind === 'laser') {
      this.position.set(x, y, -.5);
      const width = laserWidth(level);
      const length = 17 - y;
      this.streak.scale.set(width * (2 + .184 * pulse), length, 1);
      // Réfraction sur les bords du faisceau. Son axe de collision reste droit.
      const { position, uv } = this.streak.geometry.attributes;
      const stride = segments + 1;
      for (let i = 0; i < position.count; i += stride) {
        const ripple = time ? .046 * Math.sin(uv.getY(i) * length * 3.3 - time * 43) : 0;
        for (let j = i; j < i + stride; j++) {
          const x = uv.getX(j) - .5;
          position.setX(j, x + ripple * Math.abs(x) * 2);
        }
      }
      position.needsUpdate = true;
      this.streak.position.y = length / 2;
      this.halo.scale.setScalar(width * (2.45 + .25 * pulse));
      for (let i = 0; i < this.waves.length; i++) {
        const ring = this.waves[i];
        ring.position.y = ((time * 3 + i / this.waves.length) % 1) * length;
        ring.scale.setScalar(width);
      }
    } else if (kind === 'boomerang') {
      this.position.set(x, y, .15);
      this.rotation.z = 0;
      if (this.body) this.body.rotation.set(.28, 0, -time * 16 + shot.id);
      this.scale.setScalar(1.04 + (level - 1) * .08);
      this.streak.visible = false;
      this.halo.position.set(0, 0, -.25);
      this.halo.scale.setScalar(2.35 + .18 * pulse);
    } else {
      this.streak.visible = true;
      const rocket = kind === 'rocket';
      this.position.set(x, y, 0);
      this.rotation.z = Math.atan2(-shot.vx, shot.vy);
      const base = shot.wingman ? .68 : kind === 'spread' ? .81 : 1;
      this.scale.setScalar(base + (level - 1) * .059);
      const tail = Math.hypot(shot.vx, shot.vy) * (rocket ? .1 : .067) + .16 * pulse;
      this.streak.scale.set(rocket ? .56 : .86, tail, 1);
      this.streak.position.set(0, (rocket ? -.426 : 0) - tail / 2, -.104);
      this.halo.position.set(0, rocket ? -.453 : 0, -.227);
      this.halo.scale.setScalar(rocket ? .98 : 1.65);
    }
  }
}

// Les deux embouts convergent sur l'axe de tir de la simulation. Les arcs passent
// derrière le pilote pour garder son visage visible pendant toute la décharge.
class Mount extends Group {
  private readonly barrel: Mesh;
  private readonly muzzle: Mesh;
  private readonly arc: Mesh;
  private readonly side: number;
  private readonly tip: number;

  constructor(private kind: Weapon, side: number) {
    super();
    this.side = side;
    this.tip = kind === 'laser' || kind === 'rocket' ? .96 : kind === 'tesla' ? .84 : .695;
    this.barrel = new Mesh(weaponGeometry(kind), enamel);
    this.barrel.rotation.set(.19, 0, side * .196);
    this.arc = new Mesh(glow(kind, 'beam'), luminous);
    this.muzzle = new Mesh(glow(kind, 'flare'), luminous);
    this.add(this.barrel, this.arc, this.muzzle);
  }

  fire(power: number, level: number, focus: Vector3, time: number) {
    const scale = .511 + .043 * (level - 1);
    this.barrel.scale.setScalar(scale);
    const spread = this.kind === 'spread', laser = this.kind === 'laser';
    const recoil = laser ? .05 + .04 * Math.sin(time * 112) : this.kind === 'rocket' || this.kind === 'boomerang' ? .27 : spread ? .175 : .115;
    this.barrel.position.set(this.side * (1.253 + (spread ? .13 * power : 0)), .389 - recoil * power, .063);
    this.barrel.rotation.z = this.side * (.196 + (spread ? .18 * power : 0));
    this.muzzle.visible = this.arc.visible = power > 0;
    if (!this.muzzle.visible) return;
    const x = this.barrel.position.x - Math.sin(this.barrel.rotation.z) * this.tip * scale;
    const y = this.barrel.position.y + Math.cos(this.barrel.rotation.z) * this.tip * scale * .982;
    this.muzzle.position.set(x, y, .276);
    this.muzzle.scale.setScalar(1.17 * power);
    const dx = x - focus.x, dy = focus.y - y;
    this.arc.position.set((x + focus.x) / 2, y + dy / 2, -.353);
    this.arc.rotation.z = Math.atan2(dx, dy);
    this.arc.scale.set(.354 * power, Math.hypot(dx, dy) + .054, 1);
  }
}

export class Arsenal {
  private readonly wings = new Group();
  private readonly mounts: Mount[] = [];
  private readonly magazine = new Group();
  private readonly companion = new Group();
  private readonly enemies = new Map<number, Enemy>();
  private readonly bullets = new Map<number, Projectile>();
  private readonly motion = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly focus = new Vector3();
  private weapon?: Weapon;
  private lastShot = 0;
  private time = 0;
  private kick = 0;
  private readonly wrecks: {
    body: Enemy; age: number; vx: number; vy: number; parts?: Mesh[];
  }[] = [];

  constructor(scene: Scene, ship: Group) {
    const buddy = new Mesh(wingmanGeometry(), enamel);
    const halo = new Mesh(glow('cannon', 'flare'), luminous);
    halo.position.z = -.25;
    halo.scale.setScalar(1.65);
    this.companion.add(buddy, halo);
    this.companion.visible = false;
    scene.add(this.magazine, this.companion);
    ship.add(this.wings);
  }

  reset(): void {
    this.magazine.clear();
    this.companion.visible = false;
    this.wrecks.length = 0;
    this.enemies.clear();
    this.bullets.clear();
    this.wings.clear();
    this.mounts.length = 0;
    this.weapon = undefined;
    this.lastShot = this.kick = this.time = 0;
  }

  event(e: FlightEvent, delay: number) {
    if (e.type === 'impact' && e.damage > 0) this.enemies.get(e.id)?.impact(e.vx, e.damage, delay);
    if (e.type !== 'kill') return;
    const body = this.enemies.get(e.id);
    if (!body) return;
    this.enemies.delete(e.id);
    this.wrecks.push({ body, age: -delay, vx: e.vx, vy: e.vy });
  }

  private scatter(dt: number, quiet: boolean) {
    for (let i = this.wrecks.length - 1; i >= 0; i--) {
      const w = this.wrecks[i];
      const before = w.age;
      w.age += dt;
      if (quiet || w.age >= .88) {
        this.magazine.remove(w.body);
        if (w.parts) this.magazine.remove(...w.parts);
        this.wrecks.splice(i, 1);
        continue;
      }
      if (w.age < 0) continue;
      if (!w.parts) {
        w.parts = w.body.detach(this.magazine);
        this.magazine.remove(w.body);
      }
      const step = w.age - Math.max(0, before);
      w.parts.forEach((part, index) => {
        const crown = index === 2;
        const dx = crown ? -Math.sign(w.body.position.x || 1) * 6.5 : w.vx * .58 + (index ? 7 : -7);
        if (crown) part.position.z = 2.2;
        const dy = w.vy * .55 + (crown ? 4 : 5);
        part.position.x += dx * step;
        part.position.y += (dy - 28 * (w.age - step / 2)) * step;
        part.rotation.z -= dx * 2 * step;
        part.rotation.x += (crown ? 3 : 12) * step;
        part.scale.copy(w.body.scale).multiplyScalar(Math.min(1, (.88 - w.age) * 3));
      });
    }
  }

  update(dt: number, s: Flight): void {
    const quiet = this.motion.matches;
    this.time = quiet ? 0 : this.time + dt;
    this.scatter(dt, quiet);
    if (this.weapon !== s.weapon) {
      this.weapon = s.weapon;
      this.wings.clear();
      this.mounts.length = 0;
      for (const side of sides) {
        const mount = new Mount(s.weapon, side);
        this.mounts.push(mount);
        this.wings.add(mount);
      }
      this.kick = 0;
    }
    const hasWingman = s.modules.includes('wingman');
    this.companion.visible = hasWingman;
    if (hasWingman) {
      const pos = wingmanPos(s);
      const bob = quiet ? 0 : .12 * Math.sin(this.time * 6);
      this.companion.position.set(pos.x, pos.y + bob, .2);
      this.companion.rotation.set(.1, quiet ? 0 : .22 * Math.sin(this.time * 3.5), quiet ? 0 : -.14 * Math.cos(this.time * 4));
    }
    for (const [id, entry] of this.enemies) {
      if (s.drones.some(d => d.id === id)) continue;
      this.magazine.remove(entry);
      this.enemies.delete(id);
    }
    for (const d of s.drones) {
      let drone = this.enemies.get(d.id);
      if (!drone) {
        const role = d.role ?? (d.boss ? 'baron' : 'scout');
        drone = new Enemy(d.boss, role, Math.abs(d.id) % 2);
        this.enemies.set(d.id, drone);
        this.magazine.add(drone);
      }
      drone.place(d, this.time, dt, quiet);
    }
    for (const [id, entry] of this.bullets) {
      if (s.shots.some(b => b.id === id)) continue;
      this.magazine.remove(entry);
      this.bullets.delete(id);
    }
    // Un tir à bout portant peut déjà avoir disparu au premier rendu.
    const release = s.weapon === 'rocket' || s.weapon === 'boomerang' ? 4 : s.weapon === 'cannon' || s.weapon === 'tesla' ? 12 : 7;
    this.kick = this.lastShot && s.nextShotTick > this.lastShot ? 1 : Math.max(0, this.kick - dt * release);
    this.lastShot = s.nextShotTick;
    for (const b of s.shots) {
      let obj = this.bullets.get(b.id);
      if (!obj) {
        obj = new Projectile(b.kind);
        this.bullets.set(b.id, obj);
        this.magazine.add(obj);
      }
      if (b.kind === 'laser' && s.weapon === 'laser') this.kick = 1;
      obj.place(b, this.time);
    }
    if (this.kick && !quiet) this.wings.worldToLocal(this.focus.set(s.ship.x, s.ship.y + SHOT_ORIGIN_Y, -.353));
    for (const mount of this.mounts) mount.fire(quiet ? 0 : this.kick, s.weaponLevel, this.focus, this.time);
  }
}
