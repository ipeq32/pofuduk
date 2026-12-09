# Pofuduk 3D model contract

The app (`src/renderer/pet/`) animates the panda procedurally by node name, so these
names, pivots and axes are a hard contract between `assets/blender/build_panda.py`
and the renderer.

## Output

- `assets/model/panda.glb` (glTF binary, Y-up, metres, no embedded camera/lights)
- Panda sits on the ground: feet bottom at y = 0, ear tops at y ≈ 1.0. Centered on x = 0, z ≈ 0.
- Faces **+Z** in glTF (in Blender: faces **-Y**, i.e. the face is seen in Front view / numpad 1).
- Total < 30k triangles. Smooth shading. Modifiers applied.

## Node hierarchy (exact names; empties are pivots)

```
Panda                      root empty at origin
└─ Body                    pivot: hips centre. Contains body + belly meshes
   ├─ Head                 pivot: neck (bottom-centre of head). Head mesh + muzzle
   │  ├─ Ear_L, Ear_R      pivot: ear base
   │  ├─ EyePatch_L/R      black patch meshes
   │  ├─ Eyes_Open         group: both eyes (glossy dark) + white highlights      (visible)
   │  ├─ Eyes_Closed       group: two gentle arcs  "‿ ‿" (sleep / blink)          (hidden)
   │  ├─ Eyes_Happy        group: two arcs "^ ^"                                   (hidden)
   │  ├─ Eyes_Dizzy        group: two spirals "@ @"                                (hidden)
   │  ├─ Nose
   │  ├─ Mouth_Smile       small "ω" cat-mouth                                     (visible)
   │  ├─ Mouth_Open        dark rounded oval, pivot at its centre (scaled in Y)   (hidden)
   │  ├─ Blush_L/R         pink cheek discs
   │  └─ NightCap          sleeping cap with pom-pom                               (hidden)
   ├─ Arm_L, Arm_R         pivot: shoulder. Arms hang down/forward at rest
   │  └─ Hand_R_Socket     (child of Arm_R) empty at the right paw tip; props attach here
   ├─ Leg_L, Leg_R         pivot: hip. Sitting legs pointing forward, pink paw pads facing front
   └─ Tail
Props                      root-level empty (sibling of Panda), all children hidden
├─ Sign                    pivot: handle grip. Wooden stick + board
│  └─ Sign_Face            front face of the board, own material, UV 0..1 covering the face
│                          (the app draws text on it with a canvas texture)
├─ Bamboo                  pivot: grip. Stalk with segments + 2–3 leaves
└─ Laptop                  pivot: bottom centre. Tiny laptop, screen facing the panda
```

Hidden = `hide_render`/`hide_viewport` in Blender **and** listed in `extras.hidden=true`
(custom property `hidden = 1` on the object) so the app can hide them on load.

## Materials (names exact, Principled BSDF base colour)

| Name | Colour | Notes |
|---|---|---|
| Fur_White | #F7F4EE | roughness 0.8 |
| Fur_Black | #2A292E | roughness 0.75 |
| Eye | #141418 | roughness 0.15 |
| Eye_Highlight | #FFFFFF | emissive |
| Blush | #F6A3B8 | |
| Pad | #F3B6C6 | paw pads |
| Nose | #232227 | roughness 0.3 |
| Mouth | #5B2A36 | |
| Wood | #C8985F | |
| Sign_Face | #FFF5E1 | UV-mapped face |
| Bamboo | #79C27C | |
| Bamboo_Dark | #559D59 | rings |
| Leaf | #8FD694 | |
| Cap | #9DB7F5 | night cap |
| Cap_Pompom | #FFFFFF | |
| Laptop | #C9CED6 | |
| Laptop_Screen | #9FD3FF | emissive-ish |
