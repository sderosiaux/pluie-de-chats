import {
  BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry,
  ExtrudeGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, Shape, SphereGeometry,
  TorusGeometry, TubeGeometry, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type Point = [number, number, number];
const sides = [-1, 1];
const ink = 0x201834, snow = 0xfffbeb, pink = 0xff6581, gold = 0xffbd19;
const navy = 0x172046, red = 0xf21d3f, aqua = 0x16e1ff;
const vinyl = new MeshStandardMaterial({ vertexColors: true, roughness: 0.47 });
const soapShell = new MeshStandardMaterial({
  color: 0x9bf4ff, emissive: 0x3b8cff, emissiveIntensity: 0.28,
  roughness: 0.12, transparent: true, opacity: 0.34, depthWrite: false,
});
const soapRim = new MeshBasicMaterial({
  vertexColors: true, transparent: true, opacity: 0.78, depthWrite: false,
});

// Un seul mesh par articulation. Les couleurs linéaires par sommet évitent une texture
// et un appel de dessin par détail, même quand la scène est remplie de chats.
export class Sculpt {
  private parts: BufferGeometry[] = [];

  add(geo: BufferGeometry, tint: number, pos: Point, rotation: Point = [0, 0, 0]): void {
    geo.rotateX(rotation[0]).rotateY(rotation[1]).rotateZ(rotation[2]).translate(...pos);
    if (!geo.index) geo.setIndex(Array.from({ length: geo.attributes.position.count }, (_, i) => i));
    geo.deleteAttribute('uv');
    const color = new Color(tint);
    const rgb = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < rgb.length; i += 3) color.toArray(rgb, i);
    geo.setAttribute('color', new BufferAttribute(rgb, 3));
    this.parts.push(geo);
  }

  oval(tint: number, pos: Point, size: Point, tilt = 0, yaw = 0, n = 10): void {
    this.add(new SphereGeometry(1, n, Math.ceil(n * 0.65)).scale(...size), tint, pos, [0, yaw, tilt]);
  }

  cord(tint: number, radius: number, ...path: Point[]): void {
    const line = new CatmullRomCurve3(path.map(p => new Vector3(...p)));
    this.add(new TubeGeometry(line, path.length * 2, radius, 6), tint, [0, 0, 0]);
  }

  relief(tint: number, path: Shape, pos: Point, bevel: number, depth: number): void {
    const geo = new ExtrudeGeometry(path, {
      bevelEnabled: true, bevelSegments: 3, bevelSize: bevel, bevelThickness: bevel,
      depth, curveSegments: 5,
    });
    this.add(geo, tint, pos);
  }

  insert(geo: BufferGeometry): void {
    this.parts.push(geo);
  }

  finish(): BufferGeometry {
    return mergeGeometries(this.parts)!;
  }
}

const library = new Map<string, BufferGeometry>();
function figurine(name: string, sculpt: (parts: Sculpt) => void): Group {
  let geometry = library.get(name);
  if (!geometry) {
    const parts = new Sculpt();
    sculpt(parts);
    geometry = parts.finish();
    library.set(name, geometry);
  }
  const group = new Group();
  group.name = name;
  group.add(new Mesh(geometry, vinyl));
  return group;
}

const coats = [
  { base: 0xff9220, stripe: 0xd64710, collar: 0x00bcbc },
  { base: 0xfff7e6, stripe: 0xc75a1d, collar: 0xed2165 },
  { base: 0x839ac7, stripe: 0x394481, collar: 0xff7a23 },
  { base: 0x242340, stripe: 0x4b4863, collar: 0xff445d },
  { base: 0xff85bc, stripe: 0xcf2674, collar: 0x7744c7 },
];

const headY = 0.16, headW = 0.79, headH = 0.61, headD = 0.62;

