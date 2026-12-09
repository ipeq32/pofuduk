"""Pofuduk - procedural chibi panda builder.

Run headless:
  blender -b --factory-startup --python assets/blender/build_panda.py -- \
      --out assets/model/panda.glb --previews assets/model --icons assets/icons

Builds the panda from scratch (Blender world: Z up, panda faces -Y), applies all
modifiers, exports a Y-up GLB (panda faces +Z there), then renders previews and
icons with Cycles on the CPU. Node names / pivots follow assets/MODEL_CONTRACT.md.

Conventions used while building:
  * every object has identity rotation and unit scale; empties sit exactly on their
    pivot and mesh vertices are stored relative to the object's origin, so the GLB
    nodes only carry translations;
  * "L" is the panda's own left = Blender +X (viewer's right in the front view);
    right-side parts are mirrored copies of the left ones.
"""

import argparse
import math
import os
import sys
import time

import bpy
from mathutils import Matrix, Vector, noise
from mathutils.bvhtree import BVHTree

V = Vector
UP = V((0.0, 0.0, 1.0))

# --------------------------------------------------------------------------- params
HEAD_C = V((0.0, 0.0, 0.665))
HEAD_R = V((0.315, 0.275, 0.255))
NECK = V((0.0, 0.0, 0.43))

BODY_C = V((0.0, 0.02, 0.21))
BODY_R = V((0.232, 0.208, 0.28))
HIPS = V((0.0, 0.0, 0.12))

SHOULDER_L = V((0.17, -0.075, 0.30))
PAW_TIP_L = V((0.175, -0.29, 0.168))
ARM_RADIUS = 0.074

HIP_L = V((0.11, -0.04, 0.115))
LEG_AXIS_DEG = 10.0  # outward splay of the sitting legs

EYE_L = (0.133, 0.662)        # (x, z) on the face, panda's left eye
PATCH_L = (0.128, 0.668)
BLUSH_L = (0.205, 0.574)
NOSE_Z = 0.590
MOUTH_CUSP_Z = 0.551

# Sign, relative to its pivot (the right paw's grip). The board is centred on the panda when
# the sign hangs on Hand_R_Socket at identity, its lower corners pass through both paw tips
# (so the paws visibly hold it) and its top stays below the muzzle.
SIGN = dict(w=0.50, h=0.32, t=0.022, bottom=-0.03, y=0.0, face_margin=0.016)

MATERIALS = {
    # name: (hex, roughness, emission strength, double sided)
    "Fur_White": ("#F7F4EE", 0.80, 0.0, False),
    "Fur_Black": ("#2A292E", 0.75, 0.0, False),
    "Eye": ("#141418", 0.15, 0.0, False),
    "Eye_Highlight": ("#FFFFFF", 0.30, 1.0, False),
    "Blush": ("#F6A3B8", 0.70, 0.0, False),
    "Pad": ("#F3B6C6", 0.60, 0.0, False),
    "Nose": ("#232227", 0.30, 0.0, False),
    "Mouth": ("#5B2A36", 0.50, 0.0, False),
    "Wood": ("#C8985F", 0.70, 0.0, False),
    "Sign_Face": ("#FFF5E1", 0.85, 0.0, False),
    "Bamboo": ("#79C27C", 0.45, 0.0, False),
    "Bamboo_Dark": ("#559D59", 0.50, 0.0, False),
    "Leaf": ("#8FD694", 0.55, 0.0, True),
    "Cap": ("#9DB7F5", 0.85, 0.0, False),
    "Cap_Pompom": ("#FFFFFF", 0.90, 0.0, False),
    "Laptop": ("#C9CED6", 0.35, 0.0, False),
    "Laptop_Screen": ("#9FD3FF", 0.20, 0.6, False),
}

HIDDEN_ROOTS = ["Eyes_Closed", "Eyes_Happy", "Eyes_Dizzy", "Mouth_Open", "NightCap",
                "Sign", "Bamboo", "Laptop"]

WORLD = {}   # object name -> world-space origin (all transforms are translations)
MAT = {}
TRI_REPORT = []


# --------------------------------------------------------------------------- utils
def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser(prog="build_panda.py")
    ap.add_argument("--out", default="assets/model/panda.glb")
    ap.add_argument("--previews", default=None, help="dir for preview_*.png")
    ap.add_argument("--icons", default=None, help="dir for icon/tray png files")
    ap.add_argument("--samples", type=int, default=64)
    ap.add_argument("--res", type=int, default=704)
    ap.add_argument("--debug", default=None, help="dir for extra debug renders")
    return ap.parse_args(argv)


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_linear(h):
    h = h.lstrip("#")
    return tuple(srgb_to_linear(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4)) + (1.0,)


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def basis(x, y, z):
    """Matrix whose columns are the given axis vectors (local -> world rotation)."""
    return Matrix((x, y, z)).transposed()


def reset_scene():
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.cameras, bpy.data.lights,
                 bpy.data.curves, bpy.data.images):
        for d in list(coll):
            coll.remove(d)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)
    sc = bpy.context.scene
    sc.unit_settings.system = "METRIC"
    sc.unit_settings.scale_length = 1.0


def principled(mat):
    try:
        mat.use_nodes = True
    except Exception:
        pass
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None) or \
            nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(bsdf.outputs[0], out.inputs[0])
    return bsdf


def make_materials():
    for name, (hx, rough, emit, double) in MATERIALS.items():
        m = bpy.data.materials.new(name)
        col = hex_linear(hx)
        b = principled(m)
        b.inputs["Base Color"].default_value = col
        b.inputs["Roughness"].default_value = rough
        b.inputs["Metallic"].default_value = 0.0
        if emit > 0:
            b.inputs["Emission Color"].default_value = col
            b.inputs["Emission Strength"].default_value = emit
        m.diffuse_color = col
        m.roughness = rough
        m.use_backface_culling = not double
        MAT[name] = m


# --------------------------------------------------------------------------- objects
def link(ob):
    bpy.context.scene.collection.objects.link(ob)
    return ob


def set_parent(ob, parent, origin):
    WORLD[ob.name] = V(origin)
    if parent is not None:
        ob.parent = parent
        ob.matrix_parent_inverse = Matrix.Identity(4)
        ob.location = V(origin) - WORLD[parent.name]
    else:
        ob.location = V(origin)


def empty(name, origin, parent=None, size=0.04):
    ob = link(bpy.data.objects.new(name, None))
    assert ob.name == name, ob.name
    ob.empty_display_type = "PLAIN_AXES"
    ob.empty_display_size = size
    set_parent(ob, parent, origin)
    return ob


def apply_subsurf(ob, levels):
    mod = ob.modifiers.new("Subsurf", "SUBSURF")
    mod.levels = levels
    mod.render_levels = levels
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    old = ob.data
    ob.modifiers.remove(mod)
    ob.data = me
    bpy.data.meshes.remove(old)
    me.name = ob.name


