"""Read a standalone STEP solid with Open CASCADE. Distances in mm.

The tessellation is just a preview. Measurements and hidden-line projections
come from the original transferred B-rep. Run in a resource-limited worker.
"""
from collections import defaultdict
from io import BytesIO
import math
from pathlib import Path

from OCP.Bnd import Bnd_Box
from OCP.BRep import BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Curve, BRepAdaptor_Surface
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepClass import BRepClass_FaceClassifier
from OCP.BRepGProp import BRepGProp
from OCP.BRepLib import BRepLib
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.GCPnts import GCPnts_QuasiUniformDeflection
from OCP.GeomAbs import GeomAbs_Circle, GeomAbs_Cylinder, GeomAbs_Plane
from OCP.GProp import GProp_GProps
from OCP.HLRAlgo import HLRAlgo_Projector
from OCP.HLRBRep import HLRBRep_Algo, HLRBRep_HLRToShape
from OCP.IFSelect import IFSelect_RetDone
from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
from OCP.STEPControl import STEPControl_Reader
from OCP.TColStd import TColStd_SequenceOfAsciiString
from OCP.TopAbs import (TopAbs_COMPOUND, TopAbs_COMPSOLID, TopAbs_EDGE,
                        TopAbs_FACE, TopAbs_IN, TopAbs_REVERSED, TopAbs_SOLID)
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS, TopoDS_Iterator
from OCP.gp import gp_Ax2, gp_Dir, gp_Lin, gp_Pnt

MAX_BYTES = 4 * 1024 * 1024
EPS = 1e-6
LIMIT = "모델이 너무 복잡합니다. 나사산 등 세부 형상을 단순화해 주세요."
ONE_SOLID = "부품 하나만 솔리드로 내보낸 STEP 파일을 선택해 주세요."
INVALID = "유효한 닫힌 솔리드 형상을 확인할 수 없습니다."
NO_VIEW = "정투상선 생성에 실패했습니다. 형상 오류를 확인해 주세요."
DIRECTIONS = {
    # model-space view normal pointing toward observer, horizontal right
    "top": ((0, 0, 1), (1, 0, 0)),
    "front": ((0, -1, 0), (1, 0, 0)),
    "right": ((1, 0, 0), (0, 1, 0)),
    "iso": ((1, -1, 1), (1, 1, 0)),
}


class DrawingError(ValueError):
    """Safe end-user rejection of a drawing input."""


def _parts(shape, kind, limit):
    expl = TopExp_Explorer(shape, kind)
    result = []
    while expl.More():
        if len(result) >= limit:
            raise DrawingError(LIMIT)
        result.append(expl.Current())
        expl.Next()
    return result


def _solid(path):
    with Path(path).open("rb") as f:
        data = f.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES or data.count(b"#") > 300000:
        raise DrawingError("4 MiB 이하의 단순한 STEP 파일을 사용해 주세요.")
    data = data.removeprefix(b"\xef\xbb\xbf").strip()
    if (not data.startswith(b"ISO-10303-21;") or b"\0" in data or
            not data.endswith(b"END-ISO-10303-21;")):
        raise DrawingError("STEP 물리 파일 형식이 올바르지 않습니다.")
    reader = STEPControl_Reader()
    if reader.ReadStream("part.step", BytesIO(data)) != IFSelect_RetDone:
        raise DrawingError(INVALID)
    reader.SetSystemLengthUnit(1.0)
    if reader.Model().NbEntities() > 70000:
        raise DrawingError(LIMIT)
    units = [TColStd_SequenceOfAsciiString() for _ in range(3)]
    reader.FileUnits(*units)
    if units[0].Length() != 1:
        raise DrawingError("길이 단위가 없거나 혼합되어 있습니다. mm 단위로 내보내 주세요.")
    if (reader.NbRootsForTransfer() != 1 or reader.TransferRoots() != 1
            or reader.NbShapes() != 1):
        raise DrawingError(ONE_SOLID)
    shape = reader.OneShape()
    # Do not silently take one component or drop loose reference surfaces.
    for _ in range(32):
        if shape.IsNull():
            raise DrawingError(INVALID)
        if shape.ShapeType() == TopAbs_SOLID:
            break
        if shape.ShapeType() not in (TopAbs_COMPOUND, TopAbs_COMPSOLID):
            raise DrawingError(ONE_SOLID)
        children = TopoDS_Iterator(shape)
        if not children.More():
            raise DrawingError(INVALID)
        shape = children.Value()
        children.Next()
        if children.More():
            raise DrawingError(ONE_SOLID)
    else:
        raise DrawingError(LIMIT)
    faces = [TopoDS.Face_s(f) for f in _parts(shape, TopAbs_FACE, 350)]
    _parts(shape, TopAbs_EDGE, 1600)
    if not faces or not BRepCheck_Analyzer(shape).IsValid():
        raise DrawingError(INVALID)
    return shape, faces


