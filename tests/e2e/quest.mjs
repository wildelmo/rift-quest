// Exercise Three's actual WebXR session plumbing. A physical headset is still
// needed for passthrough quality, haptics, controller feel and timing.
import assert from 'node:assert/strict';
import { installQuest, launch, serve } from './harness.mjs';

const server = await serve(4797);
const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 740, height: 500 } });
  const errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await installQuest(page, () => {
    window.wallAt = z => new XRRigidTransform({x: 0, y: 1.5, z},
      {x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2});
    window.wall = {
      transform: wallAt(-2.1), semanticLabel: 'wall',
      polygon: [[-2,-1.5],[2,-1.5],[2,1.5],[-2,1.5]].map(([x,z]) => new DOMPointReadOnly(x,0,z)),
    };
    window.quest.installSEM(class {
      environmentCanvas = document.createElement('canvas');
      trackedPlanes = new Set([window.wall]);
      trackedMeshes = new Set();
      render() {}
    });
  });
  await page.goto(server.url + '?mute&stage=' + (process.env.RIFT_STAGE || 1));
  // Test re-entry without a page reload, and both the mixed and virtual room.
  for (const [mode, hand, bomb, menu] of [['ar', 'left', 'x-button', 'y-button'], ['vr', 'right', 'a-button', 'b-button']]) {
    const press = (id, value) => page.evaluate(([hand, id, value]) =>
      window.quest.controllers[hand].updateButtonValue(id, value), [hand, id, value]);
    const craft = mode === 'ar' ? 'lancet' : 'kestrel';
    await page.click('#hangar-open');
    await page.click('#hangar [data-craft=' + craft + ']');
    await page.click('#equip');
    await page.waitForSelector('#app canvas');
    if (mode === 'vr') {
      // Start beyond the original right wall, looking sideways.
      await page.evaluate(() => {
        window.quest.position.set(3.2, 1.20, -1.6);
        window.quest.quaternion.set(0, Math.SQRT1_2, 0, Math.SQRT1_2);
      });
    }
    await page.click('#btn-' + mode);
    await page.waitForFunction(() => {
      const { renderer, game } = window.__rift;
      return renderer.xr.isPresenting && renderer.xr.getSession()?.inputSources.length === 2 &&
        game.state === 'title' && renderer.info.render.calls > 0;
    });
    assert.equal(await page.evaluate(() => window.__rift.game.ship.craft), craft);
    if (mode === 'ar') {
      await page.waitForFunction(() => window.__rift.room.rifts.front.onWall);
      const z = await page.evaluate(() => window.__rift.room.rifts.front.position.z);
      await page.evaluate(() => { window.wall.transform = window.wallAt(-2.4); });
      await page.waitForFunction(z => window.__rift.room.rifts.front.position.z < z - 0.28, z);
      await page.evaluate(() => window.quest.sem.trackedPlanes.clear());
      await page.waitForFunction(() => !window.__rift.room.rifts.front.onWall);
    } else {
      const checkRoom = async (worldHeight, eyeHeight) => {
        await page.waitForFunction(y => Math.abs(window.__rift.game.headWorld.y - y) < 0.001, worldHeight);
        const positions = await page.evaluate(() => {
          const { game, room, renderer, THREE } = window.__rift;
          const local = p => room.virtualRoom.worldToLocal(p.clone()).toArray()
            .map(n => Math.abs(n) < 0.0005 ? 0 : +n.toFixed(3));
          const [left, right] = renderer.xr.getCamera().cameras;
          const eyes = new THREE.Vector3().setFromMatrixPosition(left.matrixWorld)
            .lerp(new THREE.Vector3().setFromMatrixPosition(right.matrixWorld), 0.5);
          const wall = room.raycastWalls(new THREE.Vector3(0, 0, -1), 5);
          const gaze = new THREE.Vector3(0, 0, -1)
            .applyQuaternion(new THREE.Quaternion().copy(window.quest.quaternion));
          return [
            local(eyes), local(game.headWorld.clone().add(gaze)), local(room.arena.position),
            local(room.arena.localToWorld(wall.point)),
            local(room.arena.localToWorld(new THREE.Vector3(0, room.floorY, 0))),
          ];
        });
        const arenaY = +(eyeHeight - 0.27).toFixed(3);
        assert.deepEqual(positions, [
          [0, eyeHeight, 0], [0, eyeHeight, -1], [0, arenaY, -0.4], [0, arenaY, -3.8], [0, 0, -0.4],
        ]);
      };
      await checkRoom(1.20, 1.20);
      // Move only the local origin, keeping the physical floor and headset
      // fixed. Even a small offset must be read from bounded-floor.
      await page.evaluate(() => {
        const xr = window.__rift.renderer.xr;
        const offset = new XRRigidTransform({ x: 0, y: -0.11, z: 0 });
        xr.setReferenceSpace(xr.getReferenceSpace().getOffsetReferenceSpace(offset));
        window.quest.recenter();
      });
      await checkRoom(1.31, 1.20);
      await page.evaluate(() => {
        window.__rift.renderer.xr.setReferenceSpace(null);
        window.quest.recenter();
      });
      await checkRoom(1.20, 1.20);
      // A three-foot origin change can still leave local-floor Y in a
      // perfectly plausible range. Check rendered stereo eyes and scenery.
      for (const y of [2.1144, 3.45, 1.20, 2.1144]) {
        await page.evaluate(y => {
          window.quest.recenter();
          window.quest.position.y = y;
        }, y);
        await checkRoom(y, 1.20);
      }
      await page.evaluate(() => { window.quest.position.x = 0.18; });
      await page.waitForFunction(() => window.__rift.game.headLocal.x > 0.17);
      await press('thumbstick', 1);
      await page.waitForFunction(() => Math.abs(window.__rift.game.headLocal.x) < 0.001);
      await press('thumbstick', 0);
      await checkRoom(2.1144, 1.20);
    }
    // Leave the controller outside the instant-grab range. One sustained
    // squeeze must complete the pull without a second press.
    await page.evaluate(hand => {
      const { room, game } = window.__rift;
      const p = room.arena.localToWorld(game.ship.pos.clone());
      window.quest.controllers[hand].position.set(p.x + (hand === 'left' ? -0.42 : 0.42), p.y, p.z);
    }, hand);
    await press('squeeze', 1);
    await page.waitForFunction(hand => {
      const { game } = window.__rift;
      return game.heldHand === hand && game.state === 'playing';
    }, hand);
    if (mode === 'vr') {
      await page.waitForFunction(() => !window.__rift.game.snap);
      const before = await page.evaluate(() => {
        const pos = window.__rift.game.ship.pos.toArray();
        // Both headset and controller return to the original tracking origin.
        window.quest.recenter();
        window.quest.position.y -= 0.9144;
        window.quest.controllers.right.position.y -= 0.9144;
        return pos;
      });
      await page.waitForFunction(() => Math.abs(window.__rift.game.headWorld.y - 1.20) < 0.001);
      assert.ok(await page.evaluate(pos => {
        const { game, room, THREE } = window.__rift;
        return game.state === 'playing' && game.heldHand === 'right' &&
          game.ship.pos.distanceTo(new THREE.Vector3(...pos)) < 0.001 &&
          Math.abs(room.virtualRoom.position.y) < 0.001;
      }, before), 'system reset preserves the grip and the calibrated floor during flight');
    }
    if (process.env.RIFT_STAGE === '4') {
      const other = hand === 'left' ? 'right' : 'left';
      await page.evaluate(() => { window.__rift.game.options.speed = 4; });
      await page.waitForFunction(() => {
        const { game } = window.__rift;
        if (!game.enemies.some(e => e.canHijack)) return false;
        game.options.speed = 1;
        return true;
      });
      await page.evaluate(other => window.quest.controllers[other].updateButtonValue('trigger', 1), other);
      await page.waitForFunction(() => !!window.__rift.game.boss?.wing);
      await page.evaluate(other => window.quest.controllers[other].updateButtonValue('trigger', 0), other);
      await page.waitForFunction(() => window.__rift.game.boss.wing.mode === 'escort');
      assert.ok(await page.evaluate(() => {
        const { game } = window.__rift;
        return game.boss.wing.model.parent === game.arena && game.deflector.cooldown > 0;
      }));
    }
    await press('trigger', 1);
    await page.waitForFunction(() => window.__rift.game.shots.live.length > 0);
    await press('trigger', 0);
    await press(bomb, 1);
    await page.waitForFunction(() => window.__rift.game.stats.bombsUsed === 1);
    await press(bomb, 0);
    await press(menu, 1);
    await page.waitForFunction(() => window.__rift.game.state === 'paused');
    await press(menu, 0);
    await page.waitForFunction(() => window.__rift.game.menu.visible);
    await press('squeeze', 0);
    await page.waitForFunction(() => !window.__rift.game.heldHand);
    await press('squeeze', 1);
    await page.waitForFunction(() => window.__rift.game.state === 'playing');
    if (mode === 'ar') {
      // Refresh real surfaces even if the session resets during combat.
      await page.evaluate(() => {
        window.quest.sem.trackedPlanes.add(window.wall);
        window.quest.recenter();
      });
      await page.waitForFunction(() => window.__rift.room.rifts.front.onWall);
      assert.equal(await page.evaluate(() => window.__rift.game.state), 'playing');
      await page.evaluate(() => window.quest.updateVisibilityState('visible-blurred'));
      await page.waitForFunction(() => window.__rift.game.state === 'paused' && !window.__rift.game.heldHand);
      await page.evaluate(() => window.quest.updateVisibilityState('visible'));
      await press('squeeze', 0);
      await page.waitForFunction(() => window.__rift.game.menu.visible);
      await press('squeeze', 1);
      await page.waitForFunction(() => window.__rift.game.state === 'playing');
    }
    await press('squeeze', 0);
    await page.waitForFunction(() => window.__rift.game.state === 'paused');
    await page.evaluate(() => window.__rift.renderer.xr.getSession().end());
    await page.waitForFunction(() => window.__rift.overlayVisible && !window.__rift.renderer.xr.isPresenting);
    if (mode === 'vr') {
      assert.deepEqual(await page.evaluate(() => window.__rift.room.virtualRoom.position.toArray()), [0, 0, 0]);
    }
    assert.deepEqual(errors, []);
    console.log('Quest 3 emulation OK', mode, hand);
  }
} finally {
  await browser.close();
  server.close();
}
