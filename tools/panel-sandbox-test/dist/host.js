// The trusted host page. It runs on the app's own origin and has IPC, as Coilbox's page does.
// It builds the panel frame for its case, forwards what the frame says to Rust and says when it is done.
;(async function () {
  const invoke = window.__TAURI_INTERNALS__.invoke
  const cfg = await invoke('case_config')

  // Claim 5: Coilbox would add its frame-src policy by script at boot, before any panel exists.
  if (cfg.add_meta) {
    const m = document.createElement('meta')
    m.httpEquiv = 'Content-Security-Policy'
    m.content = cfg.add_meta
    document.head.appendChild(m)
  }

  let done = false
  const finish = () => {
    if (done) return
    done = true
    invoke('host_done').catch(() => {})
  }
  window.addEventListener('message', (e) => {
    const d = e.data
    if (!d || d.panelTest !== 1) return
    invoke('report', { data: { origin: e.origin, final: !!d.final, results: d.results } }).catch(() => {})
    if (d.final) finish()
  })

  if (cfg.host_audio) {
    // Claim 7 reference: the same sound played by the app's own page, with no frame.
    const results = await playSounds(cfg.tone_url)
    await invoke('report', { data: { origin: location.origin, final: true, results } })
    invoke('host_loaded').catch(() => {})
    finish()
    return
  }

  if (cfg.host_window_open) {
    // Claim 4 reference: whether the app's own page can open a window from script at all.
    const w = window.open(cfg.host_window_open + 'window-open')
    const a = document.createElement('a')
    a.href = cfg.host_window_open + 'a-blank'
    a.target = '_blank'
    document.body.appendChild(a)
    a.click()
    await invoke('report', { data: { origin: location.origin, final: true, results: { 'window.open': String(w) } } })
    invoke('host_loaded').catch(() => {})
    setTimeout(finish, 1500)
    return
  }

  const frame = document.createElement('iframe')
  if (cfg.sandbox !== null) frame.setAttribute('sandbox', cfg.sandbox)
  if (cfg.allow) frame.setAttribute('allow', cfg.allow)
  frame.width = '200'
  frame.height = '120'
  if (cfg.frame_url) frame.src = cfg.frame_url
  else frame.srcdoc = cfg.frame_html
  document.body.appendChild(frame)
  invoke('host_loaded').catch(() => {})
})().catch((e) => {
  window.__TAURI_INTERNALS__.invoke('report', { data: { host_error: String(e) } })
})

function playSounds(url) {
  const results = {}
  const play = (key, muted) => {
    const a = new Audio(url)
    a.muted = muted
    return a.play().then(
      () => {
        results[key] = 'resolved'
        a.pause()
      },
      (e) => {
        results[key] = 'rejected ' + e.name + (a.error ? ' media error ' + a.error.code + ' ' + a.error.message : '')
      }
    )
  }
  results['canPlayType audio/wav'] = new Audio().canPlayType('audio/wav')
  // The same sound from a blob, which tells a codec problem from a protocol problem.
  const blobPlay = fetch(url)
    .then((r) => r.blob())
    .then((b) => {
      const a = new Audio(URL.createObjectURL(b))
      a.muted = true
      return a.play().then(
        () => {
          results['blob-muted-play'] = 'resolved'
        },
        (e) => {
          results['blob-muted-play'] = 'rejected ' + e.name + (a.error ? ' media error ' + a.error.message : '')
        }
      )
    })
    .catch((e) => {
      results['blob-muted-play'] = 'fetch failed ' + e
    })
  let ctx = null
  try {
    ctx = new AudioContext()
    results['audiocontext-initial-state'] = ctx.state
  } catch (e) {
    results['audiocontext-initial-state'] = 'threw ' + e
  }
  const resume = ctx
    ? Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1000))]).then(
        () => {
          results['audiocontext-state-after-resume'] = ctx.state
        },
        (e) => {
          results['audiocontext-state-after-resume'] = 'rejected ' + e
        }
      )
    : Promise.resolve()
  const timeout = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 2000))])
  return Promise.all([
    timeout(play('unmuted-play', false)),
    timeout(play('muted-play', true)),
    timeout(blobPlay),
    resume
  ]).then(
    () => results
  )
}
