const vscode = require('vscode');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');

// Profiles live outside the workspace. A project cannot select a container image.
function projectProfile(file, source) {
    const profiles = path.join(os.homedir(), '.config/rst-live-preview/projects.json');
    if (!fs.existsSync(profiles)) return;
    const entries = Object.entries(JSON.parse(fs.readFileSync(profiles, 'utf8')));
    for (const [root, profile] of entries.sort(([a], [b]) => b.length - a.length)) {
        if (!path.isAbsolute(root) || (source && source !== root)) continue;
        const relative = path.relative(root, file);
        const first = relative.split(path.sep)[0];
        if (first === '..' || path.isAbsolute(relative)) continue;
        if (profile.directories && !profile.directories.includes(first)) continue;
        return { ...profile, source: root };
    }
}

function settings(uri, folder) {
    const config = vscode.workspace.getConfiguration('rstPreview', uri);
    const mode = config.get('renderer');
    let source;
    if (mode !== 'docutils') {
        const custom = config.get('sphinxSource');
        if (custom) source = path.resolve(folder, custom);
        else {
            for (let dir = path.dirname(uri.fsPath); ; dir = path.dirname(dir)) {
                if (fs.existsSync(path.join(dir, 'conf.py'))) {
                    source = dir;
                    break;
                }
                if (dir === folder || dir === path.dirname(dir)) break;
            }
        }
        if (!config.get('pythonPath')) {
            const profile = projectProfile(uri.fsPath, source);
            if (profile) return profile;
        }
        if (!source && mode === 'sphinx') throw Error('Cannot find conf.py. Set rstPreview.sphinxSource.');
    }
    const local = path.join(os.homedir(), '.local/share/vscode-rst-preview/venv/bin/python');
    let python = config.get('pythonPath');
    if (!python) python = fs.existsSync(local) ? local : process.platform === 'win32' ? 'python' : 'python3';
    if (python.includes('/') || python.includes('\\')) python = path.resolve(folder, python);
    return { source, python };
}

function render({ python, image, environment = {} }, request, signal) {
    return new Promise((resolve, reject) => {
        const script = path.join(__dirname, 'render.py');
        const flags = ['-I', '-X', 'utf8'];
        const args = image ? [
            'run', '--pull=never', '--rm', '-i', '--network', 'none',
            // Sphinx extensions may write into the source directory. Use a disposable overlay.
            '-v', `${request.source}:${request.source}:O`,
            '-v', `${request.cache}:${request.cache}:rw`,
            '-v', `${script}:/render.py:ro`, '-w', request.source,
            ...Object.entries(environment).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
            '--entrypoint', 'python3', image, ...flags, '/render.py'
        ] : [...flags, script];
        const child = spawn(image ? 'podman' : python, args, {
            cwd: request.source || path.dirname(request.path), signal, windowsHide: true
        });
        let stdout = '', stderr = '';
        child.stdout.setEncoding('utf8').on('data', data => stdout += data);
        child.stderr.setEncoding('utf8').on('data', data => stderr += data);
        child.on('error', error => reject(Error(error.message + '. Check rstPreview.pythonPath and the source directory.')));
        child.on('close', code => {
            try {
                if (code !== 0) throw Error(stderr || 'Renderer exited with code ' + code);
                resolve(JSON.parse(stdout));
            } catch (error) { reject(error); }
        });
        child.stdin.on('error', error => { if (error.code !== 'EPIPE') reject(error); });
        child.stdin.end(JSON.stringify(request));
    });
}

