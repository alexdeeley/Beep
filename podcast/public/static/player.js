// Site-wide audio player. Any element with data-play loads its episode into the bar at the bottom of the page.
(function () {
  'use strict';
  var bar = document.getElementById('bar');
  if (!bar) return;
  var audio = new Audio();
  audio.preload = 'metadata';
  var SPEEDS = [0.75, 1, 1.25, 1.5, 2];
  var cur = null, lastSave = 0;
  var $ = function (s) { return bar.querySelector(s); };
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  };
  var fmt = function (t) {
    t = Math.max(0, Math.floor(t || 0));
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
  };
  var ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  bar.innerHTML =
    '<div class="inner">' +
    '<div class="now"><img alt="" width="52" height="52"><a href="#"></a></div>' +
    '<div class="time"><span id="t-cur" aria-hidden="true">0:00</span>' +
    '<input type="range" id="seek" min="0" max="1000" step="1" value="0" aria-label="Seek through episode">' +
    '<span id="t-dur" aria-hidden="true">0:00</span></div>' +
    '<div class="ctrls">' +
    '<button class="btn" id="back" type="button" aria-label="Back 15 seconds">&minus;15</button>' +
    '<button class="btn go" id="toggle" type="button" aria-label="Play">PLAY</button>' +
    '<button class="btn" id="fwd" type="button" aria-label="Forward 30 seconds">+30</button>' +
    '<button class="btn" id="speed" type="button" aria-label="Playback speed 1 times">1&times;</button>' +
    (ios ? '' : '<label class="vol">Volume <input type="range" id="vol" min="0" max="1" step="0.05" value="1" aria-label="Volume"></label>') +
    '</div></div>';

  var seek = $('#seek'), tCur = $('#t-cur'), tDur = $('#t-dur'), toggle = $('#toggle'), speedBtn = $('#speed'), vol = $('#vol');
  var speed = parseFloat(store.get('speed')) || 1;
  if (SPEEDS.indexOf(speed) < 0) speed = 1;
  var setSpeed = function (s) {
    speed = s; audio.playbackRate = s; store.set('speed', String(s));
    speedBtn.innerHTML = s + '&times;'; speedBtn.setAttribute('aria-label', 'Playback speed ' + s + ' times. Press to change.');
  };
  setSpeed(speed);
  if (vol) { var v = parseFloat(store.get('vol')); if (!isNaN(v)) { audio.volume = v; vol.value = v; } vol.addEventListener('input', function () { audio.volume = parseFloat(vol.value); store.set('vol', vol.value); }); }

  var save = function (force) {
    if (!cur) return;
    var t = Date.now();
    if (!force && t - lastSave < 4000) return;
    lastSave = t;
    var done = audio.duration && audio.currentTime > audio.duration - 8;
    store.set('pos:' + cur.id, done ? '0' : String(Math.floor(audio.currentTime)));
  };
  var paint = function () {
    var d = audio.duration || (cur && cur.duration) || 0;
    tCur.textContent = fmt(audio.currentTime); tDur.textContent = fmt(d);
    if (!seek.dataset.drag) seek.value = d ? Math.round((audio.currentTime / d) * 1000) : 0;
    seek.setAttribute('aria-valuetext', fmt(audio.currentTime) + ' of ' + fmt(d));
  };
  var mediaSession = function () {
    if (!('mediaSession' in navigator) || !cur) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: cur.title, artist: cur.artist, album: cur.album, artwork: cur.art ? [{ src: cur.art, sizes: '600x600', type: 'image/jpeg' }] : [] });
    var h = { play: function () { audio.play(); }, pause: function () { audio.pause(); }, seekbackward: function () { audio.currentTime = Math.max(0, audio.currentTime - 15); }, seekforward: function () { audio.currentTime += 30; }, seekto: function (e) { audio.currentTime = e.seekTime; } };
    Object.keys(h).forEach(function (k) { try { navigator.mediaSession.setActionHandler(k, h[k]); } catch (e) { /* unsupported */ } });
  };
  var mark = function () {
    var playing = !audio.paused;
    toggle.textContent = playing ? 'PAUSE' : 'PLAY'; toggle.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    document.querySelectorAll('[data-play]').forEach(function (b) {
      var on = cur && b.dataset.id === cur.id && playing;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (b.dataset.label !== 'keep') b.textContent = on ? 'PAUSE' : (b.dataset.idle || 'PLAY');
    });
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  };

  var load = function (d, autoplay) {
    if (cur && cur.id === d.id) { if (audio.paused) audio.play().catch(function () {}); else audio.pause(); return; }
    save(true);
    cur = { id: d.id, title: d.title, art: d.art, url: d.url, duration: parseInt(d.duration, 10) || 0, artist: d.artist || '', album: d.album || '' };
    audio.src = d.src;
    audio.playbackRate = speed;
    var at = parseInt(store.get('pos:' + d.id), 10);
    if (at > 5) audio.addEventListener('loadedmetadata', function once() { audio.removeEventListener('loadedmetadata', once); if (at < audio.duration - 10) audio.currentTime = at; }); 
    bar.hidden = false; document.body.classList.add('has-bar');
    var a = $('.now a'); a.textContent = d.title; a.href = d.url || '#';
    var img = $('.now img'); if (d.art) { img.src = d.art; img.hidden = false; } else img.hidden = true;
    mediaSession(); paint();
    if (autoplay) audio.play().catch(function () { mark(); });
  };

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-play]');
    if (b) { e.preventDefault(); load(b.dataset, true); }
  });
  toggle.addEventListener('click', function () { if (audio.paused) audio.play().catch(function () {}); else audio.pause(); });
  $('#back').addEventListener('click', function () { audio.currentTime = Math.max(0, audio.currentTime - 15); });
  $('#fwd').addEventListener('click', function () { audio.currentTime = Math.min(audio.duration || 1e9, audio.currentTime + 30); });
  speedBtn.addEventListener('click', function () { setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]); });
  seek.addEventListener('input', function () { seek.dataset.drag = '1'; var d = audio.duration || (cur && cur.duration) || 0; tCur.textContent = fmt((seek.value / 1000) * d); });
  seek.addEventListener('change', function () { var d = audio.duration || (cur && cur.duration) || 0; delete seek.dataset.drag; if (d) audio.currentTime = (seek.value / 1000) * d; });
  audio.addEventListener('timeupdate', function () { paint(); save(false); });
  audio.addEventListener('loadedmetadata', paint);
  audio.addEventListener('play', mark); audio.addEventListener('pause', function () { save(true); mark(); }); audio.addEventListener('ended', function () { save(true); mark(); });
  window.addEventListener('pagehide', function () { save(true); });
  document.addEventListener('keydown', function (e) {
    if (!cur || /INPUT|TEXTAREA|SELECT/.test((e.target.tagName || '')) ) return;
    if (e.key === ' ' && e.target === document.body) { e.preventDefault(); toggle.click(); }
  });
  window.__player = { audio: audio };
  document.querySelectorAll('[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      var url = b.dataset.copy;
      if (navigator.share && b.dataset.share) { navigator.share({ title: b.dataset.share, url: url }).catch(function () {}); return; }
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { b.textContent = 'COPIED'; setTimeout(function () { b.textContent = b.dataset.idle || 'COPY LINK'; }, 2000); }, function () { window.prompt('Copy this link', url); });
    });
  });
})();
