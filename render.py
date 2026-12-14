"""Render one in-memory editor snapshot. Reserve stdout for the JSON response."""
import contextlib
import io
import json
from pathlib import Path
import sys
import traceback


def standalone(path, text, warnings):
    from docutils.core import publish_parts

    parts = publish_parts(
        source=text, source_path=str(path), writer_name="html5",
        settings_overrides={
            "_disable_config": True, "warning_stream": warnings,
            "raw_enabled": False, "file_insertion_enabled": False,
            "embed_stylesheet": False, "stylesheet_path": None,
            "math_output": "LaTeX", "syntax_highlight": "short", "halt_level": 5,
        },
    )
    return parts["html_body"], path.parent


def sphinx_page(path, text, warnings, source, cache, overrides):
    from sphinx.application import Sphinx
    from sphinx.util.console import nocolor

    nocolor()

    output = cache / "html"
    app = Sphinx(str(source), str(source), str(output), str(cache / "trees"),
                 "html", confoverrides=overrides, status=None, warning=warnings, parallel=1)
    name = app.env.path2doc(str(path))
    if not name or not path.is_file():
        raise ValueError(f"Save the document inside the Sphinx source directory {source} first.")

    def inject(app, docname, content):
        if docname == name:
            content[0] = text

    bodies = {}

    def capture(app, pagename, template, context, doctree):
        if pagename == name:
            bodies[name] = context["body"]

    # Unsaved edits do not change the on-disk timestamp.
    app.connect("env-get-outdated", lambda app, env, added, changed, removed:
                [name] if name in env.found_docs else [])
    app.connect("source-read", inject, priority=0)
    app.connect("html-page-context", capture, priority=999)
    app.build(filenames=[str(path)])
    if name not in bodies:
        raise ValueError(f"Sphinx did not render {path.name}. Check source_suffix and exclude_patterns.")
    return bodies[name], (output / name).parent


def main():
    request = json.load(sys.stdin)
    path = Path(request["path"])
    warnings = io.StringIO()
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            if request.get("source"):
                html, base = sphinx_page(path, request["text"], warnings,
                                         Path(request["source"]), Path(request["cache"]),
                                         request.get("overrides", {}))
            else:
                html, base = standalone(path, request["text"], warnings)
        result = dict(html=html, base=str(base))
    except ModuleNotFoundError as exc:
        result = dict(error=f"{exc}. Set rstPreview.pythonPath to a Python environment "
                            f"with the required packages. Currently using {sys.executable}.")
    except Exception:
        result = dict(error=traceback.format_exc())
    result["warnings"] = warnings.getvalue()
    print(json.dumps(result))


if __name__ == "__main__":
    main()
