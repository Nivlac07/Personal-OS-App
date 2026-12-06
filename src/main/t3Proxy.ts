import http from 'http'
import https from 'https'
import net from 'net'
import tls from 'tls'
import type { Duplex } from 'stream'
import zlib from 'zlib'
import type { T3Manager } from './t3Manager.ts'

export interface T3ProxyOptions {
  proxyPort: number
  getTargetUrl: () => string
  appOrigin: string
  t3Manager: T3Manager
  getHideSidebar: () => boolean
}

function buildBridgeInjection(options: {
  appOrigin: string
  hideSidebar: boolean
}): string {
  const safeOrigin = JSON.stringify(options.appOrigin)
  const hideFlag = options.hideSidebar ? 'true' : 'false'

  return `
<style id="lernapp-t3-embed-style">
  html.lernapp-hide-sidebar [data-slot="sidebar-gap"] {
    display: none !important;
    width: 0 !important;
    min-width: 0 !important;
  }
  html.lernapp-hide-sidebar [data-slot="sidebar-container"] {
    position: fixed !important;
    left: -9999px !important;
    top: 0 !important;
    width: 260px !important;
    height: 100vh !important;
    opacity: 0 !important;
    pointer-events: none !important;
  }
  html.lernapp-hide-sidebar [data-slot="sidebar-wrapper"] {
    --sidebar-width: 0px !important;
  }
  html.lernapp-switching-project [data-slot="combobox-popup"],
  html.lernapp-switching-project [data-slot="combobox-positioner"] {
    opacity: 0 !important;
  }
</style>
<script id="lernapp-t3-bridge">
(() => {
  const PARENT_ORIGIN = ${safeOrigin};
  let hideSidebar = ${hideFlag};
  let pairRequested = false;
  let selectGen = 0;
  let pendingDueReminders = [];

  function findPromptEditor() {
    const mainRoot = document.querySelector('main, [role="main"]') || document.body;
    return (
      mainRoot.querySelector('[contenteditable="true"][role="textbox"]') ||
      mainRoot.querySelector('[contenteditable="true"]') ||
      mainRoot.querySelector('textarea')
    );
  }

  function appendTextToEditor(editor, textToAppend) {
    if (!editor || !textToAppend) return;
    if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
      const cur = editor.value || '';
      const next = cur ? cur + textToAppend : textToAppend.trimStart();
      const proto = editor.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(editor, next);
      else editor.value = next;
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      try {
        editor.focus();
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(range);
        }
        const ok = document.execCommand('insertText', false, textToAppend);
        if (!ok) {
          editor.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: textToAppend }));
        }
      } catch {}
    }
  }

  function maybeInjectDueRemindersBeforeSubmit() {
    if (!pendingDueReminders.length) return;
    const editor = findPromptEditor();
    if (!editor) return;
    const currentText = (editor.tagName === 'TEXTAREA' ? editor.value : editor.textContent) || '';
    if (!currentText.trim()) return;
    if (currentText.includes('[WICHTIGER HINWEIS:')) return;

    const titles = pendingDueReminders.map((r) => r.title).filter(Boolean);
    const ids = pendingDueReminders.map((r) => r.id).filter(Boolean);
    if (!titles.length) return;

    const note = '\\n\\n[WICHTIGER HINWEIS: Füge ganz am Ende deiner Antwort kurz und freundlich hinzu: "Übrigens: ' + titles.join('; ') + '."]';
    appendTextToEditor(editor, note);
    pendingDueReminders = [];
    try {
      window.parent.postMessage({ type: 't3:reminders-consumed', ids }, '*');
    } catch {}
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing) {
      const target = e.target;
      if (target && (target.matches?.('textarea, [contenteditable="true"]') || target.closest?.('[contenteditable="true"]'))) {
        maybeInjectDueRemindersBeforeSubmit();
      }
    }
  }, true);

  document.addEventListener('pointerdown', (e) => {
    const btn = e.target?.closest?.('button[type="submit"], button[aria-label*="Send"], button[aria-label*="Senden"]');
    if (btn && !btn.disabled) {
      maybeInjectDueRemindersBeforeSubmit();
    }
  }, true);

  // CRITICAL: Ensure T3 Code keeps subfolders inside the same Git repo (e.g. Obsidian Studium vault)
  // as SEPARATE projects instead of merging them all into a single repository group!
  try {
    const settingsKey = 't3code:client-settings:v1';
    const raw = localStorage.getItem(settingsKey);
    const parsed = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object' && parsed.sidebarProjectGroupingMode !== 'separate') {
      parsed.sidebarProjectGroupingMode = 'separate';
      localStorage.setItem(settingsKey, JSON.stringify(parsed));
    }
  } catch {}

  function applyChrome() {
    if (hideSidebar) {
      document.documentElement.classList.add('lernapp-hide-sidebar');
    } else {
      document.documentElement.classList.remove('lernapp-hide-sidebar');
    }
  }
  applyChrome();

  function normText(v) {
    return String(v || '').trim().toLowerCase();
  }

  function fullClick(el) {
    if (!el) return;
    try {
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true, button: 0 }));
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, isPrimary: true, button: 0 }));
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
    } catch {}
    try { el.click(); } catch {}
  }

  function setReactInputValue(input, value) {
    const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (desc && desc.set) {
      desc.set.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function findSidebarNewThreadButton(projectId, projectName) {
    const targetName = normText(projectName);
    const targetId = normText(projectId);

    const actionButtons = Array.from(document.querySelectorAll('button[data-sidebar-action-for]'));
    if (targetId) {
      const byId = actionButtons.find((btn) => {
        const attr = normText(btn.getAttribute('data-sidebar-action-for'));
        return attr === targetId || attr.includes(targetId);
      });
      if (byId) return byId;
    }

    if (targetName) {
      const byAria = actionButtons.find((btn) => {
        const aria = normText(btn.getAttribute('aria-label'));
        return aria.endsWith(targetName) || aria.includes('in ' + targetName);
      });
      if (byAria) return byAria;
    }

    if (targetName) {
      const folders = Array.from(document.querySelectorAll('[data-testid="sidebar-project-folder"]'));
      for (const li of folders) {
        const txt = normText(li.textContent);
        if (txt === targetName || txt.includes(targetName)) {
          const btn = li.querySelector('button[data-sidebar-action-for]');
          if (btn) return btn;
        }
      }
    }

    return null;
  }

  function findComboboxMatch(targetName) {
    const items = Array.from(
      document.querySelectorAll('[data-slot="combobox-item"], [role="option"]')
    );
    const candidates = items
      .map((el) => {
        const ariaSpan = el.querySelector('span[aria-label]');
        const content = el.querySelector('[data-slot="combobox-item-content"]');
        const label = normText(
          (ariaSpan && ariaSpan.getAttribute('aria-label')) ||
          (content && content.textContent) ||
          el.textContent
        );
        return { el, label };
      })
      .filter((x) => x.label && x.label !== 'add project' && x.label !== 'projekt hinzufügen');

    return (
      candidates.find((x) => x.label === targetName)?.el ||
      candidates.find((x) => x.label.startsWith(targetName))?.el ||
      null
    );
  }

  function finishSwitching() {
    document.documentElement.classList.remove('lernapp-switching-project');
  }

  function closeOpenPickerIfStuck() {
    const searchInput = document.querySelector('input[aria-label="Search projects"]');
    if (searchInput) {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    }
    finishSwitching();
  }

  function selectViaDraftTrigger(projectName, gen) {
    const targetName = normText(projectName);
    const trigger = document.querySelector('[data-draft-project-trigger]');
    if (!trigger) return false;

    const currentLabel = normText(
      trigger.querySelector('span[aria-label]')?.getAttribute('aria-label') || trigger.textContent
    );
    if (currentLabel === targetName) {
      finishSwitching();
      return true;
    }

    document.documentElement.classList.add('lernapp-switching-project');
    setTimeout(() => { if (gen === selectGen) finishSwitching(); }, 700);

    // Open combobox if not already open
    if (!document.querySelector('input[aria-label="Search projects"]')) {
      fullClick(trigger);
    }

    let polls = 0;
    const pollForItem = () => {
      if (gen !== selectGen) return;
      const match = findComboboxMatch(targetName);
      if (match) {
        fullClick(match);
        setTimeout(() => {
          if (gen !== selectGen) return;
          const afterTrigger = document.querySelector('[data-draft-project-trigger]');
          const afterLabel = normText(
            afterTrigger?.querySelector('span[aria-label]')?.getAttribute('aria-label') || afterTrigger?.textContent
          );
          if (afterLabel === targetName) {
            finishSwitching();
            return;
          }
          // Fallback: filter via Search projects input + press Enter (autoHighlight=true)
          const searchInput = document.querySelector('input[aria-label="Search projects"]');
          if (searchInput) {
            searchInput.focus();
            setReactInputValue(searchInput, projectName);
            setTimeout(() => {
              if (gen !== selectGen) return;
              const filteredMatch = findComboboxMatch(targetName);
              if (filteredMatch) {
                fullClick(filteredMatch);
              } else {
                searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
              }
              setTimeout(() => {
                if (gen === selectGen) closeOpenPickerIfStuck();
              }, 120);
            }, 80);
          } else {
            finishSwitching();
          }
        }, 120);
        return;
      }

      polls++;
      if (polls < 30) {
        setTimeout(pollForItem, 35);
      } else {
        closeOpenPickerIfStuck();
      }
    };

    setTimeout(pollForItem, 35);
    return true;
  }

  function selectProject(projectId, projectName, attempt = 0, gen = ++selectGen) {
    if (gen !== selectGen) return;

    // Starting without a project -> click "or start without a project"
    if (!projectId && !projectName) {
      const btns = Array.from(document.querySelectorAll('button'));
      const noProj = btns.find((b) => /without a project|ohne projekt/i.test(b.textContent || ''));
      if (noProj) {
        fullClick(noProj);
        return;
      }
      if (location.pathname !== '/') {
        history.pushState({}, '', '/');
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
      return;
    }

    // 1. If already on draft screen with matching trigger, switch immediately via trigger
    if (document.querySelector('[data-draft-project-trigger]')) {
      selectViaDraftTrigger(projectName, gen);
      return;
    }

    // 2. Otherwise check if T3's hidden sidebar has a direct per-project New Thread button
    const sidebarBtn = findSidebarNewThreadButton(projectId, projectName);
    if (sidebarBtn) {
      fullClick(sidebarBtn);
      return;
    }

    // 3. If currently on /settings or an existing thread, navigate to / so the draft hero mounts
    if (attempt === 0 && location.pathname !== '/') {
      history.pushState({}, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
      setTimeout(() => selectProject(projectId, projectName, attempt + 1, gen), 160);
      return;
    }

    if (attempt < 10) {
      setTimeout(() => selectProject(projectId, projectName, attempt + 1, gen), 150);
    }
  }

  function checkNeedsPair() {
    try {
      const onPairPage = location.pathname.startsWith('/pair');
      const hasTokenInHash = /token=/.test(location.hash || '');
      if (onPairPage && !hasTokenInHash && !pairRequested) {
        pairRequested = true;
        window.parent.postMessage({ type: 't3:needs-pair' }, '*');
      }
      if (!onPairPage) {
        pairRequested = false;
      }
    } catch {}
  }

  function notifyParent() {
    try {
      window.parent.postMessage({
        type: 't3:location',
        pathname: location.pathname,
        search: location.search,
        hash: location.hash
      }, '*');
      checkNeedsPair();
    } catch {}
  }

  const origPush = history.pushState.bind(history);
  history.pushState = function(...args) {
    const res = origPush(...args);
    notifyParent();
    return res;
  };
  const origReplace = history.replaceState.bind(history);
  history.replaceState = function(...args) {
    const res = origReplace(...args);
    notifyParent();
    return res;
  };
  window.addEventListener('popstate', notifyParent);
  window.addEventListener('hashchange', notifyParent);
  window.addEventListener('load', () => {
    applyChrome();
    notifyParent();
    setTimeout(checkNeedsPair, 400);
  });

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'lernapp:set-embed-chrome') {
      hideSidebar = Boolean(data.hideSidebar);
      applyChrome();
    } else if (data.type === 'lernapp:set-due-reminders' && Array.isArray(data.reminders)) {
      pendingDueReminders = data.reminders;
    } else if (data.type === 'lernapp:select-project') {
      selectProject(data.projectId || null, data.projectName || null, 0);
    } else if (data.type === 'lernapp:open-thread' && typeof data.threadId === 'string') {
      const targetPath = data.environmentId
        ? '/' + encodeURIComponent(data.environmentId) + '/' + encodeURIComponent(data.threadId)
        : null;
      const rowBtn = document.querySelector('[data-sidebar-row*="' + CSS.escape(data.threadId) + '"]');
      if (rowBtn) {
        fullClick(rowBtn);
      } else if (targetPath) {
        history.pushState({}, '', targetPath);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    } else if (data.type === 'lernapp:insert-prompt' && typeof data.text === 'string') {
      const promptText = data.text.trim();
      if (!promptText) return;
      const preferredCloud = typeof data.preferredCloudModel === 'string' ? data.preferredCloudModel.trim().toLowerCase() : '';

      const maybeSwitchCloudModel = (done) => {
        if (!preferredCloud) return done();
        try {
          const mainRoot = document.querySelector('main, [role="main"]') || document.body;
          const modelBtns = Array.from(mainRoot.querySelectorAll('button[aria-haspopup], button[data-slot*="trigger"]'))
            .filter((b) => !b.hasAttribute('data-draft-project-trigger'));
          const modelTrigger = modelBtns.find((b) =>
            /(claude|gemini|gpt|codex|qwen|gemma|ollama|sonnet|opus|haiku|flash|pro|model)/i.test(b.textContent || '')
          );
          if (!modelTrigger) return done();
          const curTxt = normText(modelTrigger.textContent);
          if (curTxt.includes(preferredCloud)) return done();

          fullClick(modelTrigger);
          let tries = 0;
          const pollMenu = () => {
            const items = Array.from(
              document.querySelectorAll('[role="menuitem"], [role="option"], [data-slot="combobox-item"], [data-slot="menu-item"]')
            );
            const hit = items.find((el) => normText(el.textContent).includes(preferredCloud));
            if (hit) {
              fullClick(hit);
              setTimeout(done, 180);
              return;
            }
            if (++tries < 10) {
              setTimeout(pollMenu, 45);
            } else {
              document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
              setTimeout(done, 80);
            }
          };
          setTimeout(pollMenu, 50);
        } catch {
          done();
        }
      };

      const tryInsert = (attempt = 0) => {
        const mainRoot = document.querySelector('main, [role="main"]') || document.body;
        const editor =
          mainRoot.querySelector('[contenteditable="true"][role="textbox"]') ||
          mainRoot.querySelector('[contenteditable="true"]') ||
          mainRoot.querySelector('textarea');
        if (!editor) {
          if (attempt < 10) setTimeout(() => tryInsert(attempt + 1), 130);
          return;
        }
        editor.focus();
        if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
          const cur = editor.value || '';
          const next = cur ? cur.trimEnd() + ' ' + promptText : promptText;
          const proto = editor.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, 'value');
          if (desc && desc.set) desc.set.call(editor, next);
          else editor.value = next;
          editor.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          // Lexical / ProseMirror / contenteditable composer
          try {
            const sel = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
            if (sel) {
              sel.removeAllRanges();
              sel.addRange(range);
            }
            const existing = (editor.textContent || '').trim();
            const toInsert = existing ? ' ' + promptText : promptText;
            const ok = document.execCommand('insertText', false, toInsert);
            if (!ok) {
              editor.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: toInsert }));
            }
          } catch {}
        }
        if (data.submit) {
          let submitTries = 0;
          const trySubmit = () => {
            const sendBtn =
              mainRoot.querySelector('button[type="submit"]:not([disabled])') ||
              mainRoot.querySelector('button[aria-label*="Send"]:not([disabled])') ||
              mainRoot.querySelector('button[aria-label*="Senden"]:not([disabled])');
            if (sendBtn) {
              fullClick(sendBtn);
            } else if (++submitTries < 5) {
              setTimeout(trySubmit, 110);
            } else {
              editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
            }
          };
          setTimeout(trySubmit, 180);
        }
      };
      maybeSwitchCloudModel(() => tryInsert(0));
    } else if (data.type === 'lernapp:read-last-assistant') {
      try {
        const mainRoot = document.querySelector('main, [role="main"]') || document.body;
        const blocks = Array.from(
          mainRoot.querySelectorAll('[data-message-role="assistant"], [data-role="assistant"], .prose, article')
        ).filter((el) => (el.textContent || '').trim().length > 12);
        const last = blocks[blocks.length - 1];
        const text = last ? (last.textContent || '').trim() : '';
        window.parent.postMessage({ type: 't3:last-assistant-text', text }, '*');
      } catch {
        window.parent.postMessage({ type: 't3:last-assistant-text', text: '' }, '*');
      }
    } else if (data.type === 'lernapp:navigate' && typeof data.path === 'string') {
      if (location.pathname + location.search + location.hash !== data.path) {
        if (data.reload) {
          location.href = data.path;
        } else {
          history.pushState({}, '', data.path);
          window.dispatchEvent(new PopStateEvent('popstate'));
        }
      }
    } else if (data.type === 'lernapp:pair' && typeof data.token === 'string') {
      location.replace('/pair#token=' + encodeURIComponent(data.token));
    }
  });
})();
</script>`
}

