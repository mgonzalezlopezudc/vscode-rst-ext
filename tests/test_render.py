import shutil
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class RendererTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "index.rst"
        self.path.write_text("Saved version\n", encoding="utf8")

    def render(self, text, sphinx=False, overrides=None):
        request = dict(path=str(self.path), text=text)
        if sphinx:
            request.update(overrides=overrides or {}, source=str(self.root), cache=str(self.root.parent / (self.root.name + "-cache")))
            self.addCleanup(shutil.rmtree, request["cache"], True)
        result = subprocess.run(
            [sys.executable, "-I", "-X", "utf8", str(Path(__file__).resolve().parents[1] / "render.py")],
            input=json.dumps(request), text=True, capture_output=True, check=True)
        page = json.loads(result.stdout)
        self.assertNotIn("error", page)
        self.assertEqual(self.path.read_text(), "Saved version\n")
        return page

    def test_docutils(self):
        page = self.render("Título\n======\n\n**bold**\n\n.. image:: local.png")
        self.assertIn("Título", page["html"])
        self.assertIn("<strong>bold</strong>", page["html"])
        self.assertIn('src="local.png"', page["html"])
        self.assertEqual(page["base"], str(self.root))

    def test_math_markup(self):
        (self.root / "conf.py").write_text("project = 'Math'\n")
        text = r"""Inline :math:`x_1` and literal ``\(x\)``.

.. math::

   x = \frac{1}{2}
"""
        standalone = self.render(text)["html"]
        self.assertIn('<tt class="math">x_1</tt>', standalone)
        self.assertIn('<pre class="math">', standalone)
        self.assertIn(r'x = \frac{1}{2}', standalone)
        sphinx = self.render(text, True)["html"]
        self.assertIn(r'\(x_1\)', sphinx)
        self.assertIn(r'x = \frac{1}{2}', sphinx)
        self.assertIn(r'\[', sphinx)

    def test_disabled_directives(self):
        page = self.render(".. include:: index.rst\n\n.. raw:: html\n\n   <script>alert()</script>")
        self.assertNotIn("<script>", page["html"])
        self.assertNotIn("Saved version", page["html"])
        self.assertIn("disabled", page["warnings"])

    def test_nested_manual_without_generated_root(self):
        (self.root / "conf.py").write_text("project = 'Manuals'\n")
        self.path.unlink()
        guide = self.root / "users-guide"
        guide.mkdir()
        self.path = guide / "index.rst"
        self.path.write_text("Saved version\n")
        (guide / "intro.rst").write_text("Introduction\n============\n")
        page = self.render("Guide\n=====\n\nRelease: |release|\n\n.. toctree::\n\n   intro",
                           True, {"root_doc": "users-guide/index", "release": "dev",
                                  "include_patterns": ["users-guide/**"]})
        self.assertIn("Release: dev", page["html"])
        self.assertIn('href="intro.html"', page["html"])

    def test_sphinx_unsaved_edits(self):
        (self.root / "conf.py").write_text("""
project = 'Example'
from docutils import nodes
from docutils.parsers.rst import Directive
class Sample(Directive):
    def run(self):
        return [nodes.paragraph(text='custom output')]
def setup(app):
    app.add_directive('sample', Sample)
""")
        (self.root / "other.rst").write_text("Other\n=====\n")
        for version in ("First", "Second"):
            page = self.render(f"Title\n=====\n\n.. sample::\n\n:doc:`other` {version}", True)
            self.assertIn("custom output", page["html"])
            self.assertIn('href="other.html"', page["html"])
            self.assertIn(version, page["html"])
            self.assertNotIn("Saved version", page["html"])