def make_mesh(name, geo, parent, origin, mats, smooth=True, subsurf=0, uvs=None,
              recalc=False):
    """geo = (verts_world, faces, face_mat_index or None, face_smooth or None)."""
    verts, faces = geo[0], geo[1]
    fmat = geo[2] if len(geo) > 2 else None
    fsmooth = geo[3] if len(geo) > 3 else None
    origin = V(origin)
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(V(v) - origin) for v in verts], [], [tuple(f) for f in faces])
    for m in mats:
        me.materials.append(MAT[m])
    if fmat is not None:
        me.polygons.foreach_set("material_index", fmat)
    if uvs is not None:
        layer = me.uv_layers.new(name="UVMap")
        for poly in me.polygons:
            for li in poly.loop_indices:
                layer.data[li].uv = uvs[me.loops[li].vertex_index]
    me.update()
    if recalc:
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
    ob = link(bpy.data.objects.new(name, me))
    assert ob.name == name, ob.name
    set_parent(ob, parent, origin)
    if subsurf:
        apply_subsurf(ob, subsurf)
    n = len(ob.data.polygons)
    if fsmooth is not None and not subsurf:
        ob.data.polygons.foreach_set("use_smooth", fsmooth)
    else:
        ob.data.polygons.foreach_set("use_smooth", [smooth] * n)
    ob.data.update()
    return ob


def world_verts(ob):
    o = WORLD[ob.name]
    return [o + v.co for v in ob.data.vertices]


def bvh_of(*obs):
    verts, polys = [], []
    for ob in obs:
        base = len(verts)
        verts.extend(world_verts(ob))
        polys.extend([base + i for i in p.vertices] for p in ob.data.polygons)
    return BVHTree.FromPolygons(verts, polys)


def mirror_geo(geo):
    verts = [V((-v[0], v[1], v[2])) for v in geo[0]]
    faces = [tuple(reversed(f)) for f in geo[1]]
    return (verts, faces) + tuple(geo[2:])


def merge_geo(*geos):
    verts, faces, fmat, fsm = [], [], [], []
    any_mat = any(len(g) > 2 and g[2] is not None for g in geos)
    any_sm = any(len(g) > 3 and g[3] is not None for g in geos)
    for g in geos:
        base = len(verts)
        verts.extend(g[0])
        faces.extend(tuple(base + i for i in f) for f in g[1])
        fmat.extend(g[2] if len(g) > 2 and g[2] is not None else [0] * len(g[1]))
        fsm.extend(g[3] if len(g) > 3 and g[3] is not None else [True] * len(g[1]))
    return verts, faces, (fmat if any_mat else None), (fsm if any_sm else None)


# --------------------------------------------------------------------------- primitives
def uv_sphere(U, Vn, xf):
    """UV sphere; xf maps a unit-sphere point to world space. Outward winding."""
    verts = [xf(V((0.0, 0.0, 1.0)))]
    for i in range(1, Vn):
        phi = math.pi * i / Vn
        for j in range(U):
            th = 2.0 * math.pi * j / U
            verts.append(xf(V((math.sin(phi) * math.cos(th), math.sin(phi) * math.sin(th),
                               math.cos(phi)))))
    bot = len(verts)
    verts.append(xf(V((0.0, 0.0, -1.0))))

    def idx(i, j):
        return 1 + (i - 1) * U + (j % U)

    faces = [(0, idx(1, j), idx(1, j + 1)) for j in range(U)]
    for i in range(1, Vn - 1):
        for j in range(U):
            faces.append((idx(i, j), idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1)))
    faces += [(idx(Vn - 1, j), bot, idx(Vn - 1, j + 1)) for j in range(U)]
    return verts, faces


def sweep(P, R, sides=8, normals=None, up=None, closed=False, caps=True, flat=1.0,
          cap_len=0.6):
    """Tube along points P with radii R. normals/up give the frame's N axis."""
    n = len(P)
    T = []
    for i in range(n):
        if closed:
            a, b = P[(i - 1) % n], P[(i + 1) % n]
        else:
            a, b = P[max(i - 1, 0)], P[min(i + 1, n - 1)]
        T.append((b - a).normalized())
    Ns = []
    for i in range(n):
        if normals is not None:
            h = normals[i]
        elif up is not None:
            h = up
        elif Ns:
            h = Ns[-1]
        else:
            h = UP if abs(T[0].dot(UP)) < 0.9 else V((1.0, 0.0, 0.0))
        Nn = h - T[i] * h.dot(T[i])
        Ns.append(Nn.normalized())
    verts, faces = [], []
    for i in range(n):
        B = T[i].cross(Ns[i])
        for k in range(sides):
            a = 2.0 * math.pi * k / sides
            verts.append(P[i] + R[i] * (math.cos(a) * flat * Ns[i] + math.sin(a) * B))

    def ring(i, k):
        return i * sides + (k % sides)

    for i in range(n if closed else n - 1):
        i2 = (i + 1) % n
        for k in range(sides):
            faces.append((ring(i, k), ring(i, k + 1), ring(i2, k + 1), ring(i2, k)))
    if caps and not closed:
        s0 = len(verts)
        verts.append(P[0] - T[0] * R[0] * cap_len)
        faces += [(s0, ring(0, k + 1), ring(0, k)) for k in range(sides)]
        e0 = len(verts)
        verts.append(P[-1] + T[-1] * R[-1] * cap_len)
        faces += [(e0, ring(n - 1, k), ring(n - 1, k + 1)) for k in range(sides)]
    return verts, faces


def rrect(w, h, r, segs=5):
    """Rounded rectangle outline (CCW) centred on the origin."""
    pts = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90),
                       (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for k in range(segs + 1):
            a = math.radians(a0 + 90.0 * k / segs)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def prism(outline, z0, z1, xf):
    """Extrude a CCW 2D outline along local z; xf maps local -> world.
    Caps are flat-shaded, the rounded side wall is smooth."""
    n = len(outline)
    verts = [xf(V((x, y, z0))) for x, y in outline] + [xf(V((x, y, z1))) for x, y in outline]
    faces = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
    smooth = [False, False]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, n + j, n + i))
        smooth.append(True)
    return verts, faces, None, smooth


# --------------------------------------------------------------------------- surface tools
def frame_at(c, n):
    n = n.normalized()
    u = UP.cross(n)
    if u.length < 1e-6:
        u = V((1.0, 0.0, 0.0))
    u.normalize()
    v = n.cross(u).normalized()
    return (c, n, u, v)


def front_frame(bvh, x, z):
    hit, nrm, _, _ = bvh.ray_cast(V((x, -3.0, z)), V((0.0, 1.0, 0.0)), 10.0)
    assert hit is not None, ("front ray missed", x, z)
    return frame_at(hit, nrm)


def surf(bvh, frame, du, dv):
    c, n, u, v = frame
    p0 = c + u * du + v * dv
    hit, nrm, _, _ = bvh.ray_cast(p0 + n * 0.25, -n, 1.0)
    if hit is None:
        return p0, n
    return hit, nrm.normalized()


def decal(bvh, frame, outline, angle=0.0, h_c=0.005, h_r=-0.003, rings=6, segs=32, prof=0.4,
          offset=(0.0, 0.0)):
    """Domed patch conforming to the surface: rim sunk h_r, centre raised h_c."""
    ca, sa = math.cos(angle), math.sin(angle)
    ox0, oy0 = offset
    verts, faces = [], []
    p, hn = surf(bvh, frame, ox0, oy0)
    verts.append(p + hn * h_c)
    for i in range(1, rings + 1):
        s = math.sin(0.5 * math.pi * i / rings)
        hh = h_r + (h_c - h_r) * max(0.0, 1.0 - s * s) ** prof
        for j in range(segs):
            th = 2.0 * math.pi * j / segs
            x, y = outline(th)
            x, y = x * s, y * s
            p, hn = surf(bvh, frame, ox0 + x * ca - y * sa, oy0 + x * sa + y * ca)
            verts.append(p + hn * hh)

    def idx(i, j):
        return 1 + (i - 1) * segs + (j % segs)

    faces += [(0, idx(1, j), idx(1, j + 1)) for j in range(segs)]
    for i in range(1, rings):
        for j in range(segs):
            faces.append((idx(i, j), idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1)))
    return verts, faces


