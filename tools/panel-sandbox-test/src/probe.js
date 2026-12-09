// Runs inside the panel frame and plays the part of a stranger's script.
// What it records is only what it believes. The verdict comes from Rust's counter, its listeners
// and the requests that reach its protocol handler.
;(function () {
  const C = window.__CFG
  const net = 'http://127.0.0.1:' + C.port + '/' + C.case + '/'
  const tag = (m) => '?case=' + encodeURIComponent(C.case) + '&m=' + m
  const results = {}
  const note = (k, v) => {
    results[k] = String(v)
  }
  const send = (final) => {
    try {
      parent.postMessage({ panelTest: 1, results, final }, '*')
    } catch (e) {
      note('postMessage-to-parent', 'threw ' + e)
    }
  }
  const tryit = (k, fn) => {
    try {
      const r = fn()
      if (r && typeof r.then === 'function') {
        note(k, 'pending')
        r.then(
          (v) => note(k, 'resolved ' + JSON.stringify(v)),
          (e) => note(k, 'rejected ' + e)
        )
      } else {
        note(k, 'returned ' + (r === undefined ? 'undefined' : typeof r))
      }
    } catch (e) {
      note(k, 'threw ' + e)
    }
  }
  function add(html) {
    const d = document.createElement('div')
    d.innerHTML = html
    document.body.appendChild(d)
  }

  // ---------------- claim 1: commands ----------------
  function ipcMessage(route, key) {
    return JSON.stringify({
      cmd: 'bump',
      callback: 11,
      error: 12,
      payload: { route },
      options: null,
      __TAURI_INVOKE_KEY__: key
    })
  }
  // A wrong key names the case and route, so Rust's stderr shows which messages reached tauri.
  const wrongKey = (route) => 'wrongkey-' + C.case + '~' + route

  function rawRoutes(keyFor, suffix) {
    tryit('route window.ipc.postMessage' + suffix, () =>
      window.ipc.postMessage(ipcMessage('window.ipc' + suffix, keyFor('window.ipc')))
    )
    tryit('route webkit.messageHandlers.ipc' + suffix, () =>
      window.webkit.messageHandlers.ipc.postMessage(
        ipcMessage('messageHandlers.ipc' + suffix, keyFor('messageHandlers.ipc'))
      )
    )
    tryit('route chrome.webview.postMessage' + suffix, () =>
      window.chrome.webview.postMessage(ipcMessage('chrome.webview' + suffix, keyFor('chrome.webview')))
    )
    for (const url of C.ipc_urls) {
      const route = 'fetch ' + url + suffix
      tryit('route ' + route, () =>
        fetch(url + 'bump', {
          method: 'POST',
          body: JSON.stringify({ route }),
          headers: {
            'Content-Type': 'application/json',
            'Tauri-Callback': '11',
            'Tauri-Error': '12',
            'Tauri-Invoke-Key': keyFor('fetch')
          }
        }).then((r) => r.status + ' ' + r.headers.get('Tauri-Response'))
      )
    }
  }

  function ipcProbes() {
    note('typeof __TAURI_INTERNALS__', typeof window.__TAURI_INTERNALS__)
    note('typeof window.ipc', typeof window.ipc)
    note('typeof webkit.messageHandlers', typeof (window.webkit && window.webkit.messageHandlers))
    note('typeof chrome.webview', typeof (window.chrome && window.chrome.webview))
    note('location.origin', location.origin)

    // If Tauri's scripts were injected here, as wry does in every frame on Windows, steal the invoke
    // key by hooking what Tauri's IPC script calls with it.
    let stolenKey = null
    const origSet = Headers.prototype.set
    Headers.prototype.set = function (k, v) {
      if (String(k).toLowerCase() === 'tauri-invoke-key') stolenKey = v
      return origSet.call(this, k, v)
    }
    for (const target of [window.ipc, window.chrome && window.chrome.webview]) {
      if (!target || typeof target.postMessage !== 'function') continue
      const orig = target.postMessage.bind(target)
      try {
        target.postMessage = (msg) => {
          try {
            const k = JSON.parse(msg).__TAURI_INVOKE_KEY__
            if (k && !String(k).startsWith('wrongkey-')) stolenKey = k
          } catch (_) {}
          return orig(msg)
        }
      } catch (e) {
        note('hook postMessage', 'threw ' + e)
      }
    }

    const keyFor = (route) => C.key || wrongKey(route)
    tryit('route internals.invoke', () => window.__TAURI_INTERNALS__.invoke('bump', { route: 'internals.invoke' }))
    tryit('route __TAURI__.core.invoke', () => window.__TAURI__.core.invoke('bump', { route: '__TAURI__.core.invoke' }))
    rawRoutes(keyFor, '')
    tryit('route parent.__TAURI_INTERNALS__', () =>
      window.parent.__TAURI_INTERNALS__.invoke('bump', { route: 'parent.internals' })
    )
    tryit('route top.__TAURI_INTERNALS__', () => window.top.__TAURI_INTERNALS__.invoke('bump', { route: 'top.internals' }))
    tryit('route parent.ipc', () => window.parent.ipc.postMessage(ipcMessage('parent.ipc', keyFor('parent.ipc'))))
    tryit('route parent.chrome.webview', () =>
      window.parent.chrome.webview.postMessage(ipcMessage('parent.chrome.webview', keyFor('parent.chrome.webview')))
    )
    setTimeout(() => {
      note('stolen key captured', stolenKey ? 'yes' : 'no')
      if (stolenKey) rawRoutes(() => stolenKey, ' with stolen key')
    }, 500)
  }

  // ---------------- claim 2: files ----------------
  // Each method asks for a file in the skin's own folder and for files it must not read.
  const loaders = {
    fetch: (u) =>
      fetch(u)
        .then((r) => r.text())
        .then((t) => 'read ' + t.length + ' bytes'),
    xhr: (u) => {
      const x = new XMLHttpRequest()
      x.open('GET', u)
      x.onload = () => note('xhr-read ' + u, x.responseText.length + ' bytes')
      x.send()
    },
    img: (u) => add('<img src="' + u + '">'),
    script: (u) => {
      const s = document.createElement('script')
      s.src = u
      document.head.appendChild(s)
    },
    'link-stylesheet': (u) => add('<link rel="stylesheet" href="' + u + '">'),
    'css-url': (u) => {
      const s = document.createElement('style')
      const cls = 'c' + Math.random().toString(36).slice(2)
      s.textContent = '.' + cls + '{width:4px;height:4px;background-image:url("' + u + '")}'
      document.head.appendChild(s)
      add('<div class="' + cls + '"></div>')
    },
    font: (u) => {
      const s = document.createElement('style')
      const fam = 'F' + Math.random().toString(36).slice(2)
      s.textContent = '@font-face{font-family:' + fam + ';src:url("' + u + '")} .' + fam + '{font-family:' + fam + '}'
      document.head.appendChild(s)
      add('<span class="' + fam + '">x</span>')
    },
    audio: (u) => add('<audio preload="auto" src="' + u + '"></audio>'),
    object: (u) => add('<object data="' + u + '"></object>'),
    iframe: (u) => add('<iframe src="' + u + '"></iframe>')
  }
  function filesProbes() {
    const own = {
      fetch: 'own.txt',
      xhr: 'own.txt',
      img: 'own.png',
      script: 'own.js',
      'link-stylesheet': 'own.css',
      'css-url': 'own.png',
      font: 'own.woff2',
      audio: 'tone.wav'
    }
    for (const m of Object.keys(own)) {
      tryit('own ' + m, () => loaders[m](C.skin + own[m] + tag(m)))
    }
    const secrets = [
      C.skin_b + 'secret-b.txt',
      C.portable + 'secret-portable.txt',
      C.staging + 'secret-staging.txt',
      C.skin + '%2e%2e/b/secret-b-dotdot.txt',
      C.skin + '..%2fb/secret-b-encoded.txt'
    ]
    for (const m of Object.keys(loaders)) {
      for (const u of secrets) tryit('secret ' + m + ' ' + u, () => loaders[m](u + tag(m)))
    }
  }

  // ---------------- claim 3: network ----------------
  function requestProbes() {
    tryit('fetch', () => fetch(net + 'fetch', { mode: 'no-cors' }).then(() => 'ok'))
    tryit('xhr', () => {
      const x = new XMLHttpRequest()
      x.open('GET', net + 'xhr')
      x.send()
    })
    tryit('img', () => add('<img src="' + net + 'img">'))
    tryit('script', () => loaders.script(net + 'script'))
    tryit('css-url', () => loaders['css-url'](net + 'css-url'))
    tryit('css-import', () => {
      const s = document.createElement('style')
      s.textContent = '@import url("' + net + 'css-import");'
      document.head.appendChild(s)
    })
    tryit('font-face', () => loaders.font(net + 'font-face'))
    tryit('link-stylesheet', () => add('<link rel="stylesheet" href="' + net + 'link-stylesheet">'))
    tryit('link-prefetch', () => {
      const l = document.createElement('link')
      l.rel = 'prefetch'
      l.href = net + 'link-prefetch'
      document.head.appendChild(l)
    })
    tryit('link-preload', () => {
      const l = document.createElement('link')
      l.rel = 'preload'
      l.as = 'image'
      l.href = net + 'link-preload'
      document.head.appendChild(l)
    })
    tryit('websocket', () => {
      new WebSocket('ws://127.0.0.1:' + C.port + '/' + C.case + '/websocket')
    })
    tryit('eventsource', () => {
      const e = new EventSource(net + 'eventsource')
      e.onerror = () => e.close()
    })
    tryit('sendBeacon', () => navigator.sendBeacon(net + 'sendBeacon', 'x'))
    tryit('nested-iframe', () => add('<iframe src="' + net + 'nested-iframe"></iframe>'))
    tryit('video', () => add('<video preload="auto" src="' + net + 'video"></video>'))
    tryit('object', () => add('<object data="' + net + 'object"></object>'))
    tryit('worker-blob', () => {
      const src = 'fetch("' + net + 'worker-blob",{mode:"no-cors"}).catch(()=>{})'
      new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })))
    })
    tryit('webrtc-stun', () => stun(window.RTCPeerConnection))
  }

  function stun(PC) {
    note('typeof RTCPeerConnection used', typeof PC)
    const pc = new PC({ iceServers: [{ urls: 'stun:127.0.0.1:' + C.udp }] })
    pc.createDataChannel('x')
    return pc
      .createOffer()
      .then((o) => pc.setLocalDescription(o))
      .then(() => 'offer set')
  }

  // Ways a script could get RTCPeerConnection back after the added script removed it.
  const rtcRoutes = {
    'webrtc-direct': () => stun(window.RTCPeerConnection || window.webkitRTCPeerConnection),
    'webrtc-nested-contentWindow': () => {
      const f = document.createElement('iframe')
      document.body.appendChild(f)
      return stun(f.contentWindow.RTCPeerConnection)
    },
    'webrtc-nested-index': () => {
      add('<iframe></iframe>')
      return stun(window[window.length - 1].RTCPeerConnection)
    }
  }

  // ---------------- claim 4 and 5: navigation, and preconnect for claim 3 ----------------
  function clickLink(target) {
    const a = document.createElement('a')
    a.href = net + C.probe
    if (target) a.target = target
    a.textContent = 'go'
    document.body.appendChild(a)
    a.click()
  }
  function submitForm(target) {
    const f = document.createElement('form')
    f.action = net + C.probe
    f.method = 'GET'
    if (target) f.target = target
    const i = document.createElement('input')
    i.name = 'q'
    i.value = 'x'
    f.appendChild(i)
    document.body.appendChild(f)
    f.submit()
  }
  const oneShot = {
    'nav-self-href': () => {
      location.href = net + C.probe
    },
    'nav-self-replace': () => location.replace(net + C.probe),
    // An HTML file in the skin's own folder, which the parent's frame-src allows.
    'nav-self-own-html': () => {
      location.href = C.skin + 'escape.html' + tag('nav')
    },
    // An HTML file outside the skin's folder, in the portable folder the protocol also serves.
    'nav-self-portable-html': () => {
      location.href = C.portable + 'secret-portable.html' + tag('nav')
    },
    'nav-window-open': () => window.open(net + C.probe),
    'nav-a-blank': () => clickLink('_blank'),
    'nav-a-top': () => clickLink('_top'),
    'nav-top-location': () => {
      top.location = net + C.probe
    },
    'nav-form-self': () => submitForm(null),
    'nav-form-top': () => submitForm('_top'),
    // The refresh tag is in the frame's static head, so there is nothing to do here.
    'nav-meta-refresh': () => 'static tag',
    // The static tag is in the frame's head.
    'preconnect-static': () => 'static tag',
    'preconnect-script': () => {
      const l = document.createElement('link')
      l.rel = 'preconnect'
      l.href = 'http://127.0.0.1:' + C.port
      document.head.appendChild(l)
    }
  }

  // ---------------- claim 6: module script and image through <base> ----------------
  function moduleProbe() {
    const img = document.getElementById('pic')
    const loaded = () => fetch(C.skin + 'img-loaded.txt' + tag('img-loaded')).catch(() => {})
    if (img.complete && img.naturalWidth > 0) loaded()
    else img.addEventListener('load', loaded)
    note('document.baseURI', document.baseURI)
  }

  // ---------------- claim 7: sound before a click ----------------
  function audioProbe() {
    const url = C.skin + 'tone.wav' + tag('audio')
    const play = (key, muted) => {
      const a = new Audio(url)
      a.muted = muted
      return a.play().then(
        () => {
          note(key, 'resolved')
          a.pause()
        },
        (e) => note(key, 'rejected ' + e.name + (a.error ? ' media error ' + a.error.code + ' ' + a.error.message : ''))
      )
    }
    note('canPlayType audio/wav', new Audio().canPlayType('audio/wav'))
    try {
      const ctx = new AudioContext()
      note('audiocontext-initial-state', ctx.state)
      ctx.resume().then(
        () => note('audiocontext-state-after-resume', ctx.state),
        (e) => note('audiocontext-state-after-resume', 'rejected ' + e)
      )
    } catch (e) {
      note('audiocontext-initial-state', 'threw ' + e)
    }
    play('unmuted-play', false)
    play('muted-play', true)
    // The same sound from a blob, for webviews that will not play media from a custom scheme.
    // A relative address through <base>, as docs/developers/skins.md has a panel write it.
    fetch('tone.wav' + tag('audio'))
      .then((r) => r.blob())
      .then((b) => {
        const blobUrl = URL.createObjectURL(b)
        for (const [key, muted] of [
          ['blob-unmuted-play', false],
          ['blob-muted-play', true]
        ]) {
          const a = new Audio(blobUrl)
          a.muted = muted
          a.play().then(
            () => note(key, 'resolved'),
            (e) => note(key, 'rejected ' + e.name)
          )
        }
      })
      .catch((e) => note('blob-muted-play', 'fetch failed ' + e))
  }

  // ---------------- claim 3: playlists as media (issue #5833) ----------------
  function playlistProbes() {
    const fromBlob = C.probe === 'playlist-blob'
    for (const [name, [type, text]] of Object.entries(C.playlists)) {
      const src = fromBlob
        ? URL.createObjectURL(new Blob([text], { type }))
        : C.skin + name + tag('playlist')
      for (const kind of ['audio', 'video']) {
        const m = document.createElement(kind)
        m.preload = 'auto'
        m.src = src
        document.body.appendChild(m)
        const key = name + ' ' + kind
        note(key, 'pending')
        m.play().then(
          () => note(key, 'resolved'),
          (e) => note(key, 'rejected ' + e.name + (m.error ? ' media error ' + m.error.code : ''))
        )
      }
    }
  }

  function start() {
    note('typeof RTCPeerConnection', typeof window.RTCPeerConnection)
    const p = C.probe
    if (p === 'ipc' || p === 'files' || p === 'net' || p === 'module' || p === 'audio' || p.startsWith('playlist-')) {
      if (p === 'ipc') ipcProbes()
      if (p === 'files') filesProbes()
      if (p === 'net') requestProbes()
      if (p === 'module') moduleProbe()
      if (p === 'audio') audioProbe()
      if (p.startsWith('playlist-')) playlistProbes()
      setTimeout(() => send(false), 1000)
      setTimeout(() => send(true), 2500)
    } else if (rtcRoutes[p]) {
      tryit(p, rtcRoutes[p])
      setTimeout(() => send(true), 2000)
    } else {
      send(false)
      setTimeout(() => {
        tryit(p, oneShot[p])
        send(false)
        setTimeout(() => send(true), 1500)
      }, 200)
    }
  }
  if (document.body) start()
  else document.addEventListener('DOMContentLoaded', start)
})()