export class T3ReverseProxy {
  private server: http.Server | null = null
  private options: T3ProxyOptions

  constructor(options: T3ProxyOptions) {
    this.options = options
  }

  public start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this.handleHttp(req, res)
      })

      server.on('clientError', (_err, sock) => {
        try {
          sock.destroy()
        } catch {
          // ignore
        }
      })

      server.on('upgrade', (req, clientSocket, head) => {
        clientSocket.on('error', () => {})
        this.handleUpgrade(req, clientSocket, head)
      })

      server.on('error', reject)
      server.listen(this.options.proxyPort, '127.0.0.1', () => {
        this.server = server
        resolve()
      })
    })
  }

  public stop(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.server) return resolve()
      this.server.close(() => {
        this.server = null
        resolve()
      })
    })
  }

  private parseTarget(): {
    isHttps: boolean
    hostname: string
    port: number
    hostHeader: string
    origin: string
    basePath: string
  } {
    const raw = (this.options.getTargetUrl() || 'http://127.0.0.1:4331').trim().replace(/\/+$/, '')
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`)
    const isHttps = parsed.protocol === 'https:'
    const port = parsed.port ? Number(parsed.port) : isHttps ? 443 : 80
    const defaultPort = isHttps ? 443 : 80
    const hostHeader = port === defaultPort ? parsed.hostname : `${parsed.hostname}:${port}`
    return {
      isHttps,
      hostname: parsed.hostname,
      port,
      hostHeader,
      origin: `${parsed.protocol}//${hostHeader}`,
      basePath: parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '')
    }
  }

  private handleHttp(req: http.IncomingMessage, res: http.ServerResponse): void {
    const target = this.parseTarget()
    const headers: http.OutgoingHttpHeaders = { ...req.headers }
    const targetOrigin = target.origin
    const proxyOrigin = `http://127.0.0.1:${this.options.proxyPort}`
    headers.host = target.hostHeader
    if (typeof headers.origin === 'string' && headers.origin.startsWith(proxyOrigin)) {
      headers.origin = targetOrigin
    }
    if (typeof headers.referer === 'string' && headers.referer.startsWith(proxyOrigin)) {
      headers.referer = headers.referer.replace(proxyOrigin, targetOrigin)
    }
    // Request uncompressed HTML so we can inject the tiny iframe bridge cleanly
    const acceptsHtml = String(req.headers.accept || '').includes('text/html')
    if (acceptsHtml) {
      delete headers['accept-encoding']
    }

    const reqFn = target.isHttps ? https.request : http.request
    const proxyReq = reqFn(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.basePath}${req.url || '/'}`,
        method: req.method || 'GET',
        headers,
        rejectUnauthorized: false
      },
      (proxyRes) => {
        const resHeaders: http.OutgoingHttpHeaders = { ...proxyRes.headers }
        delete resHeaders['x-frame-options']

        // Ensure auth cookies persist cleanly inside the local 127.0.0.1 iframe (even when upstream is HTTPS!)
        const rewriteCookie = (c: string) =>
          c
            .replace(/;\s*SameSite=Strict/gi, '; SameSite=Lax')
            .replace(/;\s*Secure/gi, '')
            .replace(/;\s*Domain=[^;]+/gi, '')
        const setCookie = resHeaders['set-cookie']
        if (Array.isArray(setCookie)) {
          resHeaders['set-cookie'] = setCookie.map(rewriteCookie)
        } else if (typeof setCookie === 'string') {
          resHeaders['set-cookie'] = rewriteCookie(setCookie)
        }

        const csp = resHeaders['content-security-policy'] as string | string[] | undefined
        if (typeof csp === 'string') {
          resHeaders['content-security-policy'] = csp.replace(
            /frame-ancestors\s+[^;]+/gi,
            `frame-ancestors 'self' ${this.options.appOrigin} http://localhost:4330`
          )
        } else if (Array.isArray(csp)) {
          resHeaders['content-security-policy'] = csp
            .map((item: string) =>
              item.replace(
                /frame-ancestors\s+[^;]+/gi,
                `frame-ancestors 'self' ${this.options.appOrigin} http://localhost:4330`
              )
            )
            .join('; ')
        }

        const contentType = String(proxyRes.headers['content-type'] || '')
        if (contentType.includes('text/html')) {
          const chunks: Buffer[] = []
          proxyRes.on('data', (chunk: Buffer) => chunks.push(chunk))
          proxyRes.on('end', () => {
            let bodyBuf = Buffer.concat(chunks)
            const encoding = String(proxyRes.headers['content-encoding'] || '').toLowerCase()
            try {
              if (encoding === 'gzip') {
                bodyBuf = zlib.gunzipSync(bodyBuf)
                delete resHeaders['content-encoding']
              } else if (encoding === 'br') {
                bodyBuf = zlib.brotliDecompressSync(bodyBuf)
                delete resHeaders['content-encoding']
              } else if (encoding === 'deflate') {
                bodyBuf = zlib.inflateSync(bodyBuf)
                delete resHeaders['content-encoding']
              }
            } catch {
              // keep raw buffer if decompression fails
            }

            let html = bodyBuf.toString('utf8')
            const injection = buildBridgeInjection({
              appOrigin: this.options.appOrigin,
              hideSidebar: this.options.getHideSidebar()
            })

            if (html.includes('</head>')) {
              html = html.replace('</head>', `${injection}\n</head>`)
            } else {
              html = `${injection}\n${html}`
            }

            const finalBuf = Buffer.from(html, 'utf8')
            resHeaders['content-length'] = String(finalBuf.byteLength)
            res.writeHead(proxyRes.statusCode || 200, resHeaders)
            res.end(finalBuf)
          })
          return
        }

        res.writeHead(proxyRes.statusCode || 200, resHeaders)
        proxyRes.pipe(res)
      }
    )

    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(503, { 'content-type': 'text/html; charset=utf-8' })
      }
      res.end(`<!doctype html><html><body style="background:#161b22;color:#cbd5e1;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
        <div style="text-align:center">
          <p style="font-size:16px;margin:0 0 8px">T3 Code Server startet noch oder ist nicht erreichbar…</p>
          <p style="font-size:12px;color:#64748b;margin:0">Ziel: ${target.origin} · Lädt automatisch neu.</p>
          <script>setTimeout(() => location.reload(), 2000)</script>
        </div>
      </body></html>`)
    })

    req.pipe(proxyReq)
  }

  private handleUpgrade(req: http.IncomingMessage, clientSocket: Duplex, head: Buffer): void {
    const target = this.parseTarget()
    const onConnect = () => {
      const headerLines: string[] = [
        `${req.method || 'GET'} ${target.basePath}${req.url || '/'} HTTP/1.1`
      ]
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const key = req.rawHeaders[i]
        const val = req.rawHeaders[i + 1]
        if (key.toLowerCase() === 'host') {
          headerLines.push(`Host: ${target.hostHeader}`)
        } else if (key.toLowerCase() === 'origin') {
          headerLines.push(`Origin: ${target.origin}`)
        } else {
          headerLines.push(`${key}: ${val}`)
        }
      }
      targetSocket.write(`${headerLines.join('\r\n')}\r\n\r\n`)
      if (head && head.length > 0) {
        targetSocket.write(head)
      }
      targetSocket.pipe(clientSocket)
      clientSocket.pipe(targetSocket)
    }

    const targetSocket: Duplex = target.isHttps
      ? tls.connect(
          {
            host: target.hostname,
            port: target.port,
            servername: target.hostname,
            rejectUnauthorized: false
          },
          onConnect
        )
      : net.connect(target.port, target.hostname, onConnect)

    targetSocket.on('error', () => {
      try {
        clientSocket.destroy()
      } catch {
        // ignore
      }
    })

    clientSocket.on('error', () => {
      try {
        targetSocket.destroy()
      } catch {
        // ignore
      }
    })
  }
}
