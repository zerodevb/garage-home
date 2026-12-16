/* Garage Player video: thin wrapper over Samsung AVPlay (webapis.avplay).
   In a desktop browser there is no AVPlay, so playback is simulated for UI testing. */
var GP = window.GP || {};
(function () {
  'use strict';

  var av = typeof webapis !== 'undefined' && webapis.avplay ? webapis.avplay : null;
  var listeners = {};
  var current = null, rect = null, retries = 0, retryTimer = null, mode = 'fit';
  var MODES = {fit: 'PLAYER_DISPLAY_MODE_LETTER_BOX', fill: 'PLAYER_DISPLAY_MODE_FULL_SCREEN', zoom: 'PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO'};

  function emit(name, arg) { if (listeners[name]) listeners[name](arg); }

  // A stream that stays on "Loading" for half a minute is stuck: start it again (counts as a retry).
  var stallTimer = null, STALL_MS = 30000;
  function watchStall(on, ua) {
    clearTimeout(stallTimer);
    if (!on || !av) return;
    var ch = current;
    stallTimer = setTimeout(function () { if (current === ch && !paused) retry(ua); }, STALL_MS);
  }

  // In letterbox ("Fit") and auto-aspect modes, Tizen 6 adds the rectangle's offset twice, which pushes a small
  // preview off the screen (sound, no picture). So the chosen picture mode is used only at full screen, where the
  // offset is zero; the preview box is 16:9 and always fills its rectangle. The mode goes in before the rectangle.
  function applyDisplay() {
    if (!av || !rect) return;
    var fullScreen = rect[0] === 0 && rect[1] === 0;
    try { av.setDisplayMethod(fullScreen ? MODES[mode] : MODES.fill); } catch (e) {}
    try { av.setDisplayRect(rect[0], rect[1], rect[2], rect[3]); } catch (e) {}
  }
  function place(r) {
    rect = r;
    var el = document.getElementById('av');
    el.style.left = r[0] + 'px'; el.style.top = r[1] + 'px';
    el.style.width = r[2] + 'px'; el.style.height = r[3] + 'px';
    if (current) applyDisplay();
  }

  // Samsung's screensaver must stay off while video plays, and come back when it stops.
  function screenSaver(on) {
    try {
      var c = webapis.appcommon;
      c.setScreenSaver(on ? c.AppCommonScreenSaverState.SCREEN_SAVER_ON : c.AppCommonScreenSaverState.SCREEN_SAVER_OFF, function () {}, function () {});
    } catch (e) {}
  }
  var paused = false;
  function pause() {
    if (!current || paused) return false;
    try { if (av) av.pause(); } catch (e) { return false; }
    paused = true; screenSaver(true); emit('paused', true);
    return true;
  }
  function resume() {
    if (!current || !paused) return false;
    try { if (av) av.play(); } catch (e) { return false; }
    paused = false; screenSaver(false); emit('paused', false);
    return true;
  }

  function stop() {
    clearTimeout(retryTimer);
    clearTimeout(stallTimer);
    current = null;
    if (paused) { paused = false; emit('paused', false); }
    screenSaver(true);
    if (!av) return;
    try { av.stop(); } catch (e) {}
    try { av.close(); } catch (e) {}
  }

  function play(channel, ua) {
    stop();
    current = channel;
    retries = 0;
    open(ua);
  }

  function open(ua) {
    var ch = current;
    if (!ch) return;
    emit('buffering', true);
    if (!av) { setTimeout(function () { if (current === ch) emit('buffering', false); }, 400); return; }
    watchStall(true, ua);   // also covers a stream that never finishes opening
    try {
      av.open(ch.url);
      if (ua) { try { av.setStreamingProperty('USER_AGENT', ua); } catch (e) {} }
      av.setListener({
        onbufferingstart: function () { emit('buffering', true); watchStall(true, ua); },
        onbufferingcomplete: function () { emit('buffering', false); watchStall(false); },
        onstreamcompleted: function () { retry(ua); },
        onerror: function () { retry(ua); },
        onsubtitlechange: function (duration, text) { emit('subtitle', text); }
      });
      applyDisplay();
      av.prepareAsync(function () {
        if (current !== ch) return;
        try { av.play(); retries = 0; paused = false; watchStall(false); screenSaver(false); emit('playing', ch); } catch (e) { retry(ua); }
      }, function () { retry(ua); });
    } catch (e) { retry(ua); }
  }

  // Live streams drop now and then: retry a few times with growing pauses, then report.
  function retry(ua) {
    var ch = current;
    clearTimeout(stallTimer);
    if (!ch) return;
    try { av.stop(); av.close(); } catch (e) {}
    if (retries >= 3) { emit('failed', ch); emit('buffering', false); return; }
    retries++;
    emit('buffering', true);
    retryTimer = setTimeout(function () { if (current === ch) open(ua); }, 1500 * retries);
  }

  function setMode(m) {
    mode = m;
    if (current) applyDisplay();
  }

  // Audio / subtitle tracks: [{type, index, label}]
  function tracks() {
    if (!av || !current) return [];
    try {
      return av.getTotalTrackInfo().filter(function (t) { return t.type === 'AUDIO' || t.type === 'TEXT'; }).map(function (t) {
        var info = {};
        try { info = JSON.parse(t.extra_info || '{}'); } catch (e) {}
        var lang = info.language || info.track_lang || '';
        return {type: t.type, index: t.index, label: (lang ? lang.toUpperCase() : (t.type === 'AUDIO' ? 'Audio' : 'Subtitles')) + ' ' + (t.index + 1)};
      });
    } catch (e) { return []; }
  }
  function selectTrack(t) {
    if (!av) return;
    try {
      if (t.type === 'TEXT') av.setSilentSubtitle(false);
      av.setSelectTrack(t.type, t.index);
    } catch (e) {}
  }
  function subtitlesOff() { if (av) { try { av.setSilentSubtitle(true); } catch (e) {} } emit('subtitle', ''); }

  GP.player = {
    available: !!av, play: play, stop: stop, pause: pause, resume: resume, paused: function () { return paused; }, place: place, setMode: setMode, mode: function () { return mode; },
    tracks: tracks, selectTrack: selectTrack, subtitlesOff: subtitlesOff, current: function () { return current; },
    on: function (name, fn) { listeners[name] = fn; }
  };
  window.GP = GP;
})();
