// A draw call can succeed while every fragment fails the depth test in one
// lens. Compare the actual XR framebuffer with and without each object.
import assert from 'node:assert/strict';
import { installQuest, launch, serve } from './harness.mjs';

function probe() {
  const { game, renderer, camera, room, scene, THREE } = window.__rift;
  // Run during an active XR callback, before the compositor clears the frame.
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('No XR frame')), 60000);
    game.update = () => {
      game.update = () => {};
      clearTimeout(timeout);
      try { resolve(measure()); } catch (error) { reject(error); }
    };
  });

  function measure() {
    const { ship, bullets, shots } = game;
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const eyes = renderer.xr.getCamera().cameras.map(c => c.viewport.toArray());
    const rows = {};
    const pixels = new Uint8Array(w * h * 4);
    const draw = () => {
      // Isolate the gameplay pass. The observatory is a separate pass whose
      // depth is cleared before drawing any gameplay geometry.
      renderer.autoClear = true;
      renderer.render(scene, camera);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    let baseline;
    const sample = (name, withoutPanel) => {
      const frame = draw();
      const counts = [0, 0];
      for (let i = 0; i < frame.length; i += 4) {
        // Ignore the part of the bubble outside the painted panel and
        // the pixels where the solid hull already hides the readout.
        if (withoutPanel && Math.abs(baseline[i + 2] - withoutPanel[i + 2]) < 20) continue;
        const delta = Math.max(Math.abs(frame[i] - baseline[i]), Math.abs(frame[i + 1] - baseline[i + 1]),
          Math.abs(frame[i + 2] - baseline[i + 2]));
        if (delta > 40) counts[(i / 4) % w < w / 2 ? 0 : 1]++;
      }
      rows[name] = counts;
    };

    game.heldHand = 'right';
    game.startGame();
    if (game.stageIndex === 3) {
      // Keep the ship in view. Toggle only the cue under test between
      // renders so a hit flash or the cockpit can't count as the mark.
      ship.pos.set(0, 0, 0);
      ship.quat.identity();
      ship.update(0, { trigger: false }, { firing: false, headLocal: game.headLocal });
      const compare = (name, object) => {
        if (!object.visible) throw Error(name + ' hidden');
        object.visible = false;
        baseline = draw().slice();
        object.visible = true;
        sample(name);
      };
      const step = () => {
        game.scheduler.update(1 / 60);
        for (const e of game.enemies) if (e.alive) e.update(1 / 60);
        game.boss.update(1 / 60);
        game.deflector.update(1 / 60);
      };
      for (let i = 0; i < 312; i++) step();
      compare('hunter lock', game.enemies[0].mark);
      if (!game.deflector.activate()) throw Error('Deflector unavailable');
      for (let i = 0; i < 50; i++) step();
      compare('stolen hunter', game.boss.wing.model);

      // Fly along the line of sight to each panel, then behind it.
      // Only the nearer shield should contribute light over its surface.
      const { hud } = game;
      for (const child of room.arena.children) child.visible = child === ship.group || child === hud.root;
      for (const child of hud.root.children) child.visible = false;
      ship.shield = true;
      ship.update(0, { trigger: false }, { firing: false, headLocal: game.headLocal });
      hud._drawStrip();
      hud._drawBossBar();
      hud.showBanner('WAVE 1', 'HOT PURSUIT');
      hud.showHint('HIJACK');
      for (const name of ['strip', 'bossBar', 'banner', 'hint']) {
        const panel = hud[name];
        for (const front of [true, false]) {
          ship.pos.lerpVectors(game.headLocal, panel.mesh.position, front ? 0.48 : 1.2);
          panel.opacity = 0;
          ship.shieldMesh.visible = false;
          const withoutPanel = draw().slice();
          panel.opacity = 1;
          baseline = draw().slice();
          ship.shieldMesh.visible = true;
          sample((front ? 'shield over ' : 'shield behind ') + name, withoutPanel);
        }
        panel.opacity = 0;
      }
      return { w, h, eyes, rows, error: gl.getError() };
    }
    // Let the first Drift Belt gate reach its rescue launch. Keep the
    // simulation still for all subsequent depth comparisons.
    game.scheduler.update(6.35);
    const pod = game.pickups.find(p => p.route);
    bullets.clear();
    for (const child of room.arena.children) child.visible = false;
    ship.pos.set(0, 0, 0);
    ship.quat.identity();
    ship.update(0, { trigger: false }, { firing: false, headLocal: game.headLocal });
    ship.group.visible = false;
    baseline = draw().slice();
    game.spawnPickup('P', new THREE.Vector3(0, 0, -0.18));
    const weapon = game.pickups.at(-1);
    for (const z of [-2.8, -0.5, -0.18, 0.12]) {
      weapon.pos.set(0, 0.26, z);
      weapon.model.rotation.y = z * 5;
      sample('approach ' + z);
    }
    // Negative control. Layer 1 belongs to just the left camera in Three XR.
    weapon.group.traverse(o => o.layers.set(1));
    sample('left only');
    weapon.group.traverse(o => o.layers.set(0));
    weapon.group.visible = false;
    shots.spawn({ x: 0.21, y: -0.15, z: -0.58, vx: 0, vy: 0, vz: -2 }).age = 0.1;
    shots.render();
    sample('outgoing');
    shots.clear();
    shots.render();

    ship.group.visible = true;
    baseline = draw().slice();
    // Sightline from (0, .27, .4) through a wing. On the original build the
    // left eye lost the whole weapon capsule at x = .04, including its tag.
    for (const type of ['P', 'S', 'B', 'O', 'rail', 'swarm', 'classic', 'swarm+', 'rail+', 'classic+', 'drone+']) {
      if (type !== 'P') game.spawnPickup(type, new THREE.Vector3());
      const pickup = type === 'P' ? weapon : game.pickups.at(-1);
      pickup.group.visible = true;
      pickup.pos.set(type === 'P' ? 0.04 : -0.04, -0.3915, -0.58);
      pickup.model.rotation.y = 1.4;
      sample(type + ' pickup');
      pickup.label.visible = false;
      sample(type + ' body');
      pickup.model.visible = false;
      pickup.label.visible = true;
      sample(type + ' tag');
      pickup.group.visible = false;
    }
    pod.group.visible = true;
    pod.pos.set(0.04, -0.3915, -0.58);
    sample('rescue pod behind wing');
    pod.group.visible = false;
    const target = { x: 0, y: 0, z: 0, present: true, active: true };
    bullets._star(0.14, -0.3915, -0.58);
    bullets.render(target, true);
    sample('star');
    bullets.clear();
    bullets.spawn(0.14, -0.3915, -0.58, 0, 0, 0.5, 'large', { force: true });
    bullets.render(target, true);
    sample('incoming');
    bullets.clear();
    bullets.render(target, true);
    sample('cleared');
    return { w, h, eyes, rows, error: gl.getError() };
  }
}