def _bounds(shape):
    box = Bnd_Box()
    BRepBndLib.AddOptimal_s(shape, box, False, False)
    bounds = box.Get()
    if not all(math.isfinite(v) and abs(v) <= 1e7 for v in bounds):
        raise DrawingError(INVALID)
    return list(bounds[:3]), list(bounds[3:])


def _number(x):
    if not math.isfinite(x):
        raise DrawingError(INVALID)
    return round(x, 7) or 0


def _axis(direction):
    xyz = direction.Coord()
    i = max(range(3), key=lambda j: abs(xyz[j]))
    if all(abs(xyz[j]) < 1e-9 for j in range(3) if j != i):
        return i
    return None


def _mass(shape, volume=False):
    props = GProp_GProps()
    if volume:
        BRepGProp.VolumeProperties_s(shape, props, 1e-8)
    else:
        BRepGProp.SurfaceProperties_s(shape, props, 1e-8)
    return props.Mass(), props.CentreOfMass().Coord()


def _anchor(face, axis, centroid, poly):
    """Require a genuine face-interior point, even for rings and perforated faces."""
    lo, hi = _bounds(face)
    u, v = [i for i in range(3) if i != axis]

    def candidates():
        yield centroid
        for a, b in [(0.25, 0), (-0.25, 0), (0, 0.25), (0, -0.25)]:
            p = [(l + h) / 2 for l, h in zip(lo, hi)]
            p[u] += a * (hi[u] - lo[u])
            p[v] += b * (hi[v] - lo[v])
            yield p
        # Interior of large mesh triangles as seeds only. Confirm every
        # candidate against the actual trimmed face, not its bounding box.
        verts, indices = poly
        triangles = []
        for j in range(0, len(indices), 3):
            pts = [verts[3*k:3*k+3] for k in indices[j:j+3]]
            a, b, c = pts
            area2 = abs((b[u]-a[u])*(c[v]-a[v]) - (c[u]-a[u])*(b[v]-a[v]))
            triangles.append((area2, [sum(d) / 3 for d in zip(*pts)]))
        for _, point in sorted(triangles, reverse=True)[:32]:
            yield point

    for candidate in candidates():
        p = [_number(x) for x in candidate]
        p[axis] = _number(centroid[axis])
        if BRepClass_FaceClassifier(face, gp_Pnt(*p), EPS, True).State() == TopAbs_IN:
            return p
    return None


def _mesh(shape, faces, span):
    mesher = BRepMesh_IncrementalMesh(shape, max(0.0001, span / 1800), False, 0.18, False)
    if not mesher.IsDone():
        raise DrawingError(INVALID)
    result, remaining = [], 35000
    for face in faces:
        loc = TopLoc_Location()
        poly = BRep_Tool.Triangulation_s(face, loc)
        if not poly or poly.NbTriangles() == 0:
            raise DrawingError(INVALID)
        remaining -= poly.NbNodes()
        if remaining < 0 or poly.NbTriangles() > 70000:
            raise DrawingError(LIMIT)
        transform = loc.Transformation()
        points = [x for i in range(1, poly.NbNodes()+1)
                  for x in poly.Node(i).Transformed(transform).Coord()]
        order = (1, 3, 2) if face.Orientation() == TopAbs_REVERSED else (1, 2, 3)
        indices = [t.Value(i)-1 for t in poly.Triangles() for i in order]
        result.append((points, indices))
    return result


