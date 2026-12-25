"""From the site root run python -m unittest discover -s tests/drawing."""
import hashlib
import json
import math
from pathlib import Path
import sys
import tempfile
import unittest

import cadquery as cq

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from lib.drawing.kernel import analyze, MAX_BYTES, _orthogonal_cleanup


def plate():
    return (cq.Workplane("XY").box(80, 50, 12, centered=False)
            .faces(">Z").workplane().pushPoints([(40, 25)]).hole(22)
            .faces(">Z").workplane()
            .pushPoints([(x, y) for y in (10, 40) for x in (10, 70)]).hole(6))


def model(part):
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "test.step"
        cq.exporters.export(part, str(path))
        digest = hashlib.sha256(path.read_bytes()).digest()
        analysis = analyze(path)
        assert digest == hashlib.sha256(path.read_bytes()).digest()
        return analysis


class KernelTests(unittest.TestCase):
    def test_example(self):
        data = analyze(ROOT / "drawing" / "example.step")
        self.assertEqual(data["min"], [0, 0, 0])
        self.assertEqual(data["max"], [80, 50, 12])
        self.assertEqual(data["shafts"], [])
        self.assertAlmostEqual(data["area"], 2*(80*50-157*math.pi) + 260*12 + 46*math.pi*12, 5)
        self.assertAlmostEqual(data["volume"], (80*50-157*math.pi)*12, 5)
        self.assertEqual(data["warnings"], [])
        self.assertEqual([h["diameter"] for h in data["holes"]], [6, 6, 22, 6, 6])
        self.assertTrue(all(h["through"] and h["depth"] == 12 for h in data["holes"]))
        self.assertEqual(data["holes"][2]["center"], [40, 25, 6])
        self.assertEqual(len(data["faces"]), 6)
        self.assertEqual([f["side"] for f in data["faces"]], [-1, 1]*3)
        for datum in data["faces"]:
            self.assertEqual(datum["center"][datum["axis"]], datum["at"])
            if datum["axis"] == 2:
                for hole in data["holes"]:
                    distance = math.dist(hole["center"][:2], datum["center"][:2])
                    self.assertGreater(distance, hole["diameter"]/2)
        for label, visible, hidden in [("top", 9, 0), ("front", 4, 6), ("right", 4, 6)]:
            self.assertEqual(len(data["views"][label]["visible"]), visible)
            self.assertEqual(len(data["views"][label]["hidden"]), hidden)
        self.assertGreater(len(data["views"]["iso"]["visible"]), 12)
        self.assertEqual({p["id"] for p in data["mesh"]}, {f["id"] for f in data["holes"] + data["faces"]})
        for part in data["mesh"]:
            self.assertGreaterEqual(min(part["triangles"]), 0)
            self.assertLess(max(part["triangles"]), len(part["vertices"])//3)
        self.assertEqual(data["holes"], model(plate())["holes"])
        json.dumps(data, allow_nan=False)

    def test_convert_cm_to_mm(self):
        sample = (ROOT / "drawing" / "example.step").read_bytes()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "centimetres.stp"
            path.write_bytes(sample.replace(b".MILLI.,.METRE.", b".CENTI.,.METRE."))
            result = analyze(path)
        self.assertEqual(result["max"], [800, 500, 120])
        self.assertEqual(result["holes"][2]["diameter"], 220)

    def test_offset_blind(self):
        part = (cq.Workplane("XY").box(30, 25, 12).faces(">Z")
                .workplane().hole(10, 4).translate((-100, 50, 1)))
        data = model(part)
        h, = data["holes"]
        self.assertFalse(h["through"])
        self.assertEqual(h["entry"], 1)
        self.assertEqual(h["depth"], 4)
        self.assertEqual(h["center"], [-100, 50, 5])
        self.assertEqual(data["min"], [-115, 37.5, -5])
        for label, axes in [("top",(0,1)), ("front",(0,2)), ("right",(1,2))]:
            pts = [p for line in data["views"][label]["visible"] for p in line]
            for i, axis in enumerate(axes):
                self.assertEqual(min(pt[i] for pt in pts), data["min"][axis])
                self.assertEqual(max(pt[i] for pt in pts), data["max"][axis])

    def test_side_bores(self):
        for axis, tag, side in [(0, "<X", -1), (1, ">Y", 1), (2, "<Z", -1)]:
            part = cq.Workplane("XY").box(45, 42, 21).faces(tag).workplane().hole(8, 10)
            h, = model(part)["holes"]
            self.assertEqual((h["axis"], h["entry"], h["depth"]), (axis, side, 10))
            self.assertIs(h["through"], False)

    def test_counterbore(self):
        part = (cq.Workplane("XY").box(35, 26, 12).faces(">Z")
                .workplane().cboreHole(6, 12, 3))
        data = model(part)
        outer, inner = data["holes"]
        self.assertEqual((outer["diameter"], outer["depth"]), (12, 3))
        self.assertEqual((inner["diameter"], inner["depth"]), (6, 9))
        self.assertIsNone(outer["through"])
        self.assertIsNone(inner["through"])
        self.assertIn("BORE_SEGMENT_ONLY", data["warnings"])

    def test_boss_is_not_a_hole(self):
        data = model(cq.Workplane("XY").circle(10).extrude(20))
        self.assertEqual(data["holes"], [])
        self.assertEqual({f["axis"] for f in data["faces"]}, {2})
        self.assertEqual(data["warnings"], [])

    def test_single_translated_shaft_each_axis(self):
        for plane, axis in (("XY", 2), ("YZ", 0), ("ZX", 1)):
            part = cq.Workplane(plane).circle(9).extrude(24).translate((-32, 22, 44))
            data = model(part)
            center = [-32, 22, 44]
            center[axis] += 12
            expected = dict(axis=axis, center=center, diameter=18)
            self.assertEqual(data["round"], expected)
            self.assertEqual(data["shafts"], [dict(**expected, depth=24, id="S1")])
            self.assertEqual(data["holes"], [])
            self.assertEqual([p["id"] for p in data["mesh"]].count("S1"), 1)
            self.assertEqual(data["max"][axis]-data["min"][axis], 24)

    def test_stepped_shaft_and_coaxial_bore(self):
        part = (cq.Workplane("XY").circle(15).extrude(12)
                .faces(">Z").workplane().circle(10).extrude(18)
                .faces(">Z").workplane().circle(6).extrude(16)
                .faces(">Z").workplane().hole(5))
        data = model(part)
        self.assertNotIn("round", data)
        self.assertEqual(data["shafts"], [
            dict(id="S1", axis=2, center=[0, 0, 6], diameter=30, depth=12),
            dict(id="S2", axis=2, center=[0, 0, 21], diameter=20, depth=18),
            dict(id="S3", axis=2, center=[0, 0, 38], diameter=12, depth=16),
        ])
        self.assertEqual(data["holes"], [dict(id="H1", axis=2, center=[0, 0, 23],
                                             diameter=5, depth=46, through=True, entry=0)])
        mesh = {p["id"]: p for p in data["mesh"]}
        self.assertEqual(len(mesh), len(data["mesh"]))
        for cylinder in data["shafts"]+data["holes"]:
            v = mesh[cylinder["id"]]["vertices"]
            self.assertEqual(min(v[2::3]), cylinder["center"][2]-cylinder["depth"]/2)
            self.assertEqual(max(v[2::3]), cylinder["center"][2]+cylinder["depth"]/2)
            for x, y in zip(v[::3], v[1::3]):
                self.assertAlmostEqual(2*math.hypot(x,y), cylinder["diameter"], 5)
        self.assertEqual(data["warnings"], [])

    def test_partial_tilted_interrupted_and_fillet_are_not_shafts(self):
        half = cq.Workplane("XY").circle(12).extrude(16)
        cuts = [
            half.cut(cq.Workplane("XY").box(40,40,40,centered=False).translate((0,-20,-2))),
            half.rotate((0,0,0),(0,1,0),30),
            half.faces(">Z").workplane().pushPoints([(12,0)]).hole(3),
            cq.Workplane("XY").box(40, 30, 10).edges("|Z").fillet(3)
        ]
        for part in cuts:
            data = model(part)
            self.assertEqual(data["shafts"], [])
            self.assertNotIn("round", data)
            self.assertFalse(any(p["id"].startswith("S") for p in data["mesh"]))

    def test_no_datum_faces_still_produces_four_projections(self):
        shape = (cq.Workplane("XY").box(46, 23, 11)
                 .rotate((0,0,0), (1,0,0), 17)
                 .rotate((0,0,0), (0,0,1), 28))
        data = model(shape)
        self.assertEqual(data["faces"], [])
        self.assertEqual(data["warnings"], [])
        for name in ["front", "top", "right", "iso"]:
            self.assertTrue(data["views"][name]["visible"])

    def test_tilt_skips_false_datums(self):
        part = (cq.Workplane("XY").box(30, 20, 10).faces(">Z")
                .workplane().hole(8).rotate((0,0,0), (1,0,0), 30))
        data = model(part)
        self.assertEqual({f["axis"] for f in data["faces"]}, {0})
        self.assertEqual(data["holes"], [])
        self.assertIn("OFF_AXIS_OR_PARTIAL_CYLINDER", data["warnings"])

    def test_ring_support_does_not_land_in_void(self):
        data = model(cq.Workplane("XY").circle(16).circle(12).extrude(15))
        self.assertEqual(len(data["faces"]), 2)
        for f in data["faces"]:
            r = math.hypot(*f["center"][:2])
            self.assertTrue(12 < r < 16)

    def test_partial_cylinder(self):
        part = (cq.Workplane("XY").box(30, 20, 10).faces(">Z")
                .workplane().pushPoints([(0, 10)]).hole(8))
        data = model(part)
        self.assertEqual(data["holes"], [])
        self.assertIn("OFF_AXIS_OR_PARTIAL_CYLINDER", data["warnings"])

    def test_reject_multi_solid(self):
        part = cq.Workplane("XY").pushPoints([(0,0), (60,20)]).box(20,20,20,combine=False)
        with self.assertRaises(ValueError):
            model(part)

    def test_reject_bad_and_huge(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "test.step"
            for payload in (b"not a STEP file", b"0"*(MAX_BYTES+1), b"ISO-10303-21;\0END-ISO-10303-21;"):
                path.write_bytes(payload)
                with self.assertRaises(ValueError):
                    analyze(path)

    def test_remove_hidden_overlaps(self):
        visible, hidden = _orthogonal_cleanup(
            [[[1, 4], [4, 4]], [[7, 4], [9, 4]]],
            [[[2, 4], [7, 4]], [[2, 4], [11, 4]]])
        self.assertEqual(hidden, [[[4, 4], [7, 4]], [[9, 4], [11, 4]]])


if __name__ == "__main__":
    unittest.main()
