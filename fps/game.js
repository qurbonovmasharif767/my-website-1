/* global THREE */

(() => {
  const canvas = document.getElementById("c");
  const startOverlay = document.getElementById("start");
  const btnStart = document.getElementById("btn-start");
  const btnPause = document.getElementById("btn-pause");
  const btnFire = document.getElementById("btn-fire");
  const btnJump = document.getElementById("btn-jump");
  const joystick = document.getElementById("joystick");
  const joyStick = joystick.querySelector(".joy-stick");
  const hpEl = document.getElementById("hp");
  const scoreEl = document.getElementById("score");
  const webglWarning = document.getElementById("webgl-warning");

  const hasWebGL = (() => {
    try {
      const testCanvas = document.createElement("canvas");
      return !!(window.WebGLRenderingContext && (testCanvas.getContext("webgl") || testCanvas.getContext("experimental-webgl")));
    } catch {
      return false;
    }
  })();

  if (!hasWebGL) {
    webglWarning.hidden = false;
    btnStart.disabled = true;
  }

  const state = {
    running: false,
    paused: false,
    hp: 100,
    score: 0,
    keys: new Set(),
    fireQueued: false,
    yaw: 0,
    pitch: 0,
    move: { x: 0, y: 0 }, // x=str, y=fwd
    look: { x: 0, y: 0 },
    onGround: true,
    velocityY: 0,
    lastT: performance.now(),
  };

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x050b16, 1);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x050b16, 10, 90);

  const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 200);
  camera.position.set(0, 1.7, 6);

  const sun = new THREE.DirectionalLight(0xffffff, 1.0);
  sun.position.set(6, 10, 6);
  scene.add(sun);
  scene.add(new THREE.AmbientLight(0x89b3ff, 0.25));

  const floorGeo = new THREE.PlaneGeometry(200, 200, 1, 1);
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x0b1024, roughness: 1, metalness: 0 });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = false;
  scene.add(floor);

  const grid = new THREE.GridHelper(200, 100, 0x1b2a4a, 0x0b1a35);
  grid.position.y = 0.01;
  scene.add(grid);

  const wallMat = new THREE.MeshStandardMaterial({ color: 0x111a33, roughness: 0.9, metalness: 0.05 });
  const walls = [];
  const addWall = (x, z, w, h, d) => {
    const g = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Mesh(g, wallMat);
    m.position.set(x, h / 2, z);
    scene.add(m);
    walls.push(m);
  };

  // Simple arena
  addWall(0, -18, 36, 3, 1);
  addWall(0, 18, 36, 3, 1);
  addWall(-18, 0, 1, 3, 36);
  addWall(18, 0, 1, 3, 36);
  addWall(0, 0, 6, 2.5, 2.5);
  addWall(-7, 6, 3, 2.5, 3);
  addWall(9, -8, 4, 2.5, 2);

  const targetMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.6, metalness: 0.1 });
  const targetHitMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.7, metalness: 0.1 });
  const targets = [];

  const rand = (min, max) => min + Math.random() * (max - min);

  const spawnTarget = () => {
    const size = rand(0.7, 1.2);
    const g = new THREE.BoxGeometry(size, size, size);
    const m = new THREE.Mesh(g, targetMat.clone());
    m.position.set(rand(-14, 14), size / 2, rand(-14, 14));
    m.userData.hp = 2;
    m.userData.baseY = m.position.y;
    m.userData.phase = Math.random() * Math.PI * 2;
    scene.add(m);
    targets.push(m);
  };

  for (let i = 0; i < 10; i++) spawnTarget();

  const raycaster = new THREE.Raycaster();
  const tmpEuler = new THREE.Euler(0, 0, 0, "YXZ");
  const worldForward = new THREE.Vector3();
  const worldRight = new THREE.Vector3();
  const v3 = new THREE.Vector3();

  const setSize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  window.addEventListener("resize", setSize);
  setSize();

  const updateHud = () => {
    hpEl.textContent = String(state.hp);
    scoreEl.textContent = String(state.score);
    hpEl.style.color = state.hp <= 25 ? "rgba(239,68,68,0.95)" : "rgba(229,231,235,0.95)";
  };
  updateHud();

  const queueFire = () => {
    if (!state.running || state.paused) return;
    state.fireQueued = true;
  };

  // Keyboard
  window.addEventListener("keydown", (e) => {
    if (["INPUT", "TEXTAREA"].includes((e.target && e.target.tagName) || "")) return;
    state.keys.add(e.code);
    if (e.code === "Space") e.preventDefault();
    if (e.code === "KeyP") togglePause();
    if (e.code === "Enter") queueFire();
  });
  window.addEventListener("keyup", (e) => state.keys.delete(e.code));

  // Pointer lock mouse look (desktop)
  const onMouseMove = (e) => {
    if (!state.running || state.paused) return;
    if (document.pointerLockElement !== canvas) return;
    const dx = e.movementX || 0;
    const dy = e.movementY || 0;
    state.yaw -= dx * 0.0022;
    state.pitch -= dy * 0.0022;
    state.pitch = clamp(state.pitch, -1.25, 1.25);
  };
  document.addEventListener("mousemove", onMouseMove);

  canvas.addEventListener("click", () => {
    if (!state.running || state.paused) return;
    if (document.pointerLockElement !== canvas && canvas.requestPointerLock) canvas.requestPointerLock();
  });

  // Touch look (right side drag)
  let lookPointerId = null;
  let lastLookX = 0;
  let lastLookY = 0;

  const isTouchLookArea = (clientX) => clientX > window.innerWidth * 0.45;

  window.addEventListener(
    "pointerdown",
    (e) => {
      if (!state.running || state.paused) return;
      if (e.pointerType !== "touch") return;
      if (lookPointerId !== null) return;
      if (!isTouchLookArea(e.clientX)) return;
      lookPointerId = e.pointerId;
      lastLookX = e.clientX;
      lastLookY = e.clientY;
    },
    { passive: true },
  );

  window.addEventListener(
    "pointermove",
    (e) => {
      if (lookPointerId !== e.pointerId) return;
      if (!state.running || state.paused) return;
      const dx = e.clientX - lastLookX;
      const dy = e.clientY - lastLookY;
      lastLookX = e.clientX;
      lastLookY = e.clientY;
      state.yaw -= dx * 0.004;
      state.pitch -= dy * 0.004;
      state.pitch = clamp(state.pitch, -1.25, 1.25);
    },
    { passive: true },
  );

  const clearLookPointer = (e) => {
    if (lookPointerId === e.pointerId) lookPointerId = null;
  };
  window.addEventListener("pointerup", clearLookPointer, { passive: true });
  window.addEventListener("pointercancel", clearLookPointer, { passive: true });

  // Joystick (left movement)
  let joyPointerId = null;
  let joyCenter = { x: 0, y: 0 };
  const joyRadius = 70;

  const setJoyVisual = (nx, ny) => {
    const x = clamp(nx, -1, 1) * joyRadius * 0.55;
    const y = clamp(ny, -1, 1) * joyRadius * 0.55;
    joyStick.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
  };

  const resetJoy = () => {
    state.move.x = 0;
    state.move.y = 0;
    setJoyVisual(0, 0);
  };

  joystick.addEventListener(
    "pointerdown",
    (e) => {
      if (!state.running || state.paused) return;
      joyPointerId = e.pointerId;
      joystick.setPointerCapture(e.pointerId);
      const rect = joystick.getBoundingClientRect();
      joyCenter = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    },
    { passive: true },
  );

  joystick.addEventListener(
    "pointermove",
    (e) => {
      if (joyPointerId !== e.pointerId) return;
      if (!state.running || state.paused) return;
      const dx = e.clientX - joyCenter.x;
      const dy = e.clientY - joyCenter.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const nx = dx / dist;
      const ny = dy / dist;
      const mag = clamp(dist / joyRadius, 0, 1);
      const mx = nx * mag;
      const my = ny * mag;
      // y is forward (negative screen y)
      state.move.x = mx;
      state.move.y = -my;
      setJoyVisual(mx, -my);
    },
    { passive: true },
  );

  const releaseJoy = (e) => {
    if (joyPointerId !== e.pointerId) return;
    joyPointerId = null;
    resetJoy();
  };
  joystick.addEventListener("pointerup", releaseJoy, { passive: true });
  joystick.addEventListener("pointercancel", releaseJoy, { passive: true });

  // Buttons
  btnFire.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    queueFire();
  });
  btnJump.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    jump();
  });

  const togglePause = () => {
    if (!state.running) return;
    state.paused = !state.paused;
    btnPause.textContent = state.paused ? "▶" : "⏸";
    btnPause.setAttribute("aria-label", state.paused ? "Resume" : "Pause");
    if (state.paused && document.pointerLockElement === canvas && document.exitPointerLock) document.exitPointerLock();
  };
  btnPause.addEventListener("click", togglePause);

  const jump = () => {
    if (!state.running || state.paused) return;
    if (!state.onGround) return;
    state.velocityY = 6.5;
    state.onGround = false;
  };

  const applyKeyboardMove = () => {
    const left = state.keys.has("KeyA") || state.keys.has("ArrowLeft");
    const right = state.keys.has("KeyD") || state.keys.has("ArrowRight");
    const fwd = state.keys.has("KeyW") || state.keys.has("ArrowUp");
    const back = state.keys.has("KeyS") || state.keys.has("ArrowDown");

    const mx = (right ? 1 : 0) - (left ? 1 : 0);
    const my = (fwd ? 1 : 0) - (back ? 1 : 0);

    // Mix with joystick input (take the larger magnitude per axis)
    state.move.x = Math.abs(state.move.x) > 0.05 ? state.move.x : mx;
    state.move.y = Math.abs(state.move.y) > 0.05 ? state.move.y : my;

    if (state.keys.has("Space")) jump();
    if (state.keys.has("Mouse0")) queueFire();
  };

  const hitEffect = (mesh) => {
    mesh.material = targetHitMat;
    setTimeout(() => {
      if (!mesh.parent) return;
      mesh.material = targetMat;
    }, 80);
  };

  const fire = () => {
    state.fireQueued = false;
    tmpEuler.set(state.pitch, state.yaw, 0);
    camera.quaternion.setFromEuler(tmpEuler);

    raycaster.setFromCamera({ x: 0, y: 0 }, camera);
    const hits = raycaster.intersectObjects(targets, false);
    if (!hits.length) return;
    const hit = hits[0].object;
    hitEffect(hit);
    hit.userData.hp -= 1;
    if (hit.userData.hp <= 0) {
      const idx = targets.indexOf(hit);
      if (idx >= 0) targets.splice(idx, 1);
      hit.parent && hit.parent.remove(hit);
      state.score += 1;
      updateHud();
      spawnTarget();
    }
  };

  const collideArena = (pos) => {
    // Keep player inside outer walls (simple clamp in XZ).
    pos.x = clamp(pos.x, -16.5, 16.5);
    pos.z = clamp(pos.z, -16.5, 16.5);

    // Very small local collision via raycasts against inner walls.
    const radius = 0.35;
    const dirs = [
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0, -1),
    ];
    for (const dir of dirs) {
      raycaster.set(new THREE.Vector3(pos.x, 1.0, pos.z), dir);
      raycaster.far = radius + 0.05;
      const hits = raycaster.intersectObjects(walls, false);
      if (hits.length) {
        // Push away along normal.
        pos.addScaledVector(dir, -(radius - hits[0].distance + 0.05));
      }
    }
  };

  const step = (tNow) => {
    const dt = clamp((tNow - state.lastT) / 1000, 0, 0.05);
    state.lastT = tNow;

    if (state.running && !state.paused) {
      applyKeyboardMove();

      tmpEuler.set(state.pitch, state.yaw, 0);
      camera.quaternion.setFromEuler(tmpEuler);

      const speed = 5.3;
      const fwd = worldForward.set(0, 0, -1).applyQuaternion(camera.quaternion);
      fwd.y = 0;
      fwd.normalize();
      const right = worldRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
      right.y = 0;
      right.normalize();

      const moveX = state.move.x;
      const moveY = state.move.y;
      const mag = clamp(Math.hypot(moveX, moveY), 0, 1);
      const sx = mag ? moveX / mag : 0;
      const sy = mag ? moveY / mag : 0;

      v3.copy(fwd).multiplyScalar(sy * speed * dt);
      camera.position.add(v3);
      v3.copy(right).multiplyScalar(sx * speed * dt);
      camera.position.add(v3);

      // Jump + gravity
      state.velocityY -= 14.5 * dt;
      camera.position.y += state.velocityY * dt;
      if (camera.position.y <= 1.7) {
        camera.position.y = 1.7;
        state.velocityY = 0;
        state.onGround = true;
      }

      collideArena(camera.position);

      // Animate targets
      for (const m of targets) {
        m.rotation.y += dt * 0.8;
        m.rotation.x += dt * 0.6;
        m.position.y = m.userData.baseY + Math.sin(tNow * 0.002 + m.userData.phase) * 0.12;
      }

      if (state.fireQueued) fire();
    }

    renderer.render(scene, camera);
    requestAnimationFrame(step);
  };

  const startGame = () => {
    if (!hasWebGL) return;
    state.running = true;
    state.paused = false;
    state.lastT = performance.now();
    startOverlay.style.display = "none";
    updateHud();

    // Best-effort: keep screen awake on mobile (where supported).
    if ("wakeLock" in navigator && navigator.wakeLock && navigator.wakeLock.request) {
      navigator.wakeLock.request("screen").catch(() => {});
    }
  };

  btnStart.addEventListener("click", startGame);

  // Begin render loop immediately so the overlay has a live background.
  requestAnimationFrame((t) => {
    state.lastT = t;
    step(t);
  });
})();