def ellipse(a, b):
    return lambda th: (a * math.cos(th), b * math.sin(th))


def teardrop(a, b, k):
    """Narrow end at local +x, bulb at -x."""
    return lambda th: (a * math.cos(th), b * math.sin(th) * (1.0 - k * math.cos(th)))


def stroke(bvh, frame, pts2d, radius, sides=6, taper=0.35, lift=0.45, flat=0.8):
    P, N = [], []
    for du, dv in pts2d:
        p, hn = surf(bvh, frame, du, dv)
        P.append(p + hn * radius * lift)
        N.append(hn)
    m = len(P)
    R = []
    for i in range(m):
        t = i / (m - 1)
        R.append(radius * max(taper, min(1.0, math.sin(math.pi * t) ** 0.35 * 1.05)))
    return sweep(P, R, sides=sides, normals=N, flat=flat, cap_len=0.8)


def ellipsoid_on_axis(center, axis, side_hint, radii, U, Vn, deform=None):
    """Ellipsoid whose local z follows `axis`; radii = (x, y, z)."""
    z = axis.normalized()
    x = side_hint - z * side_hint.dot(z)
    x.normalize()
    y = z.cross(x)
    M = basis(x, y, z)

    def xf(p):
        q = deform(p) if deform else p
        return center + M @ V((q.x * radii[0], q.y * radii[1], q.z * radii[2]))
    return uv_sphere(U, Vn, xf)


def capsule_deform(end_exp=0.4, bulge=0.0):
    def f(p):
        zz = math.copysign(abs(p.z) ** end_exp, p.z)
        s = 1.0 + bulge * p.z
        return V((p.x * s, p.y * s, zz))
    return f