def _group_mesh(polys, ids):
    groups = {}
    for i, (points, indices) in enumerate(polys):
        label = ids.get(i, f"P{i+1}")
        group = groups.setdefault(label, dict(id=label, vertices=[], triangles=[]))
        base = len(group["vertices"]) // 3
        group["vertices"].extend(_number(p) for p in points)
        group["triangles"].extend(j+base for j in indices)
    return list(groups.values())


def _opening(intersector, axis, center, radius, start, stop, lo, hi):
    """Probe the centre and off-axis rays. Never infer a tap or the drill tip.

    A clear centre line alone would misclassify a counterbore as through.
    Only an unobstructed opening at the model limit or a terminal flat cap
    at the exact barrel end is considered unambiguous.
    """
    transverse = [i for i in range(3) if i != axis]
    direction = gp_Dir(*(int(i == axis) for i in range(3)))
    status = {-1: set(), 1: set()}
    for dx, dy in [(0, 0), (-.85, 0), (.85, 0), (0, -.85), (0, .85)]:
        origin = list(center)
        origin[transverse[0]] += dx * radius
        origin[transverse[1]] += dy * radius
        ray = gp_Lin(gp_Pnt(*origin), direction)
        intersector.Perform(ray, lo[axis]-origin[axis]-1, hi[axis]-origin[axis]+1)
        if not intersector.IsDone():
            return None, 0
        for side, end in [(-1, start), (1, stop)]:
            hits = [(side*intersector.WParameter(j), j)
                    for j in range(1, intersector.NbPnt()+1)
                    if side*intersector.WParameter(j) >= 0]
            if not hits:
                status[side].add("open")
            else:
                dist, j = min(hits)
                surf = BRepAdaptor_Surface(intersector.Face(j))
                is_end = (abs(origin[axis]+side*dist-end) <= EPS
                          and surf.GetType() == GeomAbs_Plane
                          and _axis(surf.Plane().Axis().Direction()) == axis)
                status[side].add("cap" if is_end else "step")
    openings = [s for s in (-1, 1) if status[s] == {"open"}]
    if len(openings) == 2:
        if abs(start-lo[axis]) <= EPS and abs(stop-hi[axis]) <= EPS:
            return True, 0
        return None, 0
    if len(openings) == 1:
        s = openings[0]
        return (False if status[-s] == {"cap"} else None), s
    return None, 0


