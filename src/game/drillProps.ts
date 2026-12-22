import * as THREE from 'three';
import type { Drill } from './drills';
import { toonMaterial } from './toon';

/** A chunky five-pointed star, so it is not mistaken for the arrow over the player you control. */
function starGeometry(size: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? size * 0.48 : size;
    if (i) shape.lineTo(Math.cos(a) * r, Math.sin(a) * r); else shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth: 0.14, bevelEnabled: false }).center();
}

/** What a training game puts on the pitch: its cones, and the star that shows where to go. */
export class DrillProps {
  readonly group = new THREE.Group();
  private readonly cones: THREE.Object3D[] = [];
  private readonly star = new THREE.Group();
  private readonly gem: THREE.Mesh;

  constructor(private readonly drill: Drill, scale: number, private readonly calm: boolean) {
    const height = 0.45 + 0.25 * scale;
    const body = new THREE.ConeGeometry(0.17, height, 16);
    const base = new THREE.BoxGeometry(0.42, 0.05, 0.42);
    const band = new THREE.CylinderGeometry(0.075, 0.115, height * 0.24, 16, 1, true);
    const orange = toonMaterial({ color: 0xff6a13 }), white = toonMaterial({ color: 0xffffff });
    for (const c of drill.cones) {
      const cone = new THREE.Group();
      const top = new THREE.Mesh(body, orange);
      top.position.y = height / 2 + 0.04;
      const foot = new THREE.Mesh(base, orange);
      foot.position.y = 0.025;
      const stripe = new THREE.Mesh(band, white);
      stripe.position.y = height * 0.5 + 0.04;
      cone.add(top, foot, stripe);
      cone.traverse((o) => { o.castShadow = true; });
      cone.position.set(c.x, 0, c.z);
      this.cones.push(cone);
      this.group.add(cone);
    }
    const gold = new THREE.MeshBasicMaterial({ color: 0xffa800, transparent: true, opacity: 0.9, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.75, 40), gold);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    this.gem = new THREE.Mesh(starGeometry(0.46), new THREE.MeshBasicMaterial({ color: 0xffa800 }));
    this.star.add(ring, this.gem);
    this.group.add(this.star);
    this.gemHeight = 1.75 * scale + 0.75;
    this.update(0, 0);
  }

  private readonly gemHeight: number;

  /** Turn the star to face a camera looking up the pitch (upright phones) or across it. */
  private facing = 0;
  face(upfield: boolean): void { this.facing = upfield ? -Math.PI / 2 : 0; }

  update(dt: number, now: number): void {
    this.drill.cones.forEach((c, i) => {
      const cone = this.cones[i];
      const want = c.down ? 1.45 : 0;
      cone.rotation.z += (want - cone.rotation.z) * Math.min(1, dt * 14);
      cone.position.y = 0.16 * Math.sin(cone.rotation.z);
    });
    const m = this.drill.marker;
    this.star.visible = m !== null;
    if (!m) return;
    this.star.position.set(m.x, 0, m.z);
    this.gem.position.y = this.gemHeight + (this.calm ? 0 : Math.sin(now / 250) * 0.12);
    // It rocks from side to side rather than spinning, so it always looks like a star, whichever way the camera looks.
    this.gem.rotation.y = this.facing + (this.calm ? 0 : Math.sin(now / 500) * 0.5);
  }
}