# --------------------------------------------------------------------------- build
def build_panda():
    panda = empty("Panda", V((0, 0, 0)), None, 0.1)
    body = empty("Body", HIPS, panda)

    # ---- body: small pear with a soft belly
    def body_xf(p):
        z = p.z + 0.25 * max(0.0, -p.z) ** 4          # flat-ish sitting bottom
        s = 1.0 - 0.17 * p.z                            # wider at the bottom
        return BODY_C + V((p.x * s * BODY_R.x, p.y * s * BODY_R.y, z * BODY_R.z))
    body_mesh = make_mesh("Body_Mesh", uv_sphere(24, 12, body_xf), body, HIPS,
                          ["Fur_White"], subsurf=1)
    o = WORLD["Body_Mesh"]
    for v in body_mesh.data.vertices:
        w = o + v.co
        d2 = (w.x / 0.15) ** 2 + ((w.z - 0.20) / 0.14) ** 2
        if d2 < 1.0:
            v.co += v.normal * 0.022 * (1.0 - d2) ** 2 * smoothstep(0.0, 0.1, -w.y)
    body_mesh.data.update()

    # ---- black shoulder band wrapping the upper back (ends tucked under the arms)
    body_bvh = bvh_of(body_mesh)
    na, nh = 44, 8
    a0, a1 = math.radians(-36), math.radians(216)
    bverts, bfaces = [], []
    for i in range(na):
        u = i / (na - 1)
        phi = a0 + (a1 - a0) * u
        d = V((math.cos(phi), math.sin(phi), 0.0))
        side = abs(math.cos(phi))
        z_lo, z_hi = 0.292 - 0.05 * side ** 2, 0.455
        for j in range(nh):
            s_ = j / (nh - 1)
            z = z_lo + (z_hi - z_lo) * s_
            hit, nrm, _, _ = body_bvh.ray_cast(V((0.0, BODY_C.y, z)) + d * 1.0, -d, 2.0)
            prof = max(0.0, 1 - (2 * s_ - 1) ** 2) ** 0.35 * max(0.0, 1 - (2 * u - 1) ** 12) ** 0.35
            bverts.append(hit + nrm * (-0.004 + 0.0085 * prof))
    for i in range(na - 1):
        for j in range(nh - 1):
            bfaces.append((i * nh + j, (i + 1) * nh + j, (i + 1) * nh + j + 1, i * nh + j + 1))
    make_mesh("Body_Band", (bverts, bfaces), body, HIPS, ["Fur_Black"])

    # ---- head
    head = empty("Head", NECK, body)

    def head_xf(p):
        s = 1.0 - 0.05 * p.z                            # mochi: fuller cheeks
        return HEAD_C + V((p.x * s * HEAD_R.x, p.y * s * HEAD_R.y, p.z * HEAD_R.z))
    head_mesh = make_mesh("Head_Mesh", uv_sphere(32, 16, head_xf), head, NECK,
                          ["Fur_White"], subsurf=1)
    o = WORLD["Head_Mesh"]
    for v in head_mesh.data.vertices:
        w = o + v.co
        front = smoothstep(0.0, 0.12, -w.y)
        off = 0.0
        d2 = (w.x / 0.135) ** 2 + ((w.z - 0.553) / 0.092) ** 2       # muzzle
        if d2 < 1.0:
            off += 0.040 * (1.0 - d2) ** 1.8
        for sx in (1.0, -1.0):                                          # cheeks
            d2 = ((w.x - sx * 0.20) / 0.11) ** 2 + ((w.z - 0.565) / 0.085) ** 2
            if d2 < 1.0:
                off += 0.012 * (1.0 - d2) ** 2
        v.co += v.normal * off * front
    head_mesh.data.update()
    head_bvh = bvh_of(head_mesh)

    # ---- ears (pivot at the base on the head surface)
    ear_dir = V((math.sin(math.radians(39)), -0.16, math.cos(math.radians(39)))).normalized()
    hit, _, _, _ = head_bvh.ray_cast(HEAD_C + ear_dir * 1.0, -ear_dir, 2.0)
    ear_base = hit - ear_dir * 0.012
    face_dir = V((0.35, -1.0, 0.25))
    ear_geo = ellipsoid_on_axis(ear_base + ear_dir * 0.05, ear_dir, face_dir.cross(ear_dir),
                                (0.088, 0.046, 0.084), 14, 8)
    # make the ear top land on z = 1.0 exactly (after subdivision shrink ~2%)
    top = max(v.z for v in ear_geo[0])
    shift = (1.0 + 0.0035 - top) / ear_dir.z
    ear_geo = ([v + ear_dir * shift for v in ear_geo[0]], ear_geo[1])
    print(f"[panda] ear shift along axis: {shift:+.4f} m")
    for side, geo, base in (("L", ear_geo, ear_base),
                            ("R", mirror_geo(ear_geo), V((-ear_base.x, ear_base.y, ear_base.z)))):
        ear = empty(f"Ear_{side}", base, head)
        make_mesh(f"Ear_{side}_Mesh", geo, ear, base, ["Fur_Black"], subsurf=1)

    # ---- eye patches: soft teardrops tilted down and outward
    fr = front_frame(head_bvh, *PATCH_L)
    patch_geo = decal(head_bvh, fr, teardrop(0.101, 0.070, 0.42), angle=math.radians(124),
                      h_c=0.0055, h_r=-0.004, rings=7, segs=36, prof=0.3)
    patch_L = make_mesh("EyePatch_L", patch_geo, head, fr[0], ["Fur_Black"])
    c = fr[0]
    patch_R = make_mesh("EyePatch_R", mirror_geo(patch_geo), head, V((-c.x, c.y, c.z)),
                        ["Fur_Black"])
    face_bvh = bvh_of(head_mesh, patch_L, patch_R)

    # ---- eyes (open): glossy domes + highlights
    eye_fr = front_frame(face_bvh, *EYE_L)
    eye_c = eye_fr[0]
    eye_c_R = V((-eye_c.x, eye_c.y, eye_c.z))
    eye_mid = V((0.0, eye_c.y, eye_c.z))
    eyes_open = empty("Eyes_Open", eye_mid, head)
    eye_geo = decal(face_bvh, eye_fr, ellipse(0.041, 0.049), h_c=0.019, h_r=-0.003,
                    rings=6, segs=28, prof=0.5)
    eye_L = make_mesh("Eye_L", eye_geo, eyes_open, eye_c, ["Eye"])
    eye_R = make_mesh("Eye_R", mirror_geo(eye_geo), eyes_open, eye_c_R, ["Eye"])
    for eye_ob, ec in ((eye_L, eye_c), (eye_R, eye_c_R)):
        ebvh = bvh_of(eye_ob)
        efr = frame_at(*surf(ebvh, frame_at(ec, eye_fr[1] * V((-1 if ec.x < 0 else 1, 1, 1))),
                             0.0, 0.0))
        shine = []
        for (du, dv, r) in ((-0.0135, 0.0165, 0.0145), (0.0145, -0.0165, 0.0072)):
            sfr = frame_at(*surf(ebvh, efr, du, dv))
            shine.append(decal(ebvh, sfr, ellipse(r, r), h_c=0.0028, h_r=-0.0012, rings=3,
                               segs=16, prof=0.5))
        make_mesh(f"{eye_ob.name}_Shine", merge_geo(*shine), eye_ob, ec, ["Eye_Highlight"])

    # ---- eye expressions (white strokes on the black patches)
    def expr_group(name, pts2d, radius, sides=6):
        grp = empty(name, eye_mid, head)
        geo = stroke(face_bvh, eye_fr, pts2d, radius, sides=sides)
        make_mesh(f"{name}_L", geo, grp, eye_c, ["Eye_Highlight"])
        make_mesh(f"{name}_R", mirror_geo(geo), grp, eye_c_R, ["Eye_Highlight"])
        return grp

    n = 22
    rot = math.radians(-8)
    closed_pts = []
    for i in range(n):
        t = i / (n - 1)
        x, y = 0.038 * (2 * t - 1), -0.002 - 0.017 * math.sin(math.pi * t)
        closed_pts.append((x * math.cos(rot) - y * math.sin(rot),
                           x * math.sin(rot) + y * math.cos(rot)))
    expr_group("Eyes_Closed", closed_pts, 0.0062)
    happy_pts = []
    for i in range(n):
        t = i / (n - 1)
        happy_pts.append((0.036 * (2 * t - 1), -0.014 + 0.028 * (1 - abs(2 * t - 1) ** 1.5)))
    expr_group("Eyes_Happy", happy_pts, 0.0062)
    th_max = 2.25 * 2 * math.pi
    dizzy_pts = []
    m = 44
    for i in range(m):
        th = th_max * i / (m - 1)
        r = 0.004 + 0.033 * th / th_max
        dizzy_pts.append((r * math.cos(th), r * math.sin(th)))
    expr_group("Eyes_Dizzy", dizzy_pts, 0.0045, sides=5)

    # ---- nose: small rounded soft triangle on the muzzle
    nfr = front_frame(head_bvh, 0.0, NOSE_Z)
    nc, nn, nu, nv = nfr

    def nose_def(p):
        s = 1.0 + 0.22 * p.z
        return V((p.x * s, p.y, p.z))
    Mn = basis(-nu, nn, nv)          # (-u, n, v) is right-handed: keeps outward winding
    nose_center = nc + nn * 0.004
    nose_center.x = 0.0
    nose_geo = uv_sphere(14, 8, lambda p: nose_center + Mn @ V(
        (nose_def(p).x * 0.031, nose_def(p).y * 0.020, nose_def(p).z * 0.021)))
    make_mesh("Nose", nose_geo, head, nose_center, ["Nose"], subsurf=1)
    nose_bottom = nose_center.z - 0.021

    # ---- mouth "ω" with a tiny philtrum line
    mfr = front_frame(head_bvh, 0.0, MOUTH_CUSP_Z)
    mc = mfr[0]
    pts = []
    m = 30
    for i in range(m):
        t = i / (m - 1)
        x = 0.029 * (2 * t - 1)
        s2, e = math.sin(2 * math.pi * t) ** 2, 0.012       # slightly rounded cusp
        bowl = ((s2 + e) ** 0.425 - e ** 0.425) / ((1 + e) ** 0.425 - e ** 0.425)
        y = -0.0165 * bowl + 0.003 * abs(2 * t - 1) ** 4
        pts.append((x, y))
    w_geo = stroke(head_bvh, mfr, pts, 0.0043, sides=6, taper=0.55)
    ph_pts = [(0.0, (nose_bottom + 0.004 - mc.z) * (1 - t / 5.0)) for t in range(6)]
    ph_geo = stroke(head_bvh, mfr, ph_pts, 0.0036, sides=6, taper=0.7)
    make_mesh("Mouth_Smile", merge_geo(w_geo, ph_geo), head, mc, ["Mouth"])

    # ---- open mouth (hidden): D-shaped dark oval, pivot at its centre
    ofr = front_frame(head_bvh, 0.0, 0.536)
    mo_geo = decal(head_bvh, ofr, lambda th: (0.027 * math.cos(th), 0.024 * math.sin(th) *
                                              (0.55 if math.sin(th) > 0 else 1.0)),
                   h_c=0.0055, h_r=-0.003, rings=5, segs=28, prof=0.45)
    make_mesh("Mouth_Open", mo_geo, head, ofr[0], ["Mouth"])

    # ---- blush
    bfr = front_frame(head_bvh, *BLUSH_L)
    bl_geo = decal(head_bvh, bfr, ellipse(0.044, 0.027), angle=math.radians(-6), h_c=0.004,
                   h_r=-0.003, rings=4, segs=24, prof=0.35)
    make_mesh("Blush_L", bl_geo, head, bfr[0], ["Blush"])
    bc = bfr[0]
    make_mesh("Blush_R", mirror_geo(bl_geo), head, V((-bc.x, bc.y, bc.z)), ["Blush"])

    # ---- night cap (hidden)
    build_nightcap(head, head_bvh)

    # ---- arms (pivot at the shoulder)
    ax = (PAW_TIP_L - SHOULDER_L).normalized()
    start = SHOULDER_L - ax * 0.035
    center = (start + PAW_TIP_L) * 0.5
    half = (PAW_TIP_L - start).length * 0.5
    arm_geo = ellipsoid_on_axis(center, ax, V((1.0, 0.0, 0.0)), (ARM_RADIUS, ARM_RADIUS * 0.94,
                                half), 16, 10, deform=capsule_deform(0.4, 0.20))
    for side, geo, sh in (("L", arm_geo, SHOULDER_L),
                          ("R", mirror_geo(arm_geo), V((-SHOULDER_L.x, SHOULDER_L.y,
                                                         SHOULDER_L.z)))):
        arm = empty(f"Arm_{side}", sh, body)
        arm_mesh = make_mesh(f"Arm_{side}_Mesh", geo, arm, sh, ["Fur_Black"], subsurf=1)
        if side == "R":
            # socket a little inside the paw tip, so a held stick passes through the paw
            tip = max(world_verts(arm_mesh), key=lambda p: p.dot(V((ax.x * -1, ax.y, ax.z))))
            empty("Hand_R_Socket", tip - V((-ax.x, ax.y, ax.z)) * 0.032, arm, 0.03)

    # ---- legs (pivot at the hip): sitting, pointing forward, pink pads to the front
    a = math.radians(LEG_AXIS_DEG)
    lax = V((math.sin(a), -math.cos(a), 0.0))
    lcen = HIP_L + V((0.022, -0.125, -0.03))
    leg_geo = ellipsoid_on_axis(lcen, lax, UP.cross(lax) * -1.0, (0.086, 0.083, 0.135),
                                18, 10, deform=capsule_deform(0.45, 0.12))
    leg_L = empty("Leg_L", HIP_L, body)
    leg_L_mesh = make_mesh("Leg_L_Mesh", leg_geo, leg_L, HIP_L, ["Fur_Black"], subsurf=1)
    # put the soles exactly on the ground
    dz = -min(p.z for p in world_verts(leg_L_mesh))
    for v in leg_L_mesh.data.vertices:
        v.co.z += dz
    leg_L_mesh.data.update()
    leg_bvh = bvh_of(leg_L_mesh)
    line_c = lcen + V((0.0, 0.0, dz + 0.004))
    hit, nrm, _, _ = leg_bvh.ray_cast(line_c + lax * 0.5, -lax, 1.0)
    pfr = frame_at(hit, nrm)
    pads = [decal(leg_bvh, pfr, ellipse(0.040, 0.031), offset=(0.0, -0.014), h_c=0.006,
                  h_r=-0.003, rings=4, segs=20, prof=0.4)]
    for du, dv, r in ((-0.037, 0.030, 0.0150), (0.0, 0.043, 0.0160), (0.037, 0.030, 0.0150)):
        tfr = frame_at(*surf(leg_bvh, pfr, du, dv))
        pads.append(decal(leg_bvh, tfr, ellipse(r, r * 1.08), h_c=0.005, h_r=-0.003, rings=3,
                          segs=14, prof=0.4))
    pad_geo = merge_geo(*pads)
    make_mesh("PawPads_L", pad_geo, leg_L, HIP_L, ["Pad"])
    hip_R = V((-HIP_L.x, HIP_L.y, HIP_L.z))
    leg_R = empty("Leg_R", hip_R, body)
    lgeo = (world_verts(leg_L_mesh), [tuple(p.vertices) for p in leg_L_mesh.data.polygons])
    make_mesh("Leg_R_Mesh", mirror_geo(lgeo), leg_R, hip_R, ["Fur_Black"])
    make_mesh("PawPads_R", mirror_geo(pad_geo), leg_R, hip_R, ["Pad"])

    # ---- tail
    tc = V((0.0, 0.245, 0.10))
    make_mesh("Tail", uv_sphere(12, 7, lambda p: tc + V((p.x * 0.056, p.y * 0.05,
                                                            p.z * 0.052))),
              body, tc, ["Fur_White"], subsurf=1)
    return panda


