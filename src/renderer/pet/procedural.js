// Fallback panda built from primitives, following assets/MODEL_CONTRACT.md exactly
// (same node names, pivots and materials), so the animator works with either source.
import * as THREE from 'app://pofuduk/vendor/three/three.module.js';

const COLORS = {
  Fur_White: 0xf7f4ee, Fur_Black: 0x2a292e, Eye: 0x141418, Eye_Highlight: 0xffffff, Blush: 0xf6a3b8, Pad: 0xf3b6c6,
  Nose: 0x232227, Mouth: 0x5b2a36, Wood: 0xc8985f, Sign_Face: 0xfff5e1, Bamboo: 0x79c27c, Bamboo_Dark: 0x559d59,
  Leaf: 0x8fd694, Cap: 0x9db7f5, Cap_Pompom: 0xffffff, Laptop: 0xc9ced6, Laptop_Screen: 0x9fd3ff,
};

export function buildProceduralPanda() {
  const mats = {};
  const M = (name) => (mats[name] ||= Object.assign(new THREE.MeshStandardMaterial({ color: COLORS[name], roughness: 0.8 }), { name }));
  const node = (name, parent, pos = [0, 0, 0]) => { const o = new THREE.Group(); o.name = name; o.position.set(...pos); parent?.add(o); return o; };
  const mesh = (geo, mat, parent, pos = [0, 0, 0], scale = [1, 1, 1], rot = [0, 0, 0], name = '') => {
    const m = new THREE.Mesh(geo, M(mat)); m.position.set(...pos); m.scale.set(...scale); m.rotation.set(...rot); m.name = name || `${parent.name}_${mat}`; parent.add(m); return m;
  };
  const sphere = (r, seg = 32) => new THREE.SphereGeometry(r, seg, Math.round(seg * 0.75));
  const arc = (r, tube, a = Math.PI) => new THREE.TorusGeometry(r, tube, 8, 20, a);
  const hide = (o) => { o.visible = false; o.userData.hidden = 1; return o; };

  const root = new THREE.Group();
  const panda = node('Panda', root);
  const body = node('Body', panda, [0, 0.2, 0]);
  mesh(sphere(0.255, 40), 'Fur_White', body, [0, 0.12, 0], [1.04, 1.0, 0.92], [0, 0, 0], 'Body_Mesh');
  // black shoulder band, typical panda "vest"
  mesh(new THREE.SphereGeometry(0.262, 40, 20, 0, Math.PI * 2, Math.PI * 0.2, Math.PI * 0.15), 'Fur_Black', body, [0, 0.12, 0], [1.04, 1.0, 0.92], [0.3, 0, 0], 'Body_Band');

  // ---- head
  const head = node('Head', body, [0, 0.31, 0]);
  mesh(sphere(0.25, 48), 'Fur_White', head, [0, 0.2, 0], [1.13, 0.95, 0.98], [0, 0, 0], 'Head_Mesh');
  mesh(sphere(0.1, 32), 'Fur_White', head, [0, 0.12, 0.185], [1.25, 0.82, 0.85], [0, 0, 0], 'Muzzle');
  for (const [s, side] of [[1, 'L'], [-1, 'R']]) {
    const ear = node(`Ear_${side}`, head, [s * 0.2, 0.37, -0.02]);
    ear.rotation.z = -s * 0.35;
    mesh(sphere(0.088, 28), 'Fur_Black', ear, [0, 0.05, 0], [1, 0.92, 0.62], [0, 0, 0], `Ear_${side}_Mesh`);
    const patch = node(`EyePatch_${side}`, head, [s * 0.098, 0.205, 0.205]);
    mesh(sphere(0.074, 28), 'Fur_Black', patch, [0, 0, 0], [0.82, 1.12, 0.42], [0.12, s * 0.42, -s * 0.5], `EyePatch_${side}_Mesh`);
    const blush = node(`Blush_${side}`, head, [s * 0.175, 0.125, 0.185]);
    mesh(new THREE.CircleGeometry(0.038, 24), 'Blush', blush, [0, 0, 0], [1.25, 0.8, 1], [0, s * 0.72, 0], `Blush_${side}_Mesh`);
  }
  const eyesOpen = node('Eyes_Open', head);
  const eyesClosed = hide(node('Eyes_Closed', head));
  const eyesHappy = hide(node('Eyes_Happy', head));
  const eyesDizzy = hide(node('Eyes_Dizzy', head));
  for (const s of [1, -1]) {
    const ex = s * 0.1, ey = 0.208, ez = 0.247;
    mesh(sphere(0.036, 24), 'Eye', eyesOpen, [ex, ey, ez], [1, 1.12, 0.6], [0, s * 0.38, 0], `Eye_${s > 0 ? 'L' : 'R'}`);
    mesh(sphere(0.0125, 12), 'Eye_Highlight', eyesOpen, [ex + 0.011 - s * 0.004, ey + 0.017, ez + 0.019], [1, 1, 0.5], [0, 0, 0], `Eye_Hi_${s > 0 ? 'L' : 'R'}`);
    mesh(sphere(0.006, 10), 'Eye_Highlight', eyesOpen, [ex - 0.012, ey - 0.014, ez + 0.02], [1, 1, 0.5], [0, 0, 0], `Eye_Hi2_${s > 0 ? 'L' : 'R'}`);
    mesh(arc(0.03, 0.0075), 'Eye_Highlight', eyesClosed, [ex, ey - 0.006, ez + 0.012], [1, 0.75, 1], [0, s * 0.38, Math.PI], `Closed_${s}`);
    mesh(arc(0.03, 0.0085), 'Eye_Highlight', eyesHappy, [ex, ey - 0.012, ez + 0.012], [1, 1.05, 1], [0, s * 0.38, 0], `Happy_${s}`);
    // dizzy spiral: nested arcs
    for (let k = 0; k < 3; k++) mesh(arc(0.012 + k * 0.009, 0.005, Math.PI * 1.5), 'Eye_Highlight', eyesDizzy, [ex, ey, ez + 0.012], [1, 1, 1], [0, s * 0.38, k * 2.1], `Dizzy_${s}_${k}`);
  }
  mesh(sphere(0.03, 20), 'Nose', head, [0, 0.152, 0.268], [1.35, 0.8, 0.8], [0, 0, 0], 'Nose');
  const smile = node('Mouth_Smile', head, [0, 0.112, 0.268]);
  for (const s of [1, -1]) mesh(arc(0.016, 0.0045), 'Mouth', smile, [s * 0.016, 0.0, 0], [1, 1, 1], [0, s * 0.25, Math.PI], `Smile_${s}`);
  const mouthOpen = hide(node('Mouth_Open', head, [0, 0.1, 0.262]));
  mesh(sphere(0.026, 20), 'Mouth', mouthOpen, [0, 0, 0], [1.1, 1, 0.45], [0, 0, 0], 'MouthOpen_Mesh');
  const cap = hide(node('NightCap', head, [0.03, 0.4, -0.01]));
  cap.rotation.z = -0.45;
  mesh(new THREE.ConeGeometry(0.2, 0.34, 32, 1, true), 'Cap', cap, [0, 0.12, 0], [1, 1, 0.9], [0, 0, 0], 'Cap_Cone');
  mesh(new THREE.TorusGeometry(0.19, 0.035, 12, 32), 'Cap_Pompom', cap, [0, -0.04, 0], [1, 1, 0.9], [Math.PI / 2, 0, 0], 'Cap_Rim');
  mesh(sphere(0.05, 20), 'Cap_Pompom', cap, [0, 0.3, 0], [1, 1, 1], [0, 0, 0], 'Cap_Pompom');

  // ---- limbs
  for (const [s, side] of [[1, 'L'], [-1, 'R']]) {
    const arm = node(`Arm_${side}`, body, [s * 0.2, 0.22, 0.03]);
    arm.rotation.set(-0.45, 0, s * 0.28);
    mesh(new THREE.CapsuleGeometry(0.072, 0.13, 8, 20), 'Fur_Black', arm, [0, -0.1, 0], [1, 1, 0.95], [0, 0, 0], `Arm_${side}_Mesh`);
    if (side === 'R') node('Hand_R_Socket', arm, [0, -0.21, 0.02]);
    const leg = node(`Leg_${side}`, body, [s * 0.13, -0.08, 0.06]);
    leg.rotation.set(-Math.PI / 2 + 0.12, 0, s * 0.1);
    mesh(new THREE.CapsuleGeometry(0.085, 0.09, 8, 20), 'Fur_Black', leg, [0, -0.09, 0], [1, 1, 1], [0, 0, 0], `Leg_${side}_Mesh`);
    mesh(new THREE.CircleGeometry(0.045, 20), 'Pad', leg, [0, -0.183, 0], [1, 1, 1], [Math.PI / 2, 0, 0], `Pad_${side}`);
    for (const k of [-1, 0, 1]) mesh(new THREE.CircleGeometry(0.014, 12), 'Pad', leg, [k * 0.035, -0.172, 0.05 - Math.abs(k) * 0.012], [1, 1, 1], [Math.PI / 2 - 0.5, 0, 0], `Toe_${side}_${k}`);
  }
  const tail = node('Tail', body, [0, 0.02, -0.23]);
  mesh(sphere(0.05, 16), 'Fur_White', tail, [0, 0, 0], [1, 1, 0.8], [0, 0, 0], 'Tail_Mesh');

  // ---- props
  const props = node('Props', root);
  const sign = hide(node('Sign', props));
  mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.16, 12), 'Wood', sign, [0, 0.0, -0.005], [1, 1, 1], [0, 0, 0], 'Sign_Stick');
  mesh(new THREE.BoxGeometry(0.5, 0.31, 0.026), 'Wood', sign, [0, 0.23, 0], [1, 1, 1], [0, 0, 0], 'Sign_Board');
  const face = mesh(new THREE.PlaneGeometry(0.47, 0.28), 'Sign_Face', sign, [0, 0.23, 0.0135], [1, 1, 1], [0, 0, 0], 'Sign_Face');
  face.name = 'Sign_Face';
  const bamboo = hide(node('Bamboo', props));
  mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.42, 14), 'Bamboo', bamboo, [0, 0.11, 0], [1, 1, 1], [0, 0, 0], 'Bamboo_Stalk');
  for (const y of [-0.02, 0.12, 0.26]) mesh(new THREE.TorusGeometry(0.022, 0.006, 6, 16), 'Bamboo_Dark', bamboo, [0, y, 0], [1, 1, 1], [Math.PI / 2, 0, 0], `Bamboo_Ring_${y}`);
  for (const [i, a] of [[0, 0.7], [1, -0.6], [2, 0.2]]) {
    const leaf = mesh(sphere(0.05, 12), 'Leaf', bamboo, [Math.sin(a) * 0.06, 0.27 + i * 0.02, 0], [0.45, 1.6, 0.15], [0, 0, -a * 1.4], `Bamboo_Leaf_${i}`);
    leaf.position.y += 0.05;
  }
  const laptop = hide(node('Laptop', props, [0, 0.17, 0.27]));
  mesh(new THREE.BoxGeometry(0.3, 0.02, 0.2), 'Laptop', laptop, [0, 0.01, 0], [1, 1, 1], [0, 0, 0], 'Laptop_Base');
  const lid = node('Laptop_Lid', laptop, [0, 0.02, 0.1]);
  lid.rotation.x = 0.28;
  mesh(new THREE.BoxGeometry(0.3, 0.2, 0.014), 'Laptop', lid, [0, 0.1, 0], [1, 1, 1], [0, 0, 0], 'Laptop_Lid_Mesh');
  mesh(new THREE.PlaneGeometry(0.27, 0.17), 'Laptop_Screen', lid, [0, 0.1, -0.0075], [1, 1, 1], [0, Math.PI, 0], 'Laptop_Screen');
  mesh(new THREE.CircleGeometry(0.025, 16), 'Leaf', lid, [0, 0.1, 0.0075], [1, 1, 1], [0, 0, 0], 'Laptop_Logo');

  // feet on the ground
  const box = new THREE.Box3().setFromObject(panda);
  panda.position.y -= box.min.y;
  return root;
}
