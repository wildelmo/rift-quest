import { CAMPAIGN } from './game/campaign.js';
import { MEDALS } from './game/records.js';

const byId = (id) => document.getElementById(id);
const icon = (id) => `<svg aria-hidden="true" viewBox="0 0 24 24"><use href="#${id}"/></svg>`;
const score = (n) => String(n).padStart(6, '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const DISPLAY = ['ar', 'vr', 'desktop'];

export function setupLauncher(game, start, settings, startWave, debugStart, timings) {
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch) {
    byId('btn-desktop').lastChild.textContent = 'Play with touch';
    byId('guide-desk').textContent = 'Touch';
  }
  const overlay = byId('overlay');
  const display = byId('display');
  const status = byId('xr-status');
  const sound = byId('toggle-sound');
  const defaultStage = game.options.stageIndex;
  const practiceStage = byId('practice-stage');
  let pending = false;
  const launches = DISPLAY.map((mode) => byId('btn-' + mode));
  function sync() {
    byId('best').textContent = score(game.hiScore);
    sound.innerHTML = icon(game.muted ? 'muted' : 'volume');
    sound.setAttribute('aria-label', game.muted ? 'Enable sound' : 'Mute sound');
    byId('silence').checked = game.muted;
    for (const key of ['music', 'effects']) {
      const slider = byId(key);
      slider.value = Math.round(game.audioSettings[key] * 100);
      slider.nextElementSibling.value = slider.value + '%';
    }
  }
  function refreshLog() {
    const log = game.log;
    const rows = timings.report();
    byId('timings').hidden = rows.length === 0;
    const mode = { ar: 'Mixed reality', vr: 'VR', desktop: 'Screen' }[timings.mode];
    byId('timing-title').textContent = `Last flight · ${mode}${timings.hz ? ' · ' + timings.hz + ' Hz' : ''}`;
    const body = byId('timing-rows');
    body.replaceChildren();
    for (const { name, fps, p95 } of rows) {
      const row = body.insertRow();
      row.insertCell().textContent = name.toUpperCase();
      row.insertCell().textContent = fps;
      row.insertCell().textContent = p95 === 1000 ? '≥1 s' : p95.toFixed(1) + ' ms';
    }
    byId('stats').innerHTML = [
      ['Personal best', score(game.hiScore)], ['Flights', log.flights], ['Stage clears', log.clears],
      ['Solar clears', log.solar], ['Best chain', log.chain], ['Most grazes', log.grazes],
    ].map(([k,v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    byId('medals').innerHTML = MEDALS.map(([name, text, test]) => {
      const earned = test(log);
      return `<div class="${earned ? 'earned' : ''}">${icon('award')}<b>${name}${earned ? ' ✓' : ''}<span>${text}</span></b></div>`;
    }).join('');
  }
  for (const dialog of document.querySelectorAll('dialog')) {
    const close = document.createElement('button');
    close.className = 'icon';
    close.setAttribute('aria-label', 'Close');
    close.innerHTML = icon('close');
    close.onclick = () => dialog.close();
    dialog.prepend(close);
    byId(dialog.id + '-open').onclick = () => {
      if (dialog.id === 'log') refreshLog();
      dialog.showModal();
    };
  }
  const showControls = (xr) => {
    byId('keys-desk').hidden = xr || touch;
    byId('keys-touch').hidden = xr || !touch;
    byId('keys-xr').hidden = !xr;
    byId('guide-desk').setAttribute('aria-pressed', String(!xr));
    byId('guide-xr').setAttribute('aria-pressed', String(xr));
  };
  byId('guide-desk').onclick = () => showControls(false);
  byId('guide-xr').onclick = () => showControls(true);

  byId('silence').onchange = sound.onclick = () => { game.toggleMute(); sync(); };
  for (const key of ['music', 'effects']) {
    byId(key).oninput = (e) => {
      game.setVolume(key, e.target.valueAsNumber / 100);
      sync();
    };
  }
  const reduce = byId('reduce');
  const quality = byId('quality');
  reduce.checked = settings.reduce;
  quality.value = settings.quality;
  reduce.onchange = quality.onchange = () => {
    game.room.reduceFlashes = settings.reduce = reduce.checked;
    settings.quality = quality.value;
    try { localStorage.setItem('rift.display', JSON.stringify({ reduce: settings.reduce, quality: settings.quality })); } catch { /* session only */ }
  };
  async function launch(mode, wave, drill = false) {
    if (pending) return;
    pending = true;
    byId('practice').close();
    overlay.inert = true;
    game.options.touch = touch && mode === 'desktop';
    game.options.practice = wave !== undefined || debugStart;
    game.options.drill = drill;
    game.options.bombAssist = !drill && wave !== undefined && byId('bomb-assist').checked;
    game.options.wave = wave ?? startWave;
    game.options.stageIndex = drill ? 0 : wave === undefined ? defaultStage : Number(practiceStage.value);
    game.options.phase = wave === CAMPAIGN[game.options.stageIndex].waves.length ? Number(byId('phase').value) : 0;
    try {
      await start(mode);
    } catch (error) {
      status.textContent = `Could not start. ${error.message}`;
    } finally {
      overlay.inert = false;
      pending = false;
    }
  }
  byId('deflect-drill').onclick = () => launch(display.value, 0, true);
  const drills = byId('drills');
  const phase = byId('phase');
  const phaseLabel = byId('phase-label');
  practiceStage.replaceChildren(...CAMPAIGN.map((w, i) =>
    new Option(String(i + 1).padStart(2, '0') + ' · ' + w.name, i)));
  practiceStage.value = String(defaultStage);
  function stepWorld(direction) {
    practiceStage.selectedIndex = (practiceStage.selectedIndex + direction + CAMPAIGN.length) % CAMPAIGN.length;
    practiceStage.onchange();
  }
  byId('previous-world').onclick = () => stepWorld(-1);
  byId('next-world').onclick = () => stepWorld(1);
  practiceStage.onchange = () => {
    const { waves, boss: title, phases, brief, song, tint, timed } = CAMPAIGN[practiceStage.value];
    const image = tint ? 'worlds/' + song : song === 'stage' ? 'rift' : 'kestrel';
    const art = byId('backdrop').style;
    art.backgroundImage = 'url("' + import.meta.env.BASE_URL + image + '.webp")';
    art.backgroundSize = tint ? '1320px auto' : 'cover';
    art.backgroundPosition = tint ? 'center' : '68% 40%';
    byId('world').style.setProperty('--signal', tint ? '#' + tint[0].toString(16).padStart(6, '0') : 'var(--ice)');
    byId('objective').textContent = title ? 'Boss  /  ' + title : timed ? 'Timed extraction' : 'Relay hunt';
    byId('brief').textContent = brief;
    phase.replaceChildren(...phases.map((p, i) => new Option(p.name, i)));
    drills.replaceChildren();
    waves.map(w => w.name).concat(title || []).forEach((name, i) => {
      const button = document.createElement('button');
      const boss = i === waves.length;
      button.innerHTML = `<span>${boss ? 'BOSS' : 'WAVE 0' + (i + 1)}</span><b>${name}</b>${icon('chevron')}`;
      button.onclick = () => launch(display.value, i);
      if (boss) {
        drills.appendChild(phaseLabel);
        phase.onchange = () => {
          button.querySelector('b').textContent = title + ' / ' + phase.selectedOptions[0].text.toUpperCase();
        };
        phase.onchange();
      }
      drills.appendChild(button);
    });
  };
  practiceStage.onchange();
  launches.forEach((button, i) => { button.onclick = () => launch(DISPLAY[i]); });
  function available(ar, vr) {
    launches[0].hidden = !ar;
    launches[1].hidden = !vr;
    // Keep a mouse fallback available even in an XR-capable browser.
    display.replaceChildren();
    launches.forEach((button, i) => {
      if (!button.hidden) display.add(new Option(['Mixed reality', 'VR', touch ? 'Touch' : 'Desktop'][i], DISPLAY[i]));
    });
    byId('practice-display').hidden = display.length === 1;
    showControls(ar || vr);
    status.textContent = ar || vr
      ? 'Headset ready. Leave room to move both arms.'
      : 'For mixed reality, open in Meta Quest Browser.';
  }
  sync();
  available(false, false);
  for (const button of overlay.querySelectorAll('button')) button.disabled = false;
  if (navigator.xr?.isSessionSupported) {
    Promise.all(['immersive-ar','immersive-vr'].map(mode =>
      navigator.xr.isSessionSupported(mode).catch(() => false)
    )).then(([ar, vr]) => available(ar, vr));
  }
  return sync;
}