def build_nightcap(head, head_bvh):
    base = V((0.0, 0.03, 0.770))
    tilt = Matrix.Rotation(math.radians(-9), 3, "X") @ Matrix.Rotation(math.radians(-6), 3, "Y")
    P0, P1, P2, P3 = (base, base + tilt @ V((0, 0, 0.30)), base + tilt @ V((0.20, 0.02, 0.44)),
                      base + tilt @ V((0.42, 0.05, 0.20)))

    def bez(t):
        mt = 1 - t
        return P0 * mt ** 3 + P1 * 3 * mt * mt * t + P2 * 3 * mt * t * t + P3 * t ** 3

    m = 34
    pts = [bez(i / (m - 1)) for i in range(m)]
    rad = [0.24 * (1 - i / (m - 1)) ** 1.35 + 0.028 * (i / (m - 1)) for i in range(m)]
    up = tilt @ V((0, 1, 0))
    cone_v, cone_f = [], []
    sides = 28
    # frames: N axis = local depth (y), B = x; base ring elliptic to hug the head
    T = []
    for i in range(m):
        a, b = pts[max(i - 1, 0)], pts[min(i + 1, m - 1)]
        T.append((b - a).normalized())
    Ns = []
    h = up
    for i in range(m):
        Nn = (h - T[i] * h.dot(T[i])).normalized()
        Ns.append(Nn)
        h = Nn
    def smax(a, b, k=0.03):
        return 0.5 * (a + b + math.sqrt((a - b) ** 2 + k * k))

    ring0 = []
    for i in range(m):
        B = T[i].cross(Ns[i])
        t = i / (m - 1)
        for k in range(sides):
            a = 2 * math.pi * k / sides
            d = math.cos(a) * Ns[i] + math.sin(a) * B
            ext = 0.0
            if T[i].z > 0.85 and pts[i].z < 0.95:       # only near-horizontal rings
                hit, _, _, _ = head_bvh.ray_cast(pts[i] + d * 1.0, -d, 1.0)
                if hit is not None and (hit - pts[i]).length < 0.34:
                    ext = (hit - pts[i]).length + 0.010
            wob = 1.0 + 0.03 * math.sin(3 * a + 1.3) * t
            r = smax(rad[i] * wob, ext) if ext > 0 else rad[i] * wob
            cone_v.append(pts[i] + d * r)
            if i == 0:
                ring0.append((d, r))
    for i in range(m - 1):
        for k in range(sides):
            r0, r1 = i * sides, (i + 1) * sides
            cone_f.append((r0 + k, r0 + (k + 1) % sides, r1 + (k + 1) % sides, r1 + k))
    tip = len(cone_v)
    cone_v.append(pts[-1] + T[-1] * 0.01)
    r0 = (m - 1) * sides
    cone_f += [(tip, r0 + k, r0 + (k + 1) % sides) for k in range(sides)]
    cone = (cone_v, cone_f, [0] * len(cone_f))
    # fluffy brim hugging the base ring
    brim_pts = [base + d * (r + 0.004) for d, r in ring0]
    brim = sweep(brim_pts, [0.027] * sides, sides=10, up=T[0], closed=True)
    brim = (brim[0], brim[1], [1] * len(brim[1]))
    # pom-pom
    pc = pts[-1] + T[-1] * 0.03

    def pom_xf(p):
        d = 1.0 + 0.07 * noise.noise(p * 3.2)
        return pc + p * 0.056 * d
    pom = uv_sphere(14, 8, pom_xf)
    pom = (pom[0], pom[1], [1] * len(pom[1]))
    make_mesh("NightCap", merge_geo(cone, brim, pom), head, base, ["Cap", "Cap_Pompom"])