// Une tache suit la courbure du crâne, du menton au sommet des oreilles.
function fur(parts: Sculpt, tint: number, left: number, right: number,
  bottom: (u: number) => number, top: (u: number) => number, cols: number, rows: number): void {
  const geo = new BufferGeometry();
  const verts: number[] = [], indices: number[] = [];
  for (let i = 0; i <= cols; i++) {
    const u = i / cols, a = left + u * (right - left);
    const low = bottom(u), high = top(u);
    for (let j = 0; j <= rows; j++) {
      const b = low + (high - low) * j / rows;
      verts.push((headW + 0.01) * Math.sin(a) * Math.cos(b), (headH + 0.01) * Math.sin(b),
        (headD + 0.01) * Math.cos(a) * Math.cos(b));
      if (i && j) {
        const k = i * (rows + 1) + j;
        indices.push(k - rows - 2, k - 1, k, k - rows - 2, k, k - rows - 1);
      }
    }
  }
  geo.setIndex(indices);
  geo.setAttribute('position', new BufferAttribute(new Float32Array(verts), 3));
  geo.computeVertexNormals();
  parts.add(geo, tint, [0, headY, 0]);
}

function ear(p: Sculpt, side: number, color: number): void {
  const earShape = new Shape();
  earShape.moveTo(side * 0.19, 0.59);
  earShape.lineTo(side * 0.568, 0.92);
  earShape.quadraticCurveTo(side * 0.694, 1.016, side * 0.712, 0.871);
  earShape.lineTo(side * 0.73, 0.375);
  earShape.closePath();
  p.relief(color, earShape, [0, 0, -0.13], 0.064, 0.28);
  const inner = new Shape();
  inner.moveTo(side * 0.32, 0.58);
  inner.lineTo(side * 0.59, 0.84);
  inner.lineTo(side * 0.67, 0.41);
  inner.closePath();
  p.relief(pink, inner, [0, 0, 0.205], 0.025, 0.02);
}

function face(p: Sculpt, variant: number, pilot = false): void {
  const { base, stripe } = coats[variant];
  p.oval(base, [0, headY, 0], [headW, headH, headD], 0, 0, 32);
  if (variant === 1) {
    fur(p, stripe, -1.95, 0.22, u => -0.205 + 1.57 * Math.pow(u, 7), () => 1.56, 24, 12);
  } else {
    for (const n of [-1, 0, 1]) {
      const a = n * 0.44;
      fur(p, stripe, a - 0.11, a + 0.11, u => 0.77 - (n ? 0.21 : 0.37) * Math.sin(Math.PI * u), () => 1.56, 6, 6);
    }
  }
  fur(p, snow, -1.4, 1.4, () => -1.56, u => {
    const x = Math.abs(u - 0.5);
    return -0.2 + (variant === 3 ? 0.5 : 0.15) * Math.exp(-x * x * 73) - x * 0.52;
  }, 30, 12);

  for (const s of sides) {
    if (!pilot) ear(p, s, variant === 1 && s < 0 ? stripe : base);
    if (variant !== 1 && variant !== 3) {
      for (const y of [0.16, -0.05]) {
        fur(p, stripe, s * 1.45 - 0.51, s * 1.45 + 0.51,
          u => y - 0.1 * Math.sin(Math.PI * u), u => y + 0.05 * Math.sin(Math.PI * u), 8, 2);
      }
    }
    const x = 0.307 * s;
    if (variant === 1 || (variant === 4 && s === 1)) {
      p.cord(ink, 0.032, [s * 0.17, 0.122, 0.611], [s * 0.295, 0.201, 0.589], [s * 0.457, 0.118, 0.52]);
    } else {
      p.oval(snow, [x, 0.147, 0.569], [0.183, 0.195, 0.069], 0, s * 0.37, 16);
      p.oval(variant === 3 ? 0xaf6513 : 0x6e321b, [x, 0.146, 0.598], [0.147, 0.167, 0.061], 0, s * 0.36, 16);
      p.oval(0x150f28, [x, 0.159, 0.614], [0.119, 0.132, 0.063], 0, s * 0.32, 16);
      p.oval(0xffffff, [x - 0.04, 0.218, 0.667 + 0.013 * s], [0.049, 0.056, 0.024], -0.4);
      p.oval(0xe2fbff, [x + 0.044, 0.117, 0.67 - 0.016 * s], [0.022, 0.022, 0.013], 0, 0, 8);
    }
    p.oval(pink, [s * 0.488, -0.016, 0.47], [0.112, 0.053, 0.025], 0, s * 0.65);
    p.oval(snow, [s * 0.095, 0.004, 0.603], [0.15, 0.108, 0.048]);
    for (const j of [-1, 1]) {
      p.cord(variant === 1 ? ink : snow, 0.013, [s * 0.464, j * 0.032 - 0.043, 0.426],
        [s * 0.612, j * 0.057 - 0.051, 0.405],
        [s * 0.864, j * 0.121 - 0.049, 0.276]);
    }
  }
  p.oval(ink, [0, -0.123, 0.608], [0.137, 0.139, 0.038]);
  p.oval(0xff5170, [0, -0.17, 0.62], [0.098, 0.079, 0.025]);
  for (const s of sides) {
    p.cord(ink, 0.018, [0, 0.022, 0.657], [s * 0.084, -0.045, 0.652], [s * 0.146, 0, 0.647]);
  }
  p.oval(0xe4415a, [0, 0.057, 0.66], [0.07, 0.047, 0.034]);
  if (pilot) goggles(p);
}

