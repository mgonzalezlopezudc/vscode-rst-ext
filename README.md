# RST Live Preview

Open a saved `.rst` or `.rest` file in a trusted VS Code workspace. Click the preview icon in the editor title bar or use a shortcut.

| Command | Linux and Windows | macOS |
| --- | --- | --- |
| RST: Open Preview to the Side | Ctrl+K V | Cmd+K V |
| RST: Open Preview | Ctrl+Shift+V | Cmd+Shift+V |

The panel stays on the chosen file. Edits trigger a render after a 300 ms pause. The editor and preview scroll independently. Run **RST: Refresh Preview** to rebuild after changing a dependency on disk.

Inline `:math:` roles and `.. math::` blocks render offline with KaTeX. Unsupported expressions remain visible as TeX. Hover over the dotted underline for the error. Project-specific MathJax macros are not loaded.

## Renderers

- **Docutils** renders standalone documents. Raw HTML and file insertion directives such as `include` are disabled.
- **Sphinx** loads the nearest `conf.py` from the document directory up to the workspace folder. This runs project code, including configured extensions. Only use it with projects you trust. The initial build can take time on large projects. Subsequent builds reuse a temporary cache until you close the panel. Only the previewed document uses unsaved edits. Other files are read from disk.

The preview uses VS Code colors and shows the document body. It omits Sphinx theme navigation and JavaScript. Local images, fragment links and external web links are supported. Remote images and navigation between local pages are disabled. Renderer messages appear above the document. If rendering fails, the last successful preview remains visible below the error.

## Python setup

Use an interpreter with Docutils for standalone rendering and Sphinx plus any project dependencies for Sphinx rendering. Set **RST Preview › Python Path** (`rstPreview.pythonPath`) to that interpreter. The default checks `~/.local/share/vscode-rst-preview/venv/bin/python` first, then uses `python3` on Unix or `python` on Windows.

To create the default environment on Linux with uv, run

```sh
uv venv ~/.local/share/vscode-rst-preview/venv
uv pip install --python ~/.local/share/vscode-rst-preview/venv/bin/python sphinx
```

Set `rstPreview.renderer` to `docutils` or `sphinx` to override automatic selection. Set `rstPreview.sphinxSource` to the directory containing both the Sphinx sources and `conf.py` if detection fails. Relative settings paths resolve from the workspace folder.

## Development

Use Node.js 22 or later. Activate a Python environment with Sphinx and Docutils, then run `npm ci`, `npm test` and `npm run package`. Install the resulting VSIX using **Extensions: Install from VSIX**. Tested with Python 3.14, Docutils 0.23.1 and Sphinx 9.2.0.

The VSIX includes DOMPurify, KaTeX, the KaTeX fonts and their licenses.

## Containerized Sphinx projects on Linux

For projects with a dedicated documentation image, create `~/.config/rst-live-preview/projects.json` on the extension host. Each key is an absolute Sphinx source directory. The following example previews INET manuals with the locally installed Podman image.

```json
{
  "/home/example/workspace/inet/doc/src": {
    "directories": ["users-guide", "developers-guide", "migration-guide"],
    "image": "ghcr.io/omnetpp/doc-builder:v1",
    "environment": {
      "INETSITE_MODE": "version",
      "INETSITE_VERSION": "dev",
      "INETSITE_PARTS": "users-guide,developers-guide,migration-guide",
      "INETSITE_FETCH_FONTS": "0"
    },
    "overrides": {
      "root_doc": "users-guide/index",
      "include_patterns": ["users-guide/**", "developers-guide/**", "migration-guide/**"]
    }
  }
}
```

The optional `directories` list matches immediate subdirectories and their descendants. A configured `rstPreview.pythonPath` or Docutils mode bypasses container profiles. The image must already be present and provide Python 3 and the project's Sphinx dependencies. Podman runs without networking, mounts the source as a disposable overlay and shares the panel's temporary build cache. Only the source directory is available from the project. Use **RST: Refresh Preview** after changing the profile.

The INET example selects the User's Guide as the root because the full website build generates its own index. Sphinx can warn about unlinked manuals and an incomplete search index during a partial preview.