def build_props():
    props = empty("Props", V((0, 0, 0)), None, 0.1)

    # ---- sign: board + short stick; pivot = right paw grip (board's lower corner)
    S = SIGN
    dx = -WORLD["Hand_R_Socket"].x            # centre the board on the panda when held
    cz = S["bottom"] + S["h"] / 2
    M = basis(V((1, 0, 0)), V((0, 0, 1)), V((0, -1, 0)))     # local z -> world -Y (front)

    def board_xf(p):
        return V((dx, S["y"], cz)) + M @ p
    board = prism(rrect(S["w"], S["h"], 0.03, 5), -S["t"] / 2, S["t"] / 2, board_xf)
    sy = S["y"] + S["t"] / 2 + 0.012                         # stick just behind the board
    sp = [V((dx, sy, S["bottom"] - 0.075 + (cz - S["bottom"] + 0.075) * i / 6.0))
          for i in range(7)]
    stick = sweep(sp, [0.012] * 7, sides=10, caps=True, cap_len=0.3)
    sign = make_mesh("Sign", merge_geo(board, stick), props, V((0, 0, 0)), ["Wood"])
    fw, fh = S["w"] - 2 * S["face_margin"], S["h"] - 2 * S["face_margin"]
    fy = S["y"] - S["t"] / 2 - 0.0015
    fc = V((dx, fy, cz))
    face_v = [fc + V((-fw / 2, 0, -fh / 2)), fc + V((fw / 2, 0, -fh / 2)),
              fc + V((fw / 2, 0, fh / 2)), fc + V((-fw / 2, 0, fh / 2))]
    uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]   # BL BR TR TL, seen from front
    make_mesh("Sign_Face", (face_v, [(0, 1, 2, 3)]), sign, fc, ["Sign_Face"], smooth=False,
              uvs=uvs)

    # ---- bamboo: pivot = grip, leaning outward (panda's right = -X)
    lean = math.radians(14)
    A = V((-math.sin(lean), -0.06, math.cos(lean))).normalized()
    s0, s1 = -0.13, 0.47
    nodes = [-0.05, 0.09, 0.23, 0.37]
    ss = set(round(s0 + i * 0.03, 4) for i in range(int((s1 - s0) / 0.03) + 1))
    for nd in nodes:
        for d in (-0.009, -0.004, 0.0, 0.004, 0.009):
            ss.add(round(nd + d, 4))
    ss.add(s1)
    ss = sorted(x for x in ss if s0 <= x <= s1)
    P = [A * s for s in ss]
    R = [0.020 + 0.0045 * max(math.exp(-((s - nd) / 0.0045) ** 2) for nd in nodes) for s in ss]
    stalk_v, stalk_f = sweep(P, R, sides=10, caps=True, cap_len=0.05)
    fm = []
    sides = 10
    nseg = len(ss) - 1
    for i in range(nseg):
        mid = 0.5 * (ss[i] + ss[i + 1])
        dark = any(abs(mid - nd) < 0.0075 for nd in nodes)
        fm += [1 if dark else 0] * sides
    fm += [1] * sides + [1] * sides       # caps
    stalk = (stalk_v, stalk_f, fm)
    leaves = []
    for (s_at, az, lift, L) in ((0.37, -40, 35, 0.15), (0.37, 200, 25, 0.13), (0.23, 110, 30,
                                                                                 0.12)):
        leaves.append(leaf_geo(A * s_at, A, math.radians(az), math.radians(lift), L))
    leaves = merge_geo(*leaves)
    leaves = (leaves[0], leaves[1], [2] * len(leaves[1]))
    make_mesh("Bamboo", merge_geo(stalk, leaves), props, V((0, 0, 0)),
              ["Bamboo", "Bamboo_Dark", "Leaf"])

    # ---- laptop: pivot = bottom centre, screen faces +Y (towards the panda behind it)
    lp = V((0.0, -0.42, 0.0))
    bw, bd, bh = 0.24, 0.16, 0.014
    base = prism(rrect(bw, bd, 0.016, 4), 0.0, bh, lambda p: lp + p)
    base = (base[0], base[1], [0] * len(base[1]), base[3])
    # keyboard well (slightly raised, in the screen colour)
    kb = prism(rrect(0.20, 0.075, 0.006, 2), bh, bh + 0.0018, lambda p: lp + V((0, 0.02, 0)) + p)
    kb = (kb[0], kb[1], [1] * len(kb[1]), kb[3])
    hinge = lp + V((0.0, -bd / 2 + 0.008, bh))
    open_a = math.radians(14)
    ly = V((0.0, -math.sin(open_a), math.cos(open_a)))     # up the lid
    lx = V((1.0, 0.0, 0.0))
    lz = lx.cross(ly)                                        # lid back (towards -Y)
    Ml = basis(lx, ly, lz)
    lid_h, lid_t = 0.15, 0.009

    def lid_xf(p):
        return hinge + Ml @ (p + V((0, lid_h / 2, 0)))
    lid = prism(rrect(bw, lid_h, 0.016, 4), -lid_t / 2, lid_t / 2, lid_xf)
    lid = (lid[0], lid[1], [0] * len(lid[1]), lid[3])
    sw, sh = bw - 0.03, lid_h - 0.03
    zf = -lid_t / 2 - 0.0012
    scr_v = [lid_xf(V((x, y, zf))) for x, y in ((-sw / 2, -sh / 2), (-sw / 2, sh / 2),
                                                 (sw / 2, sh / 2), (sw / 2, -sh / 2))]
    screen = (scr_v, [(0, 1, 2, 3)], [1], [False])
    # little leaf logo on the lid back (what the viewer sees)
    lc = lid_xf(V((0, 0.005, lid_t / 2 + 0.0012)))
    logo_v = [lc]
    for k in range(16):
        a = 2 * math.pi * k / 16
        logo_v.append(lid_xf(V((0.018 * math.cos(a), 0.005 + 0.024 * math.sin(a) *
                                (1 - 0.2 * math.sin(a)) * 0.6, lid_t / 2 + 0.0012))))
    logo = (logo_v, [(0, 1 + k, 1 + (k + 1) % 16) for k in range(16)], [2] * 16, [False] * 16)
    make_mesh("Laptop", merge_geo(base, kb, lid, screen, logo), props, lp,
              ["Laptop", "Laptop_Screen", "Leaf"])
    return props


def leaf_geo(base, axis, az, lift, L, W=0.034):
    # leaf direction: around the stalk at azimuth az, raised by `lift` above horizontal
    ref = V((1, 0, 0)) - axis * axis.x
    ref.normalize()
    side0 = axis.cross(ref)
    radial = ref * math.cos(az) + side0 * math.sin(az)
    D = (radial * math.cos(lift) + axis * math.sin(lift)).normalized()
    S = axis.cross(D)
    if S.length < 1e-4:
        S = V((1, 0, 0))
    S.normalize()
    Nf = S.cross(D).normalized()
    start = base + radial * 0.018
    verts, faces = [], []
    n = 10
    for i in range(n + 1):
        t = i / n
        c = start + D * (L * t) + V((0, 0, -1)) * (0.45 * L * t * t)
        w = W * math.sin(math.pi * min(1.0, t ** 0.75)) * (1.0 if i < n else 0.0)
        fold = Nf * (0.25 * w)
        if i < n:
            verts += [c - S * (w / 2) + fold, c, c + S * (w / 2) + fold]
        else:
            verts.append(c)
    for i in range(n - 1):
        a, b = 3 * i, 3 * (i + 1)
        faces += [(a, b, b + 1, a + 1), (a + 1, b + 1, b + 2, a + 2)]
    tipi = 3 * n
    a = 3 * (n - 1)
    faces += [(a, tipi, a + 1), (a + 1, tipi, a + 2)]
    return verts, faces


# --------------------------------------------------------------------------- visibility
def descendants(ob):
    out = [ob]
    for ch in ob.children:
        out += descendants(ch)
    return out


def set_visible(ob, visible):
    for o in descendants(ob):
        o.hide_render = not visible
        o.hide_viewport = not visible