function goggles(p: Sculpt): void {
  p.cord(0x592a26, 0.101, [-0.69, 0.31, 0], [-0.59, 0.5, 0.25], [0, 0.58, 0.46],
    [0.59, 0.5, 0.25], [0.69, 0.31, 0]);
  p.oval(gold, [0, 0.565, 0.554], [0.178, 0.07, 0.054]);
  for (const s of sides) {
    p.oval(0x45213a, [s * 0.3, 0.59, 0.383], [0.326, 0.274, 0.151], 0, s * 0.36);
    p.oval(gold, [s * 0.314, 0.605, 0.437], [0.279, 0.218, 0.158], 0, s * 0.36, 20);
    p.oval(0x044b8b, [s * 0.33, 0.62, 0.493], [0.238, 0.185, 0.149], 0, s * 0.36, 20);
    p.oval(0x05cbfb, [s * 0.349, 0.592, 0.546], [0.203, 0.14, 0.124], 0, s * 0.36, 20);
    p.oval(snow, [s * 0.34 - 0.068, 0.658, 0.659 + s * 0.017], [0.09, 0.031, 0.02], 0.737);
  }
}

// Les points d'attache restent locaux à la figurine. Les géométries sont
// partagées entre toutes les instances d'une même robe.
function joint(name: string, pivot: Point, build: (p: Sculpt) => void) {
  const part = figurine(name, build);
  part.position.set(...pivot);
  part.children[0].position.set(-pivot[0], -pivot[1], -pivot[2]);
  return part;
}

function bubbleShell(): Group {
  let sphere = library.get('bulle-globe');
  let highlights = library.get('bulle-reflets');
  if (!sphere || !highlights) {
    sphere = new SphereGeometry(1.26, 24, 18);
    const p = new Sculpt();
    p.add(new TorusGeometry(1.22, 0.038, 8, 44), 0x7df6ff, [0, 0, 0.14]);
    p.add(new TorusGeometry(1.18, 0.026, 8, 40), 0xff94e8, [0, 0, 0.06], [0.32, 0.25, 0]);
    p.oval(0xffffff, [-0.46, 0.54, 0.98], [0.25, 0.11, 0.04], 0.62, -0.35, 14);
    p.oval(0xfff4fb, [0.48, -0.52, 0.94], [0.13, 0.06, 0.03], 0.55, 0.3, 10);
    highlights = p.finish();
    library.set('bulle-globe', sphere);
    library.set('bulle-reflets', highlights);
  }
  const group = new Group();
  group.position.set(0, -0.14, 0.04);
  group.add(new Mesh(sphere, soapShell), new Mesh(highlights, soapRim));
  return group;
}