def _features(shape, faces, polys, lo, hi):
    planes, cylinders = [], defaultdict(list)
    warnings = []
    partial = False
    for i, face in enumerate(faces):
        surf = BRepAdaptor_Surface(face)
        flip = face.Orientation() == TopAbs_REVERSED
        if surf.GetType() == GeomAbs_Plane:
            plane = surf.Plane()
            normal = plane.Axis().Direction()
            axis = _axis(normal)
            if axis is None:
                continue
            side = 1 if normal.Coord()[axis] > 0 else -1
            if flip == plane.Direct():
                side *= -1
            at = (hi if side == 1 else lo)[axis]
            if abs(at - plane.Location().Coord()[axis]) > EPS:
                continue
            area, centroid = _mass(face)
            anchor = _anchor(face, axis, centroid, polys[i])
            if anchor and area > EPS:
                planes.append((i, dict(axis=axis, side=side, at=anchor[axis],
                                       area=_number(area), center=anchor)))
        elif surf.GetType() == GeomAbs_Cylinder:
            cyl = surf.Cylinder()
            # Material outside the barrel identifies a bore. Material inside
            # identifies an external seat. Never merge the two surface senses.
            external = flip != cyl.Direct()
            axis = _axis(cyl.Axis().Direction())
            if axis is None:
                partial = True
                continue
            start, stop = sorted(surf.Value(surf.FirstUParameter(), v).Coord()[axis]
                                 for v in [surf.FirstVParameter(), surf.LastVParameter()])
            c = list(cyl.Location().Coord())
            c[axis] = (start + stop) * .5
            key = (external, axis, tuple(_number(x) for x in c), _number(cyl.Radius()),
                   _number(start), _number(stop))
            cylinders[key].append(i)

    planes.sort(key=lambda item: (item[1]["axis"], item[1]["side"], -item[1]["area"]))
    ids = {}
    for n, (i, p) in enumerate(planes, 1):
        p["id"] = ids[i] = f"F{n}"
    holes, shafts = [], []
    rays = IntCurvesFace_ShapeIntersector()
    rays.Load(shape, EPS)
    for (external, axis, c, r, a, b), group in cylinders.items():
        # STEP often splits a bore into two semi-cylinders. Combine only
        # coaxial faces with identical radius and axial coverage. Open slots,
        # interrupted threads and fillets cannot pass the full-area test.
        full = 2 * math.pi * r * (b - a)
        area = sum(_mass(faces[i])[0] for i in group)
        if min(r, b-a) <= EPS or not math.isclose(area, full, rel_tol=2e-6, abs_tol=1e-9):
            partial = True
            continue
        if external:
            shafts.append((group, dict(axis=axis, center=list(c), diameter=_number(2*r),
                                       depth=_number(b-a))))
            continue
        thru, entry = _opening(rays, axis, c, r, a, b, lo, hi)
        holes.append((group, dict(axis=axis, center=list(c), diameter=_number(2*r),
                                  depth=_number(b-a), through=thru, entry=entry)))
    holes.sort(key=lambda item: (item[1]["axis"], item[1]["center"][1],
                                item[1]["center"][0], -item[1]["diameter"], item[1]["center"][2]))
    for n, (group, hole) in enumerate(holes, 1):
        hole["id"] = f"H{n}"
        for i in group:
            ids[i] = hole["id"]
    # Keep stepped seats in order along their axis, independently of STEP face order.
    shafts.sort(key=lambda item: (item[1]["axis"], item[1]["center"][item[1]["axis"]],
                                  *item[1]["center"], -item[1]["diameter"]))
    for n, (group, shaft) in enumerate(shafts, 1):
        shaft["id"] = f"S{n}"
        for i in group:
            ids[i] = shaft["id"]
    if partial:
        warnings.append("기울어진 축이나 부분 원통면은 홀·외경 목록에서 제외했습니다. 형상을 직접 확인하세요.")
    if any(h["through"] is None for _, h in holes):
        warnings.append("단차·입구·바닥 형상을 확인하세요. 깊이는 원통 구간만 측정했습니다.")
    return ([p for _, p in planes], [h for _, h in holes],
            [s for _, s in shafts], ids, warnings)


def _edge_paths(compounds, tolerance, seen, budget):
    paths = []
    for compound in compounds:
        if compound.IsNull():
            continue
        # HLR output may only carry p-curves. Build a 3D curve before adapting.
        if not BRepLib.BuildCurves3d_s(compound, EPS):
            raise DrawingError(NO_VIEW)
        for raw in _parts(compound, TopAbs_EDGE, 6000):
            edge = TopoDS.Edge_s(raw)
            if BRep_Tool.Degenerated_s(edge):
                continue
            curve = BRepAdaptor_Curve(edge)
            start, stop = curve.FirstParameter(), curve.LastParameter()
            sample = GCPnts_QuasiUniformDeflection(curve, tolerance, start, stop)
            if not sample.IsDone() or sample.NbPoints() < 2:
                raise DrawingError(NO_VIEW)
            if sample.NbPoints() > budget[0]:
                raise DrawingError(LIMIT)
            pts = [tuple(_number(x) for x in sample.Value(i).Coord()[:2])
                   for i in range(1, sample.NbPoints()+1)]
            if len(set(pts)) < 2:
                continue
            if curve.GetType() == GeomAbs_Circle and abs(stop-start-2*math.pi) < EPS:
                circle = curve.Circle()
                key = tuple(_number(x) for x in (*circle.Location().Coord()[:2], circle.Radius()))
            else:
                key = min(tuple(pts), tuple(reversed(pts)))
            budget[0] -= len(pts)
            if key not in seen:
                seen.add(key)
                paths.append([list(p) for p in pts])
    return paths