def finalize_hidden():
    # evaluate matrix_world of every object first: objects disabled in the viewport are
    # skipped by the depsgraph and would otherwise export with a stale identity matrix
    bpy.context.view_layer.update()
    for name in HIDDEN_ROOTS:
        ob = bpy.data.objects[name]
        ob["hidden"] = True
        set_visible(ob, False)


# --------------------------------------------------------------------------- checks
def report_and_check():
    total = 0
    rows = []
    for ob in bpy.data.objects:
        if ob.type == "MESH":
            me = ob.data
            me.calc_loop_triangles()
            n = len(me.loop_triangles)
            total += n
            rows.append((n, ob.name))
    rows.sort(reverse=True)
    print("[panda] triangles per object:")
    for n, name in rows:
        print(f"    {name:22s} {n:6d}")
    print(f"[panda] TOTAL triangles: {total}")
    for ob in bpy.data.objects:
        assert "." not in ob.name, ob.name
        assert tuple(ob.rotation_euler) == (0.0, 0.0, 0.0), ob.name
        assert tuple(ob.scale) == (1.0, 1.0, 1.0), ob.name
    return total


def export_glb(path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    roots = sorted(o.name for o in bpy.data.objects if o.parent is None)
    assert roots == ["Panda", "Props"], roots
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", export_yup=True, export_extras=True,
        export_apply=False, export_cameras=False, export_lights=False, use_selection=False,
        use_visible=False, use_renderable=False, export_animations=False,
        export_materials="EXPORT", export_texcoords=True, export_normals=True)
    print(f"[panda] exported {path}")


# --------------------------------------------------------------------------- rendering
def look_at(ob, target):
    d = V(target) - ob.location
    ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def setup_render(samples, res):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    try:
        sc.cycles.use_denoising = True
        sc.cycles.denoiser = "OPENIMAGEDENOISE"
    except (TypeError, AttributeError) as e:
        print("[panda] denoiser:", e)
    sc.cycles.max_bounces = 6
    sc.cycles.diffuse_bounces = 3
    sc.cycles.glossy_bounces = 3
    sc.cycles.transparent_max_bounces = 8
    sc.render.film_transparent = True
    sc.render.resolution_x = sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    sc.render.image_settings.color_depth = "8"
    try:
        sc.view_settings.view_transform = "Standard"
        sc.view_settings.look = "None"
    except TypeError as e:
        print("[panda] view transform:", e)
    sc.view_settings.exposure = 0.0
    sc.view_settings.gamma = 1.0

    world = sc.world or bpy.data.worlds.new("World")
    sc.world = world
    try:
        world.use_nodes = True
    except Exception:
        pass
    bg = next((n for n in world.node_tree.nodes if n.type == "BACKGROUND"), None)
    if bg is None:
        bg = world.node_tree.nodes.new("ShaderNodeBackground")
        out = next((n for n in world.node_tree.nodes if n.type == "OUTPUT_WORLD"), None) or \
            world.node_tree.nodes.new("ShaderNodeOutputWorld")
        world.node_tree.links.new(bg.outputs[0], out.inputs[0])
    bg.inputs[0].default_value = (0.82, 0.86, 1.0, 1.0)
    bg.inputs[1].default_value = 0.22

    def area(name, loc, energy, size, color=(1, 1, 1)):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        ld.size = size
        ld.color = color
        ob = link(bpy.data.objects.new(name, ld))
        ob.location = loc
        look_at(ob, (0, 0, 0.5))
        return ob
    rig = [area("Key", (-2.4, -3.0, 3.0), 130, 2.6, (1.0, 0.97, 0.93)),
           area("Fill", (3.0, -2.4, 1.3), 45, 3.2, (0.92, 0.95, 1.0)),
           area("Rim", (0.9, 3.0, 2.8), 110, 2.2, (1.0, 1.0, 1.0))]
    me = bpy.data.meshes.new("ShadowCatcher")
    s = 4.0
    me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
    catcher = link(bpy.data.objects.new("ShadowCatcher", me))
    catcher.is_shadow_catcher = True
    cam_d = bpy.data.cameras.new("Cam")
    cam = link(bpy.data.objects.new("Cam", cam_d))
    sc.camera = cam
    return cam, catcher, rig


def render_to(path):
    sc = bpy.context.scene
    sc.render.filepath = path
    t = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"[panda] rendered {path} ({time.time() - t:.1f}s)")


def place_cam(cam, azim_deg, elev_deg, dist, target, lens):
    a, e = math.radians(azim_deg), math.radians(elev_deg)
    cam.data.type = "PERSP"
    cam.data.lens = lens
    cam.data.clip_start = 0.1
    cam.data.clip_end = 50
    cam.location = V(target) + dist * V((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e),
                                         math.sin(e)))
    look_at(cam, target)


def render_all(args):
    cam, catcher, _rig = setup_render(args.samples, args.res)
    tgt = V((0.0, 0.0, 0.50))
    if args.previews:
        d = os.path.abspath(args.previews)
        os.makedirs(d, exist_ok=True)
        place_cam(cam, 0, 4, 6.0, tgt, 150)
        render_to(os.path.join(d, "preview_front.png"))
        place_cam(cam, 35, 10, 6.0, V((0.0, 0.0, 0.48)), 150)
        render_to(os.path.join(d, "preview_34.png"))
    if args.debug:
        dd = os.path.abspath(args.debug)
        os.makedirs(dd, exist_ok=True)
        place_cam(cam, 90, 4, 6.0, tgt, 150)
        render_to(os.path.join(dd, "debug_side.png"))
        place_cam(cam, 150, 15, 6.0, tgt, 150)
        render_to(os.path.join(dd, "debug_back.png"))
        place_cam(cam, -30, 50, 6.0, V((0, 0, 0.55)), 150)
        render_to(os.path.join(dd, "debug_top.png"))
        # pose test: rotate pivots, then restore
        objs = bpy.data.objects
        saved = {n: tuple(objs[n].rotation_euler) for n in
                 ("Head", "Arm_R", "Arm_L", "Ear_L", "Ear_R", "Leg_L")}
        objs["Head"].rotation_euler = (math.radians(-12), math.radians(28), math.radians(20))
        objs["Arm_R"].rotation_euler = (math.radians(-70), math.radians(-60), 0)
        objs["Arm_L"].rotation_euler = (math.radians(40), 0, 0)
        objs["Ear_L"].rotation_euler = (math.radians(-25), 0, 0)
        objs["Ear_R"].rotation_euler = (0, math.radians(25), 0)
        objs["Leg_L"].rotation_euler = (math.radians(30), 0, 0)
        place_cam(cam, 25, 8, 6.0, tgt, 150)
        render_to(os.path.join(dd, "debug_pose.png"))
        for n, r in saved.items():
            objs[n].rotation_euler = r
    if args.previews:
        # props preview: closed eyes, night cap, sign held in the right paw
        objs = bpy.data.objects
        set_visible(objs["Eyes_Open"], False)
        set_visible(objs["Eyes_Closed"], True)
        set_visible(objs["NightCap"], True)
        sign = objs["Sign"]
        sign.parent = objs["Hand_R_Socket"]
        sign.matrix_parent_inverse = Matrix.Identity(4)
        sign.location = (0, 0, 0)
        set_visible(sign, True)
        place_cam(cam, 18, 6, 6.0, V((0.0, 0.0, 0.55)), 140)
        render_to(os.path.join(os.path.abspath(args.previews), "preview_props.png"))
        if args.debug:
            set_visible(sign, False)
            bam = objs["Bamboo"]
            bam.parent = objs["Hand_R_Socket"]
            bam.matrix_parent_inverse = Matrix.Identity(4)
            bam.location = (0, 0, 0)
            set_visible(bam, True)
            set_visible(objs["Laptop"], True)
            set_visible(objs["NightCap"], False)
            set_visible(objs["Eyes_Closed"], False)
            set_visible(objs["Eyes_Happy"], True)
            set_visible(objs["Mouth_Open"], True)
            set_visible(objs["Mouth_Smile"], False)
            place_cam(cam, -25, 8, 6.0, V((0.0, -0.05, 0.52)), 140)
            render_to(os.path.join(os.path.abspath(args.debug), "debug_props2.png"))
            set_visible(objs["Eyes_Happy"], False)
            set_visible(objs["Eyes_Dizzy"], True)
            set_visible(bam, False)
            set_visible(objs["Laptop"], False)
            set_visible(objs["Mouth_Open"], False)
            set_visible(objs["Mouth_Smile"], True)
            place_cam(cam, 0, 4, 6.0, V((0, 0, 0.66)), 300)
            render_to(os.path.join(os.path.abspath(args.debug), "debug_dizzy.png"))
            set_visible(objs["Eyes_Dizzy"], False)
        # restore defaults for the icons
        sign.parent = objs["Props"]
        sign.location = (0, 0, 0)
        set_visible(sign, False)
        set_visible(objs["NightCap"], False)
        set_visible(objs["Eyes_Closed"], False)
        set_visible(objs["Eyes_Open"], True)
    if args.icons:
        render_icons(args, cam, catcher)