export class Kitten extends Group {
  readonly head: Group;
  readonly paws: Group[];
  readonly tail: Group;
  private bubbleMesh?: Group;

  constructor(variant: number) {
    super();
    const id = variant % coats.length;
    const { base, collar, stripe } = coats[id];
    const name = 'chat-' + id;
    this.head = joint(name + '-tête', [0, -.21, 0], p => face(p, id));
    this.tail = joint(name + '-queue', [.28, -.61, -.21], p => {
      p.cord(id === 1 ? stripe : base, .097,
        [.28, -.61, -.21], [.61, -.69, -.33], [.773, -.463, -.258]);
      p.oval(snow, [.773, -.463, -.258], [.1, .128, .11]);
    });
    const body = figurine(name, p => {
      p.oval(base, [0, -.482, -.013], [.448, .413, .364], 0, 0, 18);
      p.oval(snow, [0, -.565, .184], [.346, .31, .234]);
      p.oval(collar, [0, -.364, .024], [.488, .114, .395]);
      p.oval(gold, [0, -.458, .434], [.1, .107, .096]);
      for (const s of sides) p.oval(snow, [.278 * s, -.811, .126], [.185, .158, .212], s * .45);
    });
    this.paws = sides.map(s => joint(name + '-patte' + s, [s * .29, -.49, .05], p => {
      p.oval(base, [s * .479, -.414, .08], [.308, .137, .162], s * .42);
      p.oval(snow, [s * .712, -.312, .239], [.172, .174, .164]);
      p.oval(pink, [s * .712, -.347, .389], [.083, .064, .025]);
      for (const n of [-1, 0, 1]) {
        p.oval(pink, [s * .712 + n * .076, -.23 - Math.abs(n) * .024, .382], [.029, .037, .02], -n * .45, 0, 8);
      }
    }));
    this.add(body, this.head, this.tail, ...this.paws);
  }

  setBubble(active: boolean, pulse = 0): void {
    if (!active) {
      if (this.bubbleMesh) this.bubbleMesh.visible = false;
      return;
    }
    if (!this.bubbleMesh) {
      this.bubbleMesh = bubbleShell();
      this.add(this.bubbleMesh);
    }
    this.bubbleMesh.visible = true;
    const s = 1 + 0.045 * pulse;
    this.bubbleMesh.scale.set(s, 1 / Math.sqrt(s), s);
  }
}

