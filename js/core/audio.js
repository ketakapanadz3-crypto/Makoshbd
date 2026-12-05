/* js/core/audio.js · Global two-track audio manager (ABBA Dancing Queen + Niaz Diasamidze Maya)
   Maintains one persistent global <audio> element per song with iOS Safari gesture unlocking,
   zero restarts across scene transitions, and full BDAY.audio / BDAY.sfx compatibility. */
(function (BDAY) {
  'use strict';
  var noop = function () {};
  var ctx = null;
  var abbaEl = null;
  var maiaEl = null;
  var activeTrack = 'abba';   // 'abba' | 'maya'
  var state = 'idle';         // 'idle' | 'playing' | 'blocked' | 'ended' | 'missing'
  var unlocked = false;
  var userPaused = false;
  var everPlayed = false;
  var primed = { abba: false, maya: false };
  var startingTrack = null;
  var wasPlayingBeforeHide = false;
  var fadeCancels = [];
  var visBound = false;
  var A = {};

  function M() { return (BDAY.cfg && BDAY.cfg.music) || {}; }
  function targetVol() {
    var v = M().volume;
    return typeof v === 'number' && isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.9;
  }
  function volLocked() { return !!(BDAY.env && BDAY.env.volumeLocked); }
  function currentEl() { return activeTrack === 'maya' ? maiaEl : abbaEl; }
  function otherEl() { return activeTrack === 'maya' ? abbaEl : maiaEl; }

  function setVol(el, v) {
    if (!el || volLocked()) return;
    try { el.volume = Math.max(0, Math.min(1, v)); } catch (e) { /* ignore */ }
  }

  function stopFades() {
    while (fadeCancels.length) {
      var off = fadeCancels.pop();
      try { off(); } catch (e) { /* ignore */ }
    }
  }

  function rampVol(el, from, to, ms, onDone) {
    if (!el || volLocked() || !(ms > 0)) {
      setVol(el, to);
      if (onDone) onDone();
      return;
    }
    setVol(el, from);
    var elapsed = 0;
    var done = false;
    var finish = function () {
      if (done) return;
      done = true;
      setVol(el, to);
      if (onDone) onDone();
    };
    if (BDAY.clock && typeof BDAY.clock.frame === 'function') {
      var off = BDAY.clock.frame(function (dt) {
        if (done) return false;
        elapsed += dt;
        var k = Math.min(1, elapsed / ms);
        setVol(el, from + (to - from) * k);
        if (k >= 1) {
          finish();
          return false;
        }
        return true;
      });
      fadeCancels.push(function () { done = true; off(); });
    } else {
      finish();
    }
  }

  function emitState() {
    var el = currentEl();
    var attr = state === 'missing' ? 'missing' : state === 'playing' && !userPaused ? 'on' : 'off';
    document.documentElement.setAttribute('data-audio', attr);
    BDAY.state.audio = state;
    BDAY.state.song = {
      track: activeTrack,
      state: state,
      t: el ? el.currentTime || 0 : 0
    };
    BDAY.emit('audio', {
      track: activeTrack,
      state: state,
      userPaused: userPaused,
      everPlayed: everPlayed
    });
  }

  function setState(next) {
    state = next;
    emitState();
  }

  /* iOS Safari unlock: silently prime any paused, unprimed <audio> element inside a user gesture.
     Never touches an element that is currently playing or already primed. */
  function primeEl(el, key) {
    if (!el || primed[key]) return;
    if (!el.paused || (activeTrack === key && (state === 'playing' || startingTrack === key))) {
      primed[key] = true;
      return;
    }
    primed[key] = true;
    el.muted = true;
    var p;
    try { p = el.play(); } catch (e) {
      el.muted = false;
      primed[key] = false;
      return;
    }
    var cleanup = function () {
      var intentional = activeTrack === key && (state === 'playing' || startingTrack === key);
      if (!intentional) {
        try { el.pause(); } catch (e) { /* ignore */ }
      }
      el.muted = false;
    };
    if (p && typeof p.then === 'function') {
      p.then(cleanup, function () {
        el.muted = false;
        primed[key] = false;
      });
    } else {
      cleanup();
    }
  }

  function makeAudio(src, loop, key) {
    if (!src) return null;
    var el = new Audio();
    el.preload = 'auto';
    el.loop = !!loop;
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    el.addEventListener('error', function () {
      if (BDAY.notes && BDAY.notes.add) BDAY.notes.add('musicFailed', { file: src });
      if (key === 'abba' && activeTrack === 'abba' && !maiaEl) setState('missing');
    });
    if (key === 'maya') {
      el.addEventListener('ended', function () {
        if (activeTrack === 'maya') setState('ended');
      });
    }
    el.src = src;
    return el;
  }

  A.init = function () {
    stopFades();
    var m = M();
    var abbaSrc = m.src || '';
    var mayaSrc = m.mayaSrc || (abbaSrc ? 'assets/audio/maya.mp3' : '');

    if (!abbaSrc && !mayaSrc) {
      abbaEl = null;
      maiaEl = null;
      setState('missing');
      return;
    }

    if (!abbaEl && abbaSrc) abbaEl = makeAudio(abbaSrc, true, 'abba');
    if (!maiaEl && mayaSrc) maiaEl = makeAudio(mayaSrc, false, 'maya');

    activeTrack = 'abba';
    userPaused = false;
    everPlayed = false;
    startingTrack = null;
    setState('idle');

    if (!visBound && BDAY.on) {
      visBound = true;
      BDAY.on('visibility', function (d) {
        if (!d) return;
        var el = currentEl();
        if (!el) return;
        if (d.hidden) {
          wasPlayingBeforeHide = !el.paused && !userPaused && state === 'playing';
          if (wasPlayingBeforeHide) {
            try { el.pause(); } catch (e) { /* ignore */ }
          }
        } else if (wasPlayingBeforeHide) {
          wasPlayingBeforeHide = false;
          if (!userPaused && state === 'playing') {
            el.muted = false;
            var p;
            try { p = el.play(); } catch (e) { return; }
            if (p && typeof p.catch === 'function') p.catch(noop);
          }
        }
      });
    }
  };

  A.unlock = function () {
    unlocked = true;
    if (state === 'missing') return;
    if (abbaEl && !primed.abba) primeEl(abbaEl, 'abba');
    if (maiaEl && !primed.maya) primeEl(maiaEl, 'maya');
  };

  A.context = function () {
    if (!ctx) {
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) ctx = new AC();
      } catch (e) { /* ignore */ }
    }
    if (ctx && ctx.state === 'suspended' && ctx.resume) ctx.resume().catch(noop);
    return ctx;
  };

  A.state = function () { return state; };

  /* Start ABBA ("Dancing Queen") at Scene 2. Never restarts or resets currentTime if already playing,
     and never overrides Maya once Scene 4 has switched tracks. */
  A.start = function () {
    if (state === 'missing' || !abbaEl) return Promise.resolve(false);
    if (activeTrack === 'maya') return Promise.resolve(state === 'playing');
    if (userPaused) return Promise.resolve(false);
    if (!abbaEl.paused) {
      abbaEl.muted = false;
      everPlayed = true;
      if (state !== 'playing') setState('playing');
      return Promise.resolve(true);
    }

    activeTrack = 'abba';
    startingTrack = 'abba';
    primed.abba = true;
    abbaEl.muted = false;
    setVol(abbaEl, targetVol());

    var p;
    try { p = abbaEl.play(); } catch (e) {
      startingTrack = null;
      setState('blocked');
      return Promise.resolve(false);
    }
    if (p && typeof p.then === 'function') {
      return p.then(function () {
        if (startingTrack === 'abba') startingTrack = null;
        if (activeTrack !== 'abba' || userPaused) {
          if (activeTrack !== 'abba' || userPaused) {
            try { abbaEl.pause(); } catch (e) { /* ignore */ }
          }
          return false;
        }
        everPlayed = true;
        setState('playing');
        return true;
      }, function () {
        if (startingTrack === 'abba') startingTrack = null;
        if (activeTrack === 'abba') setState('blocked');
        return false;
      });
    }
    startingTrack = null;
    everPlayed = true;
    setState('playing');
    return Promise.resolve(true);
  };

  /* Switch from ABBA to Niaz Diasamidze "Maya" at Scene 4 (candle blow-out).
     Once Maya is active, calling this again never restarts or reloads Maya. */
  A.switchToMaya = function () {
    if (state === 'missing' || !maiaEl) return Promise.resolve(false);
    if (activeTrack === 'maya') {
      if (!maiaEl.paused) {
        maiaEl.muted = false;
        everPlayed = true;
        if (state !== 'playing') setState('playing');
        return Promise.resolve(true);
      }
      if (state === 'ended' || userPaused) return Promise.resolve(false);
    }

    stopFades();
    activeTrack = 'maya';

    if (userPaused) {
      if (abbaEl && !abbaEl.paused) {
        try { abbaEl.pause(); } catch (e) { /* ignore */ }
      }
      setState('idle');
      return Promise.resolve(false);
    }

    var vol = targetVol();
    if (abbaEl && !abbaEl.paused) {
      if (volLocked()) {
        try { abbaEl.pause(); } catch (e) { /* ignore */ }
      } else {
        var fromAbba = typeof abbaEl.volume === 'number' ? abbaEl.volume : vol;
        rampVol(abbaEl, fromAbba, 0, 1100, function () {
          if (activeTrack === 'maya' && abbaEl && !abbaEl.paused) {
            try { abbaEl.pause(); } catch (e) { /* ignore */ }
          }
        });
      }
    }

    startingTrack = 'maya';
    primed.maya = true;
    maiaEl.muted = false;
    setVol(maiaEl, volLocked() ? vol : 0);

    var p;
    try { p = maiaEl.play(); } catch (e) {
      startingTrack = null;
      if (abbaEl && !abbaEl.paused) { try { abbaEl.pause(); } catch (e2) { /* ignore */ } }
      setState('blocked');
      return Promise.resolve(false);
    }

    var onStarted = function () {
      if (startingTrack === 'maya') startingTrack = null;
      if (activeTrack !== 'maya' || userPaused) {
        try { maiaEl.pause(); } catch (e) { /* ignore */ }
        return false;
      }
      everPlayed = true;
      setState('playing');
      if (!volLocked()) rampVol(maiaEl, 0, vol, 1500);
      return true;
    };

    if (p && typeof p.then === 'function') {
      return p.then(onStarted, function () {
        if (startingTrack === 'maya') startingTrack = null;
        if (abbaEl && !abbaEl.paused) { try { abbaEl.pause(); } catch (e) { /* ignore */ } }
        setVol(maiaEl, vol);
        if (activeTrack === 'maya') setState('blocked');
        return false;
      });
    }
    return Promise.resolve(onStarted());
  };

  A.toggle = function () {
    if (state === 'missing') return;
    stopFades();
    var el = currentEl();
    var other = otherEl();
    if (!el) return;

    if (!el.paused && !userPaused) {
      userPaused = true;
      startingTrack = null;
      try { el.pause(); } catch (e) { /* ignore */ }
      setState('idle');
      return;
    }

    userPaused = false;
    if (other && !other.paused) {
      try { other.pause(); } catch (e) { /* ignore */ }
    }
    startingTrack = activeTrack;
    primed[activeTrack] = true;
    el.muted = false;
    setVol(el, targetVol());

    var p;
    try { p = el.play(); } catch (e) {
      startingTrack = null;
      setState('blocked');
      return;
    }
    if (p && typeof p.then === 'function') {
      p.then(function () {
        if (startingTrack === activeTrack) startingTrack = null;
        if (userPaused) {
          try { el.pause(); } catch (e) { /* ignore */ }
          return;
        }
        everPlayed = true;
        setState('playing');
      }, function () {
        if (startingTrack === activeTrack) startingTrack = null;
        setState('blocked');
      });
    } else {
      startingTrack = null;
      everPlayed = true;
      setState('playing');
    }
  };

  /* Only invoked on full show replay ("Start from the top"). */
  A.reset = function () {
    stopFades();
    startingTrack = null;
    wasPlayingBeforeHide = false;
    userPaused = false;
    everPlayed = false;
    activeTrack = 'abba';
    [abbaEl, maiaEl].forEach(function (el) {
      if (!el) return;
      try { el.pause(); } catch (e) { /* ignore */ }
      try { el.currentTime = 0; } catch (e) { /* ignore */ }
      setVol(el, targetVol());
    });
    setState(abbaEl || maiaEl ? 'idle' : 'missing');
  };

  /* Scene-safe compatibility methods: never interrupt or seek active tracks. */
  A.resume = function () { return activeTrack === 'maya' ? A.switchToMaya() : A.start(); };
  A.seek = function () { return Promise.resolve(false); };
  A.duck = function () { return Promise.resolve(); };
  A.hush = function () { return Promise.resolve(); };
  A.end = function () { return Promise.resolve(); };

  /* peak.js reads sync() to decide between sung-HBD sync and plain timeline.
     Always return sing: false so Maya plays uninterrupted through Scene 5. */
  A.sync = function () {
    var b = +M().beat || 0.673;
    return { sing: false, reason: 'custom', B: b, nameAt: 0 };
  };

  A.clock = function (originSec) {
    var origin = +originSec || 0;
    var wallAt = BDAY.clock ? BDAY.clock.now() : 0;
    return {
      source: 'wall',
      t: function () {
        var n = BDAY.clock ? BDAY.clock.now() : 0;
        return (n - wallAt) / 1000 - origin;
      }
    };
  };

  A.beat = function (originSec, B) {
    var b = +B > 0 ? +B : 0.673;
    var t = A.clock(originSec).t();
    var index = Math.floor(t / b), phase = (t - index * b) / b;
    return { index: index, phase: phase };
  };

  Object.defineProperty(A, 'el', { enumerable: true, get: function () { return currentEl(); } });
  Object.defineProperty(A, 'track', { enumerable: true, get: function () { return activeTrack; } });
  Object.defineProperty(A, 'unlocked', { enumerable: true, get: function () { return unlocked; } });
  Object.defineProperty(A, 'userPaused', { enumerable: true, get: function () { return userPaused; } });

  BDAY.audio = A;
  BDAY.sfx = { play: noop };
})(window.BDAY = window.BDAY || {});