const stages = [4, 5].filter(stage => !process.env.RIFT_STAGE || stage === Number(process.env.RIFT_STAGE));
assert.ok(stages.length, 'Eye tests cover stages 4 and 5');
const server = await serve(4801);
const browser = await launch();
try {
  for (const stage of stages) for (const mode of ['ar', 'vr']) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 600 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await installQuest(page);
    await page.goto(server.url + '?mute&seed=412&stage=' + stage);
    await page.click('#btn-' + mode);
    await page.waitForFunction(() => window.__rift.renderer.xr.isPresenting && window.__rift.game.headWorld.y > 1.55 &&
      window.__rift.renderer.xr.getCamera().cameras.length === 2);
    const result = await page.evaluate(probe);
    await page.close();
    const { w, h, eyes, rows, error } = result;
    assert.deepEqual(errors, []);
    assert.equal(error, 0);
    assert.deepEqual(eyes, [[0, 0, w / 2, h], [w / 2, 0, w / 2, h]]);
    if (stage === 4) {
      // At this viewport a visible rim affects over 150 pixels in each
      // eye. Allow a few blended edge pixels through the translucent glass.
      for (const name of ['strip', 'bossBar', 'banner', 'hint']) {
        const front = rows['shield over ' + name], back = rows['shield behind ' + name];
        assert.ok(Math.min(...front) >= 80, `${mode} shield clipped by ${name}: ${front}`);
        assert.ok(Math.max(...back) <= 16, `${mode} shield leaking through ${name}: ${back}`);
      }
    } else {
      assert.deepEqual(rows.cleared, [0, 0]);
      // The hull itself can be visible in one eye only. Losing the green
      // cross and ring behind the wing used to leave under 10% in the other.
      const pod = rows['rescue pod behind wing'];
      assert.ok(Math.min(...pod) > Math.max(...pod) / 3, mode + ' asymmetric rescue signal ' + pod);
      assert.ok(rows['left only'][0] > 0 && rows['left only'][1] === 0, 'detect a deliberate one-eye failure');
    }
    for (const [name, [left, right]] of Object.entries(rows)) {
      if (name === 'left only' || name === 'cleared' || name.startsWith('shield ')) continue;
      assert.ok(Math.min(left, right) >= 3, `${mode} ${name} visible pixels: L ${left} R ${right}`);
    }
    console.log('Stereo pixels OK', stage, mode, rows);
  }
} finally {
  await browser.close();
  server.close();
}