function ship(p: Sculpt): void {
  p.oval(red, [0, 0.04, 0.21], [0.509, 0.125, 0.424]);
  p.oval(red, [-0.499, 0.055, 0.25], [0.216, 0.148, 0.208]);
  p.oval(navy, [0, -0.469, 0], [0.934, 0.335, 0.657], 0, 0, 24);
  p.oval(red, [0, -0.341, 0], [1.128, 0.41, 0.798], 0, 0, 28);
  p.oval(snow, [0, -0.192, 0], [1.13, 0.237, 0.816], 0, 0, 28);
  p.oval(navy, [0, -0.012, 0], [0.917, 0.086, 0.63], 0, 0, 24);
  p.oval(gold, [0, -0.296, 0.783], [0.309, 0.3, 0.116], 0, 0, 24);
  p.oval(navy, [0, -0.296, 0.805], [0.267, 0.263, 0.116], 0, 0, 24);
  p.oval(gold, [0, -0.343, 0.919], [0.127, 0.096, 0.025]);
  for (const s of sides) {
    p.oval(gold, [s * 0.066, -0.201, 0.918], [0.049, 0.069, 0.034], s * -0.16);
    p.oval(gold, [s * 0.157, -0.252, 0.903], [0.044, 0.062, 0.034], s * -0.54);
    p.oval(snow, [s * 0.521, -0.034, 0.58], [0.168, 0.133, 0.175]);
    for (const n of [-1, 1]) {
      p.oval(0xffdbba, [s * 0.52 + n * 0.054, -0.093, 0.731], [0.01, 0.043, 0.012]);
    }
    p.oval(navy, [s * 0.719, -0.25, 0.608], [0.192, 0.071, 0.054], s * 0.13, s * 0.53);
    p.oval(aqua, [s * 0.719, -0.25, 0.63], [0.155, 0.043, 0.041], s * 0.13, s * 0.53);

    // Réacteurs, tuyères orientées vers le bas.
    const x = s * 1.3;
    p.oval(navy, [s * 1.023, -0.348, 0], [0.406, 0.232, 0.258]);
    p.oval(red, [s * 1.524, 0.025, -0.064], [0.087, 0.333, 0.253], -s * 0.41);
    p.add(new CylinderGeometry(0.247, 0.212, 0.228, 20), navy, [x, -0.508, 0]);
    p.add(new CylinderGeometry(0.22, 0.206, 0.07, 20), aqua, [x, -0.613, 0]);
    p.oval(red, [x, -0.227, 0], [0.377, 0.338, 0.497], 0, 0, 22);
    p.oval(snow, [x, -0.181, 0], [0.39, 0.182, 0.511], 0, 0, 20);
    p.oval(gold, [x, -0.203, 0.456], [0.221, 0.221, 0.093], 0, 0, 18);
    p.oval(navy, [x, -0.203, 0.487], [0.18, 0.18, 0.092], 0, 0, 18);
    p.oval(aqua, [x, -0.203, 0.532], [0.129, 0.129, 0.084], 0, 0, 16);
    p.oval(snow, [x - 0.035, -0.171, 0.601], [0.052, 0.048, 0.028]);
  }
}

export class Ship extends Group {
  readonly head = figurine('pilote', p => face(p, 0, true));
  readonly ears = sides.map(s => joint('oreille' + s, [s * .46, .5, 0], p => ear(p, s, coats[0].base)));
  readonly scarf = joint('foulard', [-.5, .09, .25], p => {
    p.oval(red, [-.877, .185, .092], [.436, .107, .072], -.31);
    p.oval(0xc21437, [-.868, .094, .119], [.378, .076, .063], -.082);
  });

  constructor() {
    super();
    this.head.scale.setScalar(.78);
    this.head.position.set(0, .338, .074);
    this.head.add(...this.ears);
    this.add(figurine('sauveteur', ship), this.head, this.scarf);
  }
}

export function createBomb(): Group {
  return figurine('bombe', p => {
    p.oval(0x211d3e, [0, -0.126, 0], [0.722, 0.719, 0.722], 0, 0, 30);
    p.add(new TorusGeometry(0.716, 0.033, 8, 48), red, [0, -0.126, 0.039]);
    p.add(new CylinderGeometry(0.191, 0.223, 0.205, 20), red, [0.185, 0.599, 0], [0, 0, -0.25]);
    p.add(new CylinderGeometry(0.202, 0.209, 0.063, 20), gold, [0.203, 0.669, 0], [0, 0, -0.25]);
    p.cord(0x55283e, 0.055, [0.208, 0.674, 0], [0.367, 0.85, 0.031], [0.606, 0.799, 0.063]);
    for (let i = 0; i < 4; i++) {
      p.oval(i % 2 ? 0xff4a06 : 0xff8b00, [0.622, 0.794, 0.065],
        [0.235, 0.043, 0.069], i * Math.PI / 4);
    }
    p.oval(gold, [0.622, 0.794, 0.093], [0.147, 0.147, 0.126]);
    p.oval(0xfffee7, [0.622, 0.794, 0.167], [0.093, 0.093, 0.076]);
    p.oval(0x696488, [-0.39, 0.285, 0.462], [0.158, 0.046, 0.039], 0.77);
    p.oval(snow, [0, -0.058, 0.622], [0.405, 0.296, 0.156], 0, 0, 24);
    p.oval(snow, [0, -0.268, 0.689], [0.26, 0.203, 0.096]);
    for (const s of sides) {
      p.oval(ink, [s * 0.166, -0.094, 0.75], [0.105, 0.119, 0.057], -s * 0.474, s * 0.27);
      p.oval(ink, [s * 0.067, -0.392, 0.746], [0.021, 0.073, 0.025]);
    }
    p.oval(ink, [0, -0.232, 0.78], [0.039, 0.048, 0.02]);
  });
}