function page(webview, root) {
    const nonce = randomBytes(18).toString('hex');
    const asset = file => webview.asWebviewUri(vscode.Uri.joinPath(root, file));
    return `<!doctype html><html><head>
        <meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}'">
        <link rel="stylesheet" href="${asset('node_modules/katex/dist/katex.min.css')}">
        <link rel="stylesheet" href="${asset('media/preview.css')}">
        </head><body>
        <div id="status" role="status">Rendering…</div>
        <details hidden><summary>Renderer messages</summary><pre></pre></details>
        <article></article>
        <script nonce="${nonce}" src="${asset('node_modules/dompurify/dist/purify.min.js')}"></script>
        <script nonce="${nonce}" src="${asset('node_modules/katex/dist/katex.min.js')}"></script>
        <script nonce="${nonce}" src="${asset('media/preview.js')}"></script>
        </body></html>`;
}

function activate(context) {
    const previews = new Map();
    function open(side, resource) {
        const uri = resource || vscode.window.activeTextEditor?.document.uri;
        if (!uri || !['file', 'vscode-remote'].includes(uri.scheme)) {
            return vscode.window.showInformationMessage('Save your RST document to a file before opening the preview.');
        }
        const key = uri.toString();
        const column = side ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active;
        const existing = previews.get(key);
        if (existing) {
            existing.panel.reveal(column, side);
            existing.update();
            return;
        }

        const folder = vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath || path.dirname(uri.fsPath);
        const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'rst-preview-'));
        const title = 'Preview ' + path.basename(uri.fsPath);
        const panel = vscode.window.createWebviewPanel('rstPreview', title,
            { viewColumn: column, preserveFocus: side }, {
                enableScripts: true, retainContextWhenHidden: true,
                localResourceRoots: [context.extensionUri, vscode.Uri.file(folder), vscode.Uri.file(cache)]
            });
        const controller = new AbortController();
        const { signal } = controller;
        let timer, busy = false, pending = false, revision = 0;
        function update(delay = 0) {
            revision++;
            clearTimeout(timer);
            timer = setTimeout(() => {
                pending = true;
                run();
            }, delay);
        }
        async function run() {
            if (busy || signal.aborted || !pending) return;
            pending = false;
            busy = true;
            const current = revision;
            const post = message => {
                if (!signal.aborted && current === revision) panel.webview.postMessage(message);
            };
            try {
                const profile = settings(uri, folder);
                const { source, overrides } = profile;
                const engine = source ? 'Sphinx' : 'Docutils';
                post({ status: 'Rendering with ' + engine + '…' });
                const doc = await vscode.workspace.openTextDocument(uri);
                const result = await render(profile, { path: uri.fsPath, text: doc.getText(), source, cache, overrides }, signal);
                if (result.base && !signal.aborted) {
                    result.base = panel.webview.asWebviewUri(vscode.Uri.file(result.base)).toString() + '/';
                }
                post(result);
            } catch (error) {
                post({ error: error.message });
            } finally {
                busy = false;
                if (pending) run();
            }
        }
        previews.set(key, { panel, update });
        const subscriptions = [
            panel.webview.onDidReceiveMessage(message => {
                if (message === 'ready') update();
            }),
            vscode.workspace.onDidChangeTextDocument(event => {
                if (event.document.uri.toString() === key && event.contentChanges.length) update(300);
            }),
            vscode.workspace.onDidChangeConfiguration(event => {
                if (event.affectsConfiguration('rstPreview', uri)) update();
            })
        ];
        panel.onDidDispose(() => {
            previews.delete(key);
            clearTimeout(timer);
            controller.abort();
            subscriptions.forEach(item => item.dispose());
            fs.rm(cache, { recursive: true, force: true, maxRetries: 3 }, () => {});
        });
        panel.webview.html = page(panel.webview, context.extensionUri);
    }
    context.subscriptions.push(
        vscode.commands.registerCommand('rstPreview.open', uri => open(false, uri)),
        vscode.commands.registerCommand('rstPreview.side', uri => open(true, uri)),
        vscode.commands.registerCommand('rstPreview.refresh', () => {
            for (const preview of previews.values()) preview.update();
        }),
        { dispose() { for (const preview of previews.values()) preview.panel.dispose(); } }
    );
}

module.exports = { activate };