def _union(intervals):
    result = []
    for a, b in sorted(intervals):
        if result and a <= result[-1][1] + EPS:
            result[-1][1] = max(result[-1][1], b)
        else:
            result.append([a, b])
    return result


def _orthogonal_cleanup(visible, hidden):
    """A bore's rim viewed edge-on often coincides with an outline.

    Merge collinear horizontal/vertical segments and subtract coincident
    visible spans from hidden lines, retaining legitimate partial overlaps.
    """
    grouped = defaultdict(lambda: [[], []])
    paths = [[], []]
    for layer, entities in enumerate((visible, hidden)):
        for entity in entities:
            for fixed in (0, 1):
                k = entity[0][fixed]
                if all(abs(p[fixed]-k) < EPS for p in entity):
                    coords = [p[1-fixed] for p in entity]
                    grouped[fixed, k][layer].append((min(coords), max(coords)))
                    break
            else:
                paths[layer].append(entity)
    for (fixed, k), (solid, dashed) in grouped.items():
        def line(a, b):
            return [[k, a], [k, b]] if fixed == 0 else [[a, k], [b, k]]
        outlines = _union(solid)
        paths[0].extend(line(a, b) for a, b in outlines)
        for a, b in _union(dashed):
            for x, y in outlines:
                if x >= b:
                    break
                if x > a + EPS:
                    paths[1].append(line(a, x))
                a = max(a, y)
                if a >= b:
                    break
            if b > a + EPS:
                paths[1].append(line(a, b))
    return paths


def _view(shape, normal, right, tolerance, budget):
    frame = gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(*normal), gp_Dir(*right))
    hlr = HLRBRep_Algo()
    hlr.Add(shape)
    hlr.Projector(HLRAlgo_Projector(frame))
    hlr.Update()
    hlr.Hide()
    result = HLRBRep_HLRToShape(hlr)
    seen = set()
    visible = _edge_paths((result.VCompound(), result.OutLineVCompound(),
                           result.Rg1LineVCompound()), tolerance, seen, budget)
    if not visible:
        raise DrawingError(NO_VIEW)
    hidden = _edge_paths((result.HCompound(), result.OutLineHCompound()),
                         tolerance, seen, budget)
    visible, hidden = _orthogonal_cleanup(visible, hidden)
    return dict(visible=visible, hidden=hidden)


def analyze(path):
    """Return a JSON-compatible single-part analysis. Never write the source."""
    try:
        shape, faces = _solid(path)
        lo, hi = _bounds(shape)
        spans = [b - a for a, b in zip(lo, hi)]
        if min(spans) < .001 or max(spans) > 10000:
            raise DrawingError("부품 외곽 크기는 각 방향 0.001~10000 mm 범위여야 합니다.")
        volume, _ = _mass(shape, True)
        area, _ = _mass(shape)
        if not (_number(volume) > 0 and _number(area) > 0):
            raise DrawingError(INVALID)
        polys = _mesh(shape, faces, max(spans))
        planes, holes, shafts, ids, warnings = _features(shape, faces, polys, lo, hi)
        tolerance = max(.00001, min(.01, max(spans) / 8000))
        budget = [80000]
        views = {name: _view(shape, normal, right, tolerance, budget)
                 for name, (normal, right) in DIRECTIONS.items()}
        result = dict(min=list(map(_number, lo)), max=list(map(_number, hi)),
                      area=_number(area), volume=_number(volume), faces=planes,
                      holes=holes, shafts=shafts, warnings=warnings, views=views,
                      mesh=_group_mesh(polys, ids))
        if len(shafts) == 1:
            s = shafts[0]
            envelope = [s["depth"] if i == s["axis"] else s["diameter"] for i in range(3)]
            if all(abs(span-size) <= EPS and abs((a+b)/2-c) <= EPS
                   for span, size, a, b, c in zip(spans, envelope, lo, hi, s["center"])):
                result["round"] = {k: s[k] for k in ("axis", "center", "diameter")}
        return result
    except (RuntimeError, OverflowError) as exc:
        raise DrawingError(INVALID) from exc