// Orbe d'orage magnétique : blindage violet-indigo, anneaux plasma croisés et pointes conductrices.
export function createStormOrb(): Group {
  return figurine('orage', p => {
    p.oval(0x1b1145, [0, 0, 0], [0.66, 0.66, 0.66], 0, 0, 26);
    p.oval(0x6a24ff, [0, 0, 0.08], [0.54, 0.54, 0.54], 0, 0, 22);
    p.add(new TorusGeometry(0.79, 0.052, 8, 36), aqua, [0, 0, 0], [0.52, 0.36, 0]);
    p.add(new TorusGeometry(0.79, 0.046, 8, 36), 0xff36c8, [0, 0, 0], [-0.52, 0.36, 0.7]);
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      const cx = Math.cos(a) * 0.78, cy = Math.sin(a) * 0.78;
      p.oval(gold, [cx * 0.88, cy * 0.88, 0], [0.13, 0.13, 0.13]);
      p.oval(i % 2 ? aqua : 0xfff8b8, [cx * 1.05, cy * 1.05, 0.04], [0.085, 0.085, 0.085]);
    }
    for (const s of sides) {
      p.oval(aqua, [s * 0.21, 0.06, 0.61], [0.155, 0.075, 0.055], s * 0.38, s * 0.24);
      p.oval(snow, [s * 0.2, 0.07, 0.65], [0.08, 0.036, 0.03], s * 0.38, s * 0.24);
    }
    p.oval(0x9befff, [-0.24, 0.28, 0.49], [0.12, 0.048, 0.03], 0.65);
  });
}

export function createStar(): Group {
  return figurine('étoile', p => {
    const outline = new Shape();
    for (let i = 0; i < 5; i++) {
      const angle = i * Math.PI * 2 / 5;
      const left = angle - Math.PI / 5, right = angle + Math.PI / 5;
      const startX = Math.sin(angle) * 0.619, startY = Math.cos(angle) * 0.619;
      const x = startX + 0.093 * Math.sin(left), y = startY + 0.093 * Math.cos(left);
      if (i === 0) outline.moveTo(x, y);
      else outline.lineTo(x, y);
      outline.quadraticCurveTo(0.8 * Math.sin(angle), 0.8 * Math.cos(angle),
        startX + 0.093 * Math.sin(right), startY + 0.093 * Math.cos(right));
      outline.lineTo(0.399 * Math.sin(right), 0.399 * Math.cos(right));
    }
    outline.closePath();
    p.relief(0xff8403, outline, [0, -0.067, -0.114], 0.122, 0.162);
    p.relief(0xffdc18, outline, [0, -0.067, 0.064], 0.093, 0.059);
    p.oval(0xfff8a4, [-0.081, 0.415, 0.222], [0.041, 0.131, 0.021], -0.431);
    for (const s of sides) {
      p.oval(ink, [s * 0.177, -0.028, 0.232], [0.069, 0.134, 0.048]);
      p.oval(snow, [s * 0.177 - 0.011, 0.025, 0.273], [0.027, 0.03, 0.016]);
      p.oval(0xff8033, [s * 0.29, -0.159, 0.225], [0.078, 0.044, 0.023]);
    }
    p.cord(ink, 0.017, [-0.067, -0.171, 0.233], [0, -0.204, 0.233], [0.067, -0.171, 0.233]);
  });
}
