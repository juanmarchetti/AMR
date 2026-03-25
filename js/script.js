document.addEventListener('DOMContentLoaded', () => {
    const themeCheckbox = document.getElementById('theme-checkbox');
    const menuCheckbox = document.getElementById('menu-checkbox');
    const body = document.body;

    // Check for saved theme
    if (localStorage.getItem('theme') === 'dark') {
        body.classList.add('dark-mode');
        if (themeCheckbox) themeCheckbox.checked = true;
    }

    // Theme Toggle Logic
    if (themeCheckbox) {
        themeCheckbox.addEventListener('change', () => {
            if (themeCheckbox.checked) {
                body.classList.add('dark-mode');
                localStorage.setItem('theme', 'dark');
            } else {
                body.classList.remove('dark-mode');
                localStorage.setItem('theme', 'light');
            }
        });
    }

    // Modal Logic
    const modalContainer = document.getElementById('modal-container');
    const modals = {
        carta: document.getElementById('modal-carta'),
        declaracion: document.getElementById('modal-declaracion'),
        confesion: document.getElementById('modal-confesion'),
        juego: document.getElementById('modal-juego')
    };

    const openModal = (type) => {
        modalContainer.classList.add('active');
        modals[type].classList.add('active');
        body.style.overflow = 'hidden'; // Prevent scroll
        if (type === 'juego') {
            initGame();
        }
    };

    const closeModal = () => {
        modalContainer.classList.remove('active');
        Object.values(modals).forEach(m => m.classList.remove('active'));
        body.style.overflow = '';
        if (currentGame) currentGame.stop();
    };

    // Button Listeners
    document.getElementById('btn-carta').addEventListener('click', () => openModal('carta'));
    document.getElementById('btn-declaracion').addEventListener('click', () => openModal('declaracion'));
    document.getElementById('btn-confesion').addEventListener('click', () => openModal('confesion'));
    document.getElementById('btn-juego').addEventListener('click', () => openModal('juego'));

    document.querySelectorAll('.close-modal').forEach(btn => {
        btn.addEventListener('click', closeModal);
    });

    // --- Cat Adventure Platformer Logic ---
    let currentGame = null;

    const ROMANTIC_PHRASES = [
        "Eres lo mejor que me ha pasado ❤️",
        "Te amo más que a nada en el mundo 💖",
        "Gracias por estar a mi lado, mi amor ✨",
        "Eres mi sol en días nublados ☀️",
        "A tu lado, la vida es una aventura hermosa 🗺️",
        "Mi corazón late solo por ti 💓",
        "Eres mi persona favorita en el universo 🌌",
        "Te elegiría una y mil veces más 🌹"
    ];

    class CatAdventure {
        constructor(canvasId) {
            this.canvas = document.getElementById(canvasId);
            this.ctx = this.canvas.getContext('2d');
            this.tileSize = 40;
            this.gravity = 0.6;
            this.friction = 0.8;
            this.jumpForce = -14;  // Increased from -12 for better playability
            this.hAccel = 1.2;     // Horizontal acceleration (px/frame)
            
            this.gameState = {
                score: 0,
                coins: 0,
                lives: 3,
                diamonds: 0,
                isPlaying: false,
                levelWidth: 5000,
                cameraX: 0
            };

            this.player = {
                x: 100, y: 100, width: 38, height: 40,
                vx: 0, vy: 0, grounded: false, facing: 1,
                safeX: 100, safeY: 100,
                // Mario-style game feel
                coyoteFrames: 0,   // grace period after walking off a ledge
                jumpBuffer: 0,     // queued jump if pressed just before landing
                invFrames: 0,      // invincibility frames after getting hit
            };

            this.keys = {};
            this.world = [];
            this.entities = [];
            this.animationId = null;

            this.initInput();
            this.resize();
            window.addEventListener('resize', () => this.resize());
            // Pre-calculate jump physics for the level generator
            this.calcPhysics();
        }

        /**
         * Derives the player's maximum jump height and horizontal distance
         * from the engine constants (gravity, jumpForce, hAccel, friction).
         * Results are stored in this.jp and used by generateLevel().
         */
        calcPhysics() {
            const vj = Math.abs(this.jumpForce);
            const g  = this.gravity;

            // Frames to reach the peak of the jump (vy = 0)
            const T_peak = vj / g;

            // Max height in pixels:  h = v0*t - ½*g*t²
            const maxHeightPx = vj * T_peak - 0.5 * g * T_peak * T_peak;

            // Total air time (symmetric arc)
            const T_air = T_peak * 2;

            // Terminal horizontal speed (asymptote of vx with given friction)
            const vTerminal = this.hAccel / (1 - this.friction);

            // Max horizontal distance during a jump.
            // 0.68 efficiency factor accounts for acceleration ramp-up from rest.
            const maxHorizPx = T_air * vTerminal * 0.68;

            const TS = this.tileSize;
            this.jp = {
                maxH: Math.floor(maxHeightPx / TS),   // e.g. 4 tiles
                maxW: Math.floor(maxHorizPx  / TS),   // e.g. 3 tiles
                // Safe values used for placement (1-tile margin from the physics limit)
                safeH: Math.max(1, Math.floor(maxHeightPx / TS) - 1),   // 3
                safeW: Math.max(2, Math.floor(maxHorizPx  / TS) - 1),   // 2
            };
        }

        initInput() {
            window.addEventListener('keydown', e => this.keys[e.code] = true);
            window.addEventListener('keyup', e => this.keys[e.code] = false);

            // Virtual Controls
            const setupCtrl = (id, key) => {
                const btn = document.getElementById(id);
                btn.addEventListener('mousedown', () => this.keys[key] = true);
                btn.addEventListener('mouseup', () => this.keys[key] = false);
                btn.addEventListener('touchstart', (e) => { e.preventDefault(); this.keys[key] = true; });
                btn.addEventListener('touchend', (e) => { e.preventDefault(); this.keys[key] = false; });
            };
            setupCtrl('ctrl-left', 'KeyA');
            setupCtrl('ctrl-right', 'KeyD');
            setupCtrl('ctrl-jump', 'Space');
        }

        resize() {
            const container = this.canvas.parentElement;
            this.canvas.width = container.clientWidth;
            this.canvas.height = container.clientHeight;
        }

        generateLevel() {
            this.world = [];
            this.entities = [];
            const TS = this.tileSize;
            const { safeH, safeW, maxH } = this.jp;

            // ── SKY WORLD: no ground floor – platforms float in the void ────────────
            // Tile-row coordinates (higher row # = lower on screen)
            const rows        = Math.floor(this.canvas.height / TS);
            const midRow      = Math.floor(rows / 2);          // vertical mid-point
            const minPlatRow  = 2;                             // highest platform row
            const maxPlatRow  = rows - 3;                      // lowest before void

            let cx  = 0;          // cursor x in TILE units
            let py  = midRow + 1; // current platform tile-row
            let diamonds = 0;

            // ── START PLATFORM (10 tiles, safe spawn) ────────────────────────────────
            const SP_W = 10;
            for (let i = 0; i < SP_W; i++) this.addTile(cx + i, py, 'ground');
            // Store for player spawn
            this.spawnTileY = py;
            // Welcome coins above start
            for (let i = 2; i < 6; i++) this.addEntity('coin', i * TS, (py - 2) * TS);
            cx = SP_W + 2;

            // ── PROCEDURAL PLATFORM CHAIN ────────────────────────────────────────────
            const SEGMENTS = 35;
            for (let seg = 0; seg < SEGMENTS; seg++) {
                // Platform width: 2-5 tiles
                const platW = 2 + Math.floor(Math.random() * 4);
                // Gap: 1–safeW tiles → always jumpable from the right edge of prev platform
                const gap   = 1 + Math.floor(Math.random() * Math.max(1, safeW));

                // Height variation: ±1 or ±2 tiles, clamped to screen
                const canUp   = py > minPlatRow + 1;
                const canDown = py < maxPlatRow - 1;
                let dy = 0;
                const r = Math.random();
                if      (canUp && canDown) dy = r < 0.40 ? -2 : r < 0.65 ? -1 : r < 0.80 ? 0 : r < 0.92 ? 1 : 2;
                else if (canUp)            dy = r < 0.70 ? -1 : r < 0.85 ? -2 : 0;
                else                       dy = r < 0.70 ?  1 : r < 0.85 ?  2 : 0;
                py = Math.max(minPlatRow, Math.min(maxPlatRow, py + dy));

                // Tile type alternates for variety
                const tileType = seg % 3 === 0 ? 'platform' : 'ground';
                for (let i = 0; i < platW; i++) this.addTile(cx + i, py, tileType);

                // ── Entities ────────────────────────────────────────────────────────

                // Goomba (not on tiny 2-tile platforms)
                if (platW >= 3 && Math.random() > 0.40) {
                    const dir = Math.random() > 0.5 ? 1.5 : -1.5;
                    this.addEntity('goomba', (cx + 1) * TS, (py - 1) * TS, { pvx: dir });
                }

                // Coins: float in an ARC above the platform (Mario arcs!)
                const arcLen   = Math.max(1, Math.min(platW, 1 + Math.floor(Math.random() * 3)));
                const arcStart = cx + Math.floor((platW - arcLen) / 2);
                for (let c = 0; c < arcLen; c++) {
                    // Arc peak is 1 tile higher than the sides
                    const arcOffset = (c === Math.floor(arcLen / 2)) ? 1 : 0;
                    this.addEntity('coin', (arcStart + c) * TS, (py - 2 - arcOffset) * TS);
                }

                // Diamond (rare)
                if (diamonds < 3 && Math.random() > 0.65) {
                    this.addEntity('diamond', (cx + Math.floor(platW / 2)) * TS, (py - 2) * TS);
                    diamonds++;
                }

                // Chest (very rare)
                if (Math.random() > 0.82) {
                    this.addEntity('chest', (cx + Math.floor(platW / 2)) * TS, (py - 1) * TS);
                }

                // Butterfly (flying enemy hovering above the platform)
                if (Math.random() > 0.75) {
                    this.addEntity('butterfly',
                        (cx + Math.floor(platW / 2)) * TS,
                        (py - 3) * TS);
                }

                // Advance cursor: gap is measured from RIGHT EDGE of this platform
                cx += platW + gap;
            }

            // ── GUARANTEE 3 DIAMONDS ─────────────────────────────────────────────────
            while (diamonds < 3) {
                for (let i = 0; i < 4; i++) this.addTile(cx + i, py, 'ground');
                this.addEntity('diamond', (cx + 2) * TS, (py - 2) * TS);
                cx += 5;
                diamonds++;
            }

            // ── FINAL CASTLE PLATFORM ────────────────────────────────────────────────
            for (let i = 0; i < 12; i++) this.addTile(cx + i, py, 'ground');
            this.addEntity('castle', (cx + 6) * TS, (py - 2) * TS);
            this.gameState.levelWidth = (cx + 14) * TS;
        }

        addTile(x, y, type) {
            this.world.push({ x: x * this.tileSize, y: y * this.tileSize, type });
        }

        addEntity(type, x, y, extra = {}) {
            this.entities.push({
                type, x, y, baseY: y,
                width: 36, height: 36,
                active: true, offset: 0,
                pvx: extra.pvx || 0, // patrol velocity for goomba
                ...extra
            });
        }

        update() {
            if (!this.gameState.isPlaying) return;

            // ── Invincibility countdown ─────────────────────────────────────
            if (this.player.invFrames > 0) this.player.invFrames--;

            // ── Horizontal input ────────────────────────────────────────────
            if (this.keys['KeyA'] || this.keys['ArrowLeft']) {
                this.player.vx -= this.hAccel;
                this.player.facing = -1;
            }
            if (this.keys['KeyD'] || this.keys['ArrowRight']) {
                this.player.vx += this.hAccel;
                this.player.facing = 1;
            }
            this.player.vx *= this.friction;

            // ── Coyote time: can jump for 7 frames after leaving ground ─────
            if (this.player.grounded) {
                this.player.coyoteFrames = 7;
            } else if (this.player.coyoteFrames > 0) {
                this.player.coyoteFrames--;
            }

            // ── Jump buffer: queue jump 8 frames early ──────────────────────
            const jumpPressed = this.keys['Space'] || this.keys['KeyW'] || this.keys['ArrowUp'];
            if (jumpPressed) {
                this.player.jumpBuffer = 8;
            } else if (this.player.jumpBuffer > 0) {
                this.player.jumpBuffer--;
            }

            // ── Execute jump (coyote + buffer) ──────────────────────────────
            if (this.player.jumpBuffer > 0 && this.player.coyoteFrames > 0) {
                this.player.vy = this.jumpForce;
                this.player.coyoteFrames = 0;
                this.player.jumpBuffer = 0;
                this.player.grounded = false;
            }

            // ── Variable jump height: cut jump if key released early ─────────
            if (this.player.vy < -3 && !jumpPressed) {
                this.player.vy *= 0.82;
            }

            this.player.vy += this.gravity;

            // ── Horizontal collision ────────────────────────────────────────
            this.player.x += this.player.vx;
            const pHalfH = this.player.height * 0.6; // only block if middle of player overlaps
            for (const tile of this.world) {
                if (tile.type !== 'ground' && tile.type !== 'platform') continue;
                if (!this.checkCollision(this.player, tile)) continue;
                // Only push out horizontally if the player's vertical center is within the tile
                const pMidY = this.player.y + this.player.height / 2;
                if (pMidY > tile.y + 4 && pMidY < tile.y + this.tileSize) {
                    if (this.player.vx > 0) {
                        this.player.x = tile.x - this.player.width;
                    } else if (this.player.vx < 0) {
                        this.player.x = tile.x + this.tileSize;
                    }
                    this.player.vx = 0;
                }
            }

            // ── Vertical collision ──────────────────────────────────────────
            this.player.y += this.player.vy;
            this.player.grounded = false;
            for (const tile of this.world) {
                if (!this.checkCollision(this.player, tile)) continue;
                if (tile.type === 'ground' || tile.type === 'platform') {
                    if (this.player.vy > 0) {
                        this.player.y = tile.y - this.player.height;
                        this.player.vy = 0;
                        this.player.grounded = true;
                        // Save safe point on ANY solid tile so sky-world respawns are correct
                        this.player.safeX = this.player.x;
                        this.player.safeY = this.player.y;
                    } else if (this.player.vy < 0) {
                        this.player.y = tile.y + this.tileSize;
                        this.player.vy = 0;
                    }
                } else if (tile.type === 'water') {
                    this.loseLife();
                    return;
                }
            }

            // ── Entity logic ────────────────────────────────────────────────
            this.entities.forEach(ent => {
                if (!ent.active) return;

                // Goomba patrol with LEDGE + WALL detection
                if (ent.type === 'goomba') {
                    ent.offset += 0.08;

                    // Check ahead BEFORE moving so the goomba never walks off an edge
                    const lookX    = ent.pvx > 0 ? ent.x + ent.width + 3 : ent.x - 3;
                    const belowY   = ent.y + ent.height + 6;    // just below feet
                    const wallMidY = ent.y + ent.height * 0.5;  // for wall check

                    let solidBelow = false;
                    let wallAhead  = false;

                    for (const tile of this.world) {
                        if (tile.type !== 'ground' && tile.type !== 'platform') continue;
                        const tx = tile.x, ty = tile.y, ts = this.tileSize;
                        // Tile directly below the look-ahead point?
                        if (lookX >= tx && lookX < tx + ts &&
                            belowY >= ty && belowY < ty + ts + 4) {
                            solidBelow = true;
                        }
                        // Tile at face level (wall)?
                        if (lookX >= tx && lookX < tx + ts &&
                            wallMidY >= ty && wallMidY < ty + ts) {
                            wallAhead = true;
                        }
                    }

                    // Reverse direction if ledge ahead OR wall in the way
                    if (!solidBelow || wallAhead) ent.pvx *= -1;

                    ent.x += ent.pvx;

                    // Also reverse at world boundaries
                    if (ent.x <= 0 || ent.x + ent.width >= this.gameState.levelWidth) ent.pvx *= -1;
                }

                // Butterfly hover
                if (ent.type === 'butterfly') {
                    ent.offset += 0.05;
                    ent.y = ent.baseY + Math.sin(ent.offset) * 22;
                }

                // Coin spin
                if (ent.type === 'coin') {
                    ent.offset += 0.06;
                    ent.y = ent.baseY + Math.sin(ent.offset * 2) * 4;
                }

                // Check collision with player
                if (this.player.invFrames === 0 || ent.type === 'coin' || ent.type === 'chest' || ent.type === 'diamond' || ent.type === 'castle') {
                    if (this.checkCollision(this.player, ent)) {
                        this.handleEntityCollision(ent);
                    }
                }
            });

            // ── Camera smooth follow ────────────────────────────────────────
            const targetCam = this.player.x - this.canvas.width / 2;
            this.gameState.cameraX += (targetCam - this.gameState.cameraX) * 0.1;
            this.gameState.cameraX = Math.max(0, Math.min(this.gameState.cameraX, this.gameState.levelWidth - this.canvas.width));

            // ── Fall detection ──────────────────────────────────────────────
            if (this.player.y > this.canvas.height + 100) this.loseLife();
        }

        handleEntityCollision(ent) {
            switch(ent.type) {

                case 'goomba': {
                    // ── STOMP: player falling onto enemy from above ──────────
                    const stompY = this.player.y + this.player.height;
                    const isStomp = this.player.vy > 1 && stompY < ent.y + ent.height * 0.55;
                    if (isStomp) {
                        ent.active = false;
                        this.player.vy = this.jumpForce * 0.45; // satisfying bounce
                        this.gameState.score += 150;
                        this.updateHUD();
                        this.showMessage('💥 +150 ¡Aplastado!');
                    } else {
                        // Side hit — lose a life, brief invincibility
                        ent.active = false;
                        this.loseLife();
                        setTimeout(() => { ent.active = true; }, 2800);
                    }
                    break;
                }

                case 'butterfly':
                    // Flying enemy — always dangerous, brief deactivation
                    ent.active = false;
                    this.loseLife();
                    setTimeout(() => { ent.active = true; ent.offset = 0; }, 2800);
                    break;

                case 'coin':
                    ent.active = false;
                    this.gameState.score += 10;
                    this.gameState.coins++;
                    this.updateHUD();
                    // No message — silent + fast like Mario coins
                    break;

                case 'chest':
                    ent.active = false;
                    this.gameState.score += 200;
                    this.updateHUD();
                    this.showMessage(ROMANTIC_PHRASES[Math.floor(Math.random() * ROMANTIC_PHRASES.length)] + ' +200✨');
                    break;

                case 'diamond':
                    ent.active = false;
                    this.gameState.diamonds++;
                    this.gameState.score += 500;
                    this.updateHUD();
                    this.showMessage(`💎 ¡Diamante ${this.gameState.diamonds}/3! +500 — Te amo.`);
                    break;

                case 'castle':
                    this.victory();
                    break;
            }
        }

        checkCollision(a, b) {
            return a.x < b.x + (b.width || this.tileSize) &&
                   a.x + a.width > b.x &&
                   a.y < b.y + (b.height || this.tileSize) &&
                   a.y + a.height > b.y;
        }

        loseLife() {
            if (this.player.invFrames > 0) return; // already invincible
            this.gameState.lives--;
            this.player.invFrames = 90; // ~1.5 sec invincibility
            this.updateHUD();
            if (this.gameState.lives <= 0) {
                this.gameOver();
            } else {
                this.player.x = this.player.safeX;
                this.player.y = this.player.safeY;
                this.player.vx = 0;
                this.player.vy = 0;
                this.showMessage('💔 \u00a1Ten cuidado, mi amor!');
            }
        }

        showMessage(text) {
            const el = document.getElementById('game-message');
            el.textContent = text;
            el.classList.add('active');
            setTimeout(() => el.classList.remove('active'), 3000);
        }

        drawEnvironment(isDark) {
            const now = Date.now();
            if (isDark) {
                // ── Night sky: twinkling stars ──────────────────────────────
                for (let i = 0; i < 35; i++) {
                    const twinkle = 0.3 + Math.sin(now * 0.002 + i * 1.7) * 0.35;
                    this.ctx.globalAlpha = twinkle;
                    this.ctx.fillStyle = '#ffffff';
                    const sx = (Math.sin(i * 2.3) * 0.5 + 0.5) * this.canvas.width;
                    const sy = (Math.cos(i * 1.4) * 0.5 + 0.5) * this.canvas.height * 0.75;
                    this.ctx.beginPath();
                    this.ctx.arc(sx, sy, 1 + (i % 3) * 0.5, 0, Math.PI * 2);
                    this.ctx.fill();
                }
                this.ctx.globalAlpha = 1;
                // Crescent moon
                this.ctx.fillStyle = '#fff9c4';
                this.ctx.beginPath();
                this.ctx.arc(this.canvas.width - 55, 48, 22, 0, Math.PI * 2);
                this.ctx.fill();
                this.ctx.fillStyle = '#0b0b2a'; // cut out crescent shape
                this.ctx.beginPath();
                this.ctx.arc(this.canvas.width - 44, 40, 18, 0, Math.PI * 2);
                this.ctx.fill();
            } else {
                // ── Day sky: sun + drifting canvas clouds ───────────────────
                // Sun with glow
                this.ctx.fillStyle = '#ffe040';
                this.ctx.beginPath();
                this.ctx.arc(65, 52, 26, 0, Math.PI * 2);
                this.ctx.fill();
                this.ctx.fillStyle = '#fff176';
                this.ctx.beginPath();
                this.ctx.arc(60, 46, 16, 0, Math.PI * 2);
                this.ctx.fill();

                // Clouds (drawn with canvas circles, not emoji)
                const drawCloud = (cx, cy, s) => {
                    this.ctx.fillStyle = 'rgba(255,255,255,0.92)';
                    [[0,10,18],[20,0,22],[44,4,17],[60,10,14]].forEach(([bx,by,r]) => {
                        this.ctx.beginPath();
                        this.ctx.arc(cx + bx * s, cy + by * s * 0.5, r * s, 0, Math.PI * 2);
                        this.ctx.fill();
                    });
                    // Underside shadow
                    this.ctx.fillStyle = 'rgba(200,220,255,0.35)';
                    this.ctx.beginPath();
                    this.ctx.arc(cx + 30 * s, cy + 12 * s, 20 * s, 0, Math.PI);
                    this.ctx.fill();
                };
                // Four clouds drifting at different speeds
                for (let i = 0; i < 4; i++) {
                    const speed = 8 + i * 4; // pixels/second
                    const cloudX = ((now * speed * 0.001 + i * 220) % (this.canvas.width + 180)) - 90;
                    drawCloud(cloudX, 35 + i * 28, 0.65 + i * 0.12);
                }
            }
        }

        updateHUD() {
            document.getElementById('score-display').innerHTML =
                `<i class="fa-solid fa-star me-1"></i> ${this.gameState.score}`;
            document.getElementById('diamonds-display').innerHTML =
                `<i class="fa-solid fa-gem me-1"></i> ${this.gameState.diamonds}/3`;
            document.getElementById('lives-display').innerHTML =
                `<i class="fa-solid fa-heart me-1"></i> ${this.gameState.lives}`;
        }

        draw() {
            const isDark = document.body.classList.contains('dark-mode');
            const now = Date.now();

            // ── Background gradient ─────────────────────────────────────────
            const grad = this.ctx.createLinearGradient(0, 0, 0, this.canvas.height);
            if (isDark) {
                grad.addColorStop(0, '#0b0b2a');
                grad.addColorStop(1, '#1a1a4e');
            } else {
                grad.addColorStop(0, '#4ec0f7');
                grad.addColorStop(1, '#a8e4f7');
            }
            this.ctx.fillStyle = grad;
            this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
            this.drawEnvironment(isDark);

            this.ctx.save();
            this.ctx.translate(-this.gameState.cameraX, 0);
            const TS = this.tileSize;

            // ── Tiles ───────────────────────────────────────────────────────
            this.world.forEach(t => {
                if (t.x + TS < this.gameState.cameraX || t.x > this.gameState.cameraX + this.canvas.width) return;

                if (t.type === 'ground') {
                    // ── Mario 1-style orange brick block ──────────────────────
                    this.ctx.fillStyle = '#c84800';
                    this.ctx.fillRect(t.x, t.y, TS, TS);
                    // Highlight edges (lighter top-left corner)
                    this.ctx.fillStyle = '#e8630f';
                    this.ctx.fillRect(t.x + 2, t.y + 2, TS - 4, 5);
                    this.ctx.fillRect(t.x + 2, t.y + 2, 5, TS - 4);
                    // Dark mortar lines to create brick pattern
                    this.ctx.fillStyle = '#7a2c00';
                    this.ctx.fillRect(t.x, t.y + TS - 2, TS, 2);              // bottom
                    this.ctx.fillRect(t.x + TS - 2, t.y, 2, TS);             // right
                    this.ctx.fillRect(t.x, t.y + Math.floor(TS / 2), TS, 2); // mid-H
                    // Staggered vertical mortar (classic brick offset)
                    this.ctx.fillRect(t.x + Math.floor(TS * 0.25), t.y, 2, Math.floor(TS / 2));
                    this.ctx.fillRect(t.x + Math.floor(TS * 0.75), t.y + Math.floor(TS / 2), 2, Math.ceil(TS / 2));

                } else if (t.type === 'platform') {
                    // ── Cloud platform (Mario 3 style) ────────────────────────
                    // Puffy white top
                    this.ctx.fillStyle = isDark ? 'rgba(150,80,230,0.7)' : 'rgba(255,255,255,0.92)';
                    this.ctx.fillRect(t.x, t.y + 2, TS, 10);
                    // Solid colored body
                    this.ctx.fillStyle = isDark ? '#6633aa' : '#b8e4ff';
                    this.ctx.fillRect(t.x, t.y + 10, TS, 12);
                    // Highlight on the puff
                    this.ctx.fillStyle = isDark ? 'rgba(200,150,255,0.6)' : 'rgba(255,255,255,0.8)';
                    this.ctx.fillRect(t.x + 3, t.y + 3, TS - 6, 5);
                    // Border
                    this.ctx.strokeStyle = isDark ? '#9955dd' : '#7bbfea';
                    this.ctx.lineWidth = 1.5;
                    this.ctx.strokeRect(t.x + 0.5, t.y + 2.5, TS - 1, 19);

                } else if (t.type === 'water') {
                    // ── Animated water (kept for compatibility) ───────────────
                    const wave = Math.sin(now * 0.003 + t.x * 0.05) * 3;
                    this.ctx.fillStyle = 'rgba(30, 144, 255, 0.5)';
                    this.ctx.fillRect(t.x, t.y + 10 + wave, TS, TS);
                    this.ctx.fillStyle = 'rgba(100, 200, 255, 0.4)';
                    this.ctx.fillRect(t.x, t.y + 10 + wave, TS, 8);
                }
            });

            // ── Entities ────────────────────────────────────────────────────
            this.ctx.textAlign = 'center';
            this.entities.forEach(ent => {
                if (!ent.active) return;

                if (ent.type === 'goomba') {
                    // Draw goomba as a canvas shape (like Mario goomba)
                    const ex = ent.x + ent.width / 2;
                    const ey = ent.y + ent.height;
                    const walkBob = Math.sin(ent.offset * 3) * 2;
                    // Body (brown mushroom)
                    this.ctx.fillStyle = '#8B4513';
                    this.ctx.beginPath();
                    this.ctx.ellipse(ex, ey - 14 + walkBob, 16, 14, 0, 0, Math.PI * 2);
                    this.ctx.fill();
                    // Cap shading
                    this.ctx.fillStyle = '#A0522D';
                    this.ctx.beginPath();
                    this.ctx.ellipse(ex - 3, ey - 18 + walkBob, 8, 6, -0.3, 0, Math.PI * 2);
                    this.ctx.fill();
                    // Eyes
                    this.ctx.fillStyle = '#fff';
                    this.ctx.beginPath();
                    this.ctx.ellipse(ex - 5, ey - 16 + walkBob, 4, 4, 0, 0, Math.PI * 2);
                    this.ctx.ellipse(ex + 5, ey - 16 + walkBob, 4, 4, 0, 0, Math.PI * 2);
                    this.ctx.fill();
                    this.ctx.fillStyle = '#111';
                    this.ctx.beginPath();
                    // Pupils shift in the direction of travel
                    const pd = ent.pvx > 0 ? 1.5 : -1.5;
                    this.ctx.ellipse(ex - 5 + pd, ey - 16 + walkBob, 2, 2.5, 0, 0, Math.PI * 2);
                    this.ctx.ellipse(ex + 5 + pd, ey - 16 + walkBob, 2, 2.5, 0, 0, Math.PI * 2);
                    this.ctx.fill();
                    // Feet
                    this.ctx.fillStyle = '#5C2C00';
                    this.ctx.fillRect(ex - 14 + (ent.pvx > 0 ? Math.sin(ent.offset*4)*4 : 0), ey - 5, 11, 6);
                    this.ctx.fillRect(ex + 3  + (ent.pvx < 0 ? Math.sin(ent.offset*4)*4 : 0), ey - 5, 11, 6);

                } else if (ent.type === 'coin') {
                    // Shiny spinning coin
                    const cx2 = ent.x + ent.width / 2;
                    const cy2 = ent.y + ent.height / 2;
                    const spin = Math.abs(Math.cos(ent.offset * 3));
                    const coinGrad = this.ctx.createRadialGradient(cx2 - 3, cy2 - 3, 1, cx2, cy2, 12);
                    coinGrad.addColorStop(0, '#ffe066');
                    coinGrad.addColorStop(1, '#c8860a');
                    this.ctx.fillStyle = coinGrad;
                    this.ctx.beginPath();
                    this.ctx.ellipse(cx2, cy2, 12 * spin + 1, 12, 0, 0, Math.PI * 2);
                    this.ctx.fill();
                    this.ctx.fillStyle = '#ffe89a';
                    this.ctx.font = 'bold 10px Arial';
                    if (spin > 0.5) this.ctx.fillText('$', cx2, cy2 + 4);

                } else {
                    // Emoji fallback for chest, diamond, castle, butterfly
                    const icons = { butterfly:'🦋', chest:'🎁', diamond:'💎', castle:'🏰' };
                    this.ctx.font = '30px Arial';
                    this.ctx.fillText(icons[ent.type] || '?', ent.x + ent.width / 2, ent.y + 30);
                }
            });

            // ── Player ──────────────────────────────────────────────────────
            // Blink when invincible
            const showPlayer = this.player.invFrames === 0 || Math.floor(this.player.invFrames / 5) % 2 === 0;
            if (showPlayer) {
                this.ctx.font = '40px Arial';
                this.ctx.save();
                // Squish: slightly squash on land, stretch on jump
                const squishY = this.player.grounded ? 0.88 : (this.player.vy < -5 ? 1.15 : 1);
                const squishX = this.player.grounded ? 1.12 : 1;
                this.ctx.translate(this.player.x + 19, this.player.y + 20);
                if (this.player.facing === -1) this.ctx.scale(-squishX, squishY);
                else this.ctx.scale(squishX, squishY);
                this.ctx.fillText('🐱', 0, 10);
                this.ctx.restore();
            }

            this.ctx.restore();
        }

        // FIX Bug #4: Separate game loop from draw; update() and draw() are now independent
        loop() {
            try {
                this.update();
                this.draw();
            } catch(e) {
                console.error('Game loop error:', e);
            }
            this.animationId = requestAnimationFrame(() => this.loop());
        }

        start() {
            this.gameState.lives = 3;
            this.gameState.diamonds = 0;
            this.gameState.score = 0;
            this.gameState.coins = 0;
            this.gameState.isPlaying = true;
            this.gameState.cameraX = 0;
            this.player.vx = 0;
            this.player.vy = 0;
            this.player.invFrames = 0;
            this.player.coyoteFrames = 0;
            this.player.jumpBuffer = 0;
            // generateLevel() sets this.spawnTileY – place player on top of start platform
            this.generateLevel();
            this.player.x = 2 * this.tileSize;
            this.player.y = (this.spawnTileY - 1) * this.tileSize - this.player.height;
            this.player.safeX = this.player.x;
            this.player.safeY = this.player.y;
            this.updateHUD();
            document.getElementById('game-start-screen').classList.remove('active');
            document.getElementById('game-over-screen').classList.remove('active');
            if (!this.animationId) this.loop();
        }

        victory() {
            this.gameState.isPlaying = false;
            document.getElementById('game-over-screen').querySelector('h3').textContent = '\u00a1Llegaste al Castillo! \ud83c\udff0';
            document.getElementById('game-over-screen').querySelector('p').textContent = 'Te Amo Mucho, Naori Mariceli \u2764\ufe0f';
            document.getElementById('final-score').textContent = `Puntos: ${this.gameState.score} | Diamantes: ${this.gameState.diamonds}/3`;
            document.getElementById('game-over-screen').classList.add('active');
        }

        gameOver() {
            this.gameState.isPlaying = false;
            document.getElementById('game-over-screen').querySelector('h3').textContent = '\u00a1Fin del Juego!';
            document.getElementById('game-over-screen').querySelector('p').textContent = 'No te rindas, mi amor.';
            document.getElementById('final-score').textContent = `Puntos: ${this.gameState.score} | Diamantes: ${this.gameState.diamonds}/3`;
            document.getElementById('game-over-screen').classList.add('active');
        }

        stop() {
            this.gameState.isPlaying = false;
            if (this.animationId) {
                cancelAnimationFrame(this.animationId);
                this.animationId = null;
            }
            // Clear canvas on stop
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        }
    }

    const initGame = () => {
        if (!currentGame) {
            currentGame = new CatAdventure('game-canvas');
            document.getElementById('start-game-btn').addEventListener('click', () => currentGame.start());
            document.getElementById('restart-game-btn').addEventListener('click', () => currentGame.start());
        }
    };

    modalContainer.addEventListener('click', (e) => {
        if (e.target === modalContainer) closeModal();
    });

    // Close menu when clicking a button (useful for mobile)
    const navButtons = document.querySelectorAll('.navegacion .btn');
    navButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            if (menuCheckbox) menuCheckbox.checked = false;
        });
    });

    // Declaration Tabs Logic
    const tabBtns = document.querySelectorAll('.tab-btn');
    const tabPanes = document.querySelectorAll('.tab-pane');

    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const tabId = btn.getAttribute('data-tab');
            
            tabBtns.forEach(b => b.classList.remove('active'));
            tabPanes.forEach(p => p.classList.remove('active'));

            btn.classList.add('active');
            document.getElementById(tabId).classList.add('active');
        });
    });

    // Lyrics Data
    const LYRICS_DATA = {
        "musica/Anduve - Cheo Gallego, Sebas R.mp4": "Anduve por el mundo buscando una respuesta... No sabía que la respuesta eras tú. Te amo, mi vida.",
        "musica/Cheo Gallego - Timidez.mp4": "La timidez me ganaba, pero mi amor por ti fue más fuerte. No puedo dejar de pensarte un segundo.",
        "musica/Xtreme - Te Extraño (Bachata).mp4": "Te extraño cada día, cada hora, cada minuto... Eres mi razón de ser y mi mayor tesoro.",
        "musica/videoplayback.mp4": "Esta canción me recuerda a lo especial que eres para mí. Gracias por existir, mi amor."
    };

    // Music Player Logic
    const musicPlayBtn = document.getElementById('music-play');
    const songSelect = document.getElementById('song-select');
    const lyricsOverlay = document.getElementById('lyrics-overlay');
    const lyricsText = document.getElementById('lyrics-text');
    const closeLyricsBtn = document.getElementById('close-lyrics');

    let audio = new Audio();
    let isPlaying = false;

    if (musicPlayBtn && songSelect) {
        musicPlayBtn.addEventListener('click', () => {
            const songPath = songSelect.value;
            if (!songPath) {
                alert('Por favor, selecciona una canción primero.');
                return;
            }

            if (!isPlaying) {
                // Check if we need to load a new source
                if (!audio.src.includes(encodeURI(songPath))) {
                    audio.src = songPath;
                    audio.load();
                }
                
                audio.play().then(() => {
                    isPlaying = true;
                    musicPlayBtn.innerHTML = '<i class="fa-solid fa-pause"></i>';
                    
                    // Show lyrics if they exist
                    if (lyricsOverlay && lyricsText && LYRICS_DATA[songPath]) {
                        lyricsText.textContent = LYRICS_DATA[songPath];
                        lyricsOverlay.classList.add('active');
                    }
                }).catch(error => {
                    console.error("Playback failed:", error);
                    alert("No se pudo reproducir la música.");
                });
            } else {
                audio.pause();
                isPlaying = false;
                musicPlayBtn.innerHTML = '<i class="fa-solid fa-play"></i>';
            }
        });
    }

    if (closeLyricsBtn && lyricsOverlay) {
        closeLyricsBtn.addEventListener('click', () => {
            lyricsOverlay.classList.remove('active');
        });
    }

    audio.addEventListener('ended', () => {
        isPlaying = false;
        if (musicPlayBtn) musicPlayBtn.innerHTML = '<i class="fa-solid fa-play"></i>';
        if (lyricsOverlay) lyricsOverlay.classList.remove('active');
    });
});