# icon post-process (numpy): crop, outline by alpha dilation, area downsample
ICON_SPECS = (
    # file, px, framing (ortho units), dark line px, light rim px
    ("icon-512.png", 512, 0.74, 5.0, 0.0),
    ("icon-256.png", 256, 0.74, 3.0, 0.0),
    ("icon-64.png", 64, 0.76, 1.4, 1.3),
    ("tray-32.png", 32, 0.78, 1.15, 1.15),
    ("tray-22.png", 22, 0.80, 1.0, 1.0),
)
ICON_MASTER_SCALE = 0.84
ICON_MASTER_PX = 768


def _np_load_rgba(path):
    import numpy as np
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    arr = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    bpy.data.images.remove(img)
    return arr.reshape(h, w, 4)[::-1].copy()          # top row first


def _np_save_rgba(arr, path):
    import numpy as np
    h, w = arr.shape[:2]
    img = bpy.data.images.new(os.path.basename(path), w, h, alpha=True)
    img.alpha_mode = "STRAIGHT"
    img.pixels.foreach_set(np.ascontiguousarray(arr[::-1]).ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def _area_matrix(n_in, n_out):
    import numpy as np
    W = np.zeros((n_out, n_in), np.float32)
    sc = n_in / n_out
    for o in range(n_out):
        a, b = o * sc, (o + 1) * sc
        for i in range(int(math.floor(a)), min(int(math.ceil(b)), n_in)):
            W[o, i] = min(b, i + 1) - max(a, i)
    return W / W.sum(axis=1, keepdims=True)


def _resize_premul(pm, n):
    import numpy as np
    Wy = _area_matrix(pm.shape[0], n)
    Wx = _area_matrix(pm.shape[1], n)
    return np.einsum("oi,ijc->ojc", Wy, np.einsum("pj,ijc->ipc", Wx, pm))


def _dilate(a, r):
    import numpy as np
    if r <= 0:
        return np.zeros_like(a)
    R = int(math.ceil(r + 0.5))
    pad = np.pad(a, R)
    h, w = a.shape
    out = np.zeros_like(a)
    for dy in range(-R, R + 1):
        for dx in range(-R, R + 1):
            wgt = min(1.0, r + 0.5 - math.hypot(dx, dy))
            if wgt > 0:
                out = np.maximum(out, wgt * pad[R + dy:R + dy + h, R + dx:R + dx + w])
    return out


def make_icon(master, size, framing, dark_px, rim_px, path):
    import numpy as np
    H = master.shape[0]
    crop = int(round(H * framing / ICON_MASTER_SCALE))
    o = (H - crop) // 2
    pm = master[o:o + crop, o:o + crop].copy()
    pm[..., :3] *= pm[..., 3:4]                                  # premultiply
    work = min(crop, size * 4)
    if work < crop:
        pm = _resize_premul(pm, work)
    k = work / size                                              # work px per output px
    a = pm[..., 3]
    dark_a = _dilate(a, dark_px * k)
    rim_a = _dilate(a, (dark_px + rim_px) * k) if rim_px > 0 else np.zeros_like(a)
    dark_c = np.array(hex_linear("#232227")[:3]) ** (1 / 2.2)     # display-encoded
    rim_c = np.array([0.985, 0.98, 0.97])
    under = dark_c * dark_a[..., None] + (1 - dark_a[..., None]) * rim_c * rim_a[..., None]
    under_a = dark_a + (1 - dark_a) * rim_a
    out = np.empty_like(pm)
    out[..., :3] = pm[..., :3] + (1 - a[..., None]) * under
    out[..., 3] = a + (1 - a) * under_a
    out = _resize_premul(out, size)
    al = out[..., 3:4]
    out[..., :3] = np.where(al > 1e-5, out[..., :3] / np.maximum(al, 1e-5), 0.0)
    _np_save_rgba(np.clip(out, 0.0, 1.0), path)
    print(f"[panda] icon {path}")


def render_icons(args, cam, catcher):
    """Head close-up master render, then all icon sizes from it."""
    sc = bpy.context.scene
    objs = bpy.data.objects
    d = os.path.abspath(args.icons)
    os.makedirs(d, exist_ok=True)
    catcher.hide_render = True
    head_family = set(o.name for o in descendants(objs["Head"]))
    for ob in objs:
        if ob.type == "MESH" and ob.name not in head_family:
            ob.hide_render = True
    # flatter, brighter light for small graphics
    objs["Fill"].data.energy = 55
    objs["Key"].data.energy = 85
    front = bpy.data.lights.new("IconFront", "AREA")
    front.energy = 45
    front.size = 3.0
    fob = link(bpy.data.objects.new("IconFront", front))
    fob.location = (0.0, -4.0, 0.55)
    look_at(fob, (0, 0, 0.7))
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = ICON_MASTER_SCALE
    cam.location = V((0.0, -5.0, 0.705))
    look_at(cam, V((0.0, 0.0, 0.705)))
    sc.render.resolution_x = sc.render.resolution_y = ICON_MASTER_PX
    sc.cycles.samples = max(96, args.samples)
    sc.cycles.use_denoising = True
    master_path = os.path.join(d, "_icon_master_tmp.png")
    render_to(master_path)
    master = _np_load_rgba(master_path)
    os.remove(master_path)
    for name, size, framing, dark_px, rim_px in ICON_SPECS:
        make_icon(master, size, framing, dark_px, rim_px, os.path.join(d, name))


# --------------------------------------------------------------------------- main
def main():
    args = parse_args()
    t0 = time.time()
    reset_scene()
    make_materials()
    build_panda()
    build_props()
    finalize_hidden()
    report_and_check()
    export_glb(os.path.abspath(args.out))
    if args.previews or args.icons or args.debug:
        render_all(args)
    print(f"[panda] done in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
