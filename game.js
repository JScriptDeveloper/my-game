// ---------- Setup ----------
const canvas = document.getElementById('screen');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;

// Player state is explicit to lock controls during explosion
const player = {
  x: W/2, y: H-40, w:22, h:12,
  speed: 220,
  state: 'ALIVE', // ALIVE | EXPLODING
  alive: true
};
let lives = 3, score = 0;
const playerBullets = [], enemyBullets = [];

const ENEMY_ROW_COUNTS = [2,6,8,10,10,10];
const CELL_X = 40, CELL_Y = 40;
const START_Y = 40;
const ENEMY_TYPES = [
  {name:'fighter', score:10},
  {name:'soldier', score:20},
  {name:'commander', score:30},
];

const STATE = {
  IN_FORMATION:'IN_FORMATION', DIVING:'DIVING', OFFSCREEN:'OFFSCREEN',
  REENTRY:'REENTRY', RETURNING:'RETURNING', EXPLODING:'EXPLODING'
};

let enemies = [];
let lastTime = performance.now();
let diveCooldown = 0;
const keys = {};
window.addEventListener('keydown', e => { if(e.code==='Space'){ e.preventDefault(); keys['Space']=true } else keys[e.code]=true });
window.addEventListener('keyup',   e => { if(e.code==='Space'){ keys['Space']=false } else keys[e.code]=false });

// ---------- Utility ----------
function clamp(v,a,b){ return Math.max(a, Math.min(b, v)); }
function rand(range){ return (Math.random()-0.5)*2*range; }
function choose(arr){ return arr[Math.floor(Math.random()*arr.length)]; }
const PLAYER_FIRE_RATE = 0.35;
let playerFireTimer = 0;

function spawnPlayerBullet(){ playerBullets.push({x:player.x, y:player.y-14, vy:-360, w:3, h:8}); }

// ---------- Enemy creation ----------
function buildEnemies(){
  enemies.length = 0;
  let yOffset = START_Y;
  for(let r=0;r<ENEMY_ROW_COUNTS.length;r++){
    const rowCount = ENEMY_ROW_COUNTS[r];
    const startX = (W - rowCount*CELL_X)/2 + CELL_X/2;
    for(let c=0;c<rowCount;c++){
      const typeIdx = (r===0)?2: (r===1)?1 : (r===2)?1 : 0;
      enemies.push({
        id: enemies.length,
        row: r, col: c,
        type: ENEMY_TYPES[typeIdx],
        homeX: startX + c*CELL_X,
        homeY: yOffset,
        x: startX + c*CELL_X,
        y: yOffset,
        w: 22, h:16,
        state: STATE.IN_FORMATION,
        stateTimer: Math.random()*0.6,
        dive: null,
        oscillOffset: Math.random()*Math.PI*2,
        vx: 0, vy: 0,
        // bug-specific parameters
        bugScale: 0.9 + Math.random()*0.4,
        wingPhase: Math.random()*Math.PI*2,
        antennaPhase: Math.random()*Math.PI*2,
        hueShift: (r*18) + Math.random()*12
      });
    }
    yOffset += CELL_Y;
  }
}
buildEnemies();

// ---------- Dive behavior parameters ----------
const VERTICAL_SPEED_SWOOP = 140;
const VERTICAL_SPEED_BEZIER_FALLBACK = 220;
const HORIZ_SPEED_MAX = 140;
const MAX_SIMULTANEOUS = 1;
const ESCORT_DELAY_MAX = 0.4;

// ---------- Bezier helper ----------
function bezierPoint(t,p0,p1,p2,p3){
  const u = 1-t;
  return {
    x: u*u*u*p0.x + 3*u*u*t*p1.x + 3*u*t*t*p2.x + t*t*t*p3.x,
    y: u*u*u*p0.y + 3*u*u*t*p1.y + 3*u*t*t*p2.y + t*t*t*p3.y
  };
}

function findEscortsForLeader(leader){
  const escorts = enemies.filter(e => e.row===1 && e.state===STATE.IN_FORMATION);
  if(escorts.length === 0) return [];
  escorts.sort((a,b)=> Math.abs(a.homeX - leader.homeX) - Math.abs(b.homeX - leader.homeX));
  const chosen = [];
  for(const e of escorts){
    if(chosen.length===0) { chosen.push(e); continue; }
    if(Math.abs(e.homeX - chosen[0].homeX) < 1) continue;
    chosen.push(e);
    if(chosen.length>=2) break;
  }
  return chosen;
}

// ---------- Scheduling dives ----------
function scheduleDives(dt){
  diveCooldown -= dt;
  if(diveCooldown > 0) return;

  const active = enemies.filter(e => e.state===STATE.DIVING && (!e.dive || !e.dive.delay || e.dive.started)).length;
  const canStart = Math.max(0, MAX_SIMULTANEOUS - active);
  if(canStart <= 0){
    diveCooldown = 0.12;
    return;
  }

  const inFormation = enemies.filter(e => e.state===STATE.IN_FORMATION);
  if(inFormation.length === 0){
    diveCooldown = 0.12;
    return;
  }

  const leadersAlive = inFormation.filter(e => e.row===0);

  let pool;
  if(leadersAlive.length > 0){
    pool = inFormation.filter(e => e.row !== 1);
  } else {
    pool = inFormation.slice();
  }

  if(pool.length === 0){
    pool = inFormation.slice();
  }

  const spawnSecondQuick = Math.random() < 0.10;
  const spawnCount = spawnSecondQuick ? 2 : 1;

  for(let s=0;s<spawnCount;s++){
    const available = pool.filter(x => !x._reserved);
    if(available.length === 0) break;
    const pick = choose(available);
    pick._reserved = true;

    if(pick.row === 0){
      startDive(pick, choose(['flagship','swoop']), 0);

      const escorts = findEscortsForLeader(pick);
      if(escorts.length){
        for(let i=0;i<escorts.length;i++){
          const e = escorts[i];
          if(e._reserved) continue;
          e._reserved = true;
          const delay = Math.random()*ESCORT_DELAY_MAX * (0.25 + i*0.35);
          e.formationOffsetX = (i===0) ? -8 : 8;
          startDive(e, 'swoop', delay);
        }
      }
      diveCooldown = 0.9 + Math.random()*0.6;
      for(const z of enemies) delete z._reserved;
      return;
    } else {
      const delay = (s===0) ? 0 : (0.08 + Math.random()*0.28);
      startDive(pick, 'swoop', delay);
    }
  }

  for(const e of enemies) delete e._reserved;
  diveCooldown = 0.45 + Math.random()*0.6;
}

// start a dive on a given enemy. pattern 'swoop' or 'flagship'/'loop' (bezier)
function startDive(enemy, pattern='swoop', delay=0){
  enemy.state = STATE.DIVING;
  enemy.stateTimer = 0;
  if(typeof enemy.formationOffsetX === 'undefined') enemy.formationOffsetX = 0;

  if(pattern === 'swoop'){
    enemy.dive = {
      pattern: 'swoop',
      startX: enemy.x,
      startY: enemy.y,
      delay: delay || 0,
      started: (delay===0),
      vx: 0, vy: VERTICAL_SPEED_SWOOP,
      driftDir: Math.random() < 0.5 ? -1 : 1,
      driftTimer: 0,
      lastDesiredSign: 0
    };
    enemy.vx = (Math.random()-0.5) * 20;
    enemy.vy = VERTICAL_SPEED_SWOOP;
  } else {
    const startX = enemy.x, startY = enemy.y;
    const aimX = clamp(player.x + (Math.random()-0.5)*80, 20, W-20);
    const aimY = H-40;
    const duration = pattern==='flagship' ? 2.1 : 1.6 + Math.random()*0.7;
    const cp1 = { x: startX + (aimX-startX)*0.25 + rand(60), y: startY + 40 + Math.random()*20 };
    const cp2 = { x: startX + (aimX-startX)*0.6 + rand(100), y: startY + 120 + Math.random()*40 };
    const end = { x: aimX, y: aimY + Math.random()*60 };
    enemy.dive = { pattern, duration, t0:0, cp1, cp2, startX, startY, end };
  }
}

// ---------- Update enemies ----------
function updateEnemies(dt){
  for(const e of enemies){
    if(!e.state) continue;
    e.stateTimer += dt;

    switch(e.state){
      case STATE.IN_FORMATION:
        e.x = e.homeX + Math.sin((performance.now()/1000)*1.1 + e.oscillOffset) * 8;
        e.y = e.homeY + Math.sin((performance.now()/1000)*0.9 + e.oscillOffset*0.5) * 4;
        e.wingPhase += dt * 6;
        e.antennaPhase += dt * 3;
        break;

      case STATE.DIVING:
        const d = e.dive;
        if(d && d.delay && !d.started){
          d.delay -= dt;
          if(d.delay <= 0){
            d.started = true;
            d.targetXAtStart = clamp(player.x, 20, W-20);
            e.vx = (Math.random()-0.5) * 20;
          } else {
            e.wingPhase += dt * 8;
            e.antennaPhase += dt * 4;
            continue;
          }
        }

        if(d.pattern === 'swoop'){
          e.y += VERTICAL_SPEED_SWOOP * dt;
          const dx = player.x - e.x;
          let desiredVx = 0;
          if(Math.abs(dx) > 6){
            desiredVx = clamp(dx / 120 * HORIZ_SPEED_MAX, -HORIZ_SPEED_MAX, HORIZ_SPEED_MAX);
          } else {
            desiredVx = 0;
          }

          const desiredSign = Math.sign(desiredVx);
          if(d.lastDesiredSign === 0) d.lastDesiredSign = desiredSign;
          if(desiredSign !== 0 && desiredSign !== d.lastDesiredSign){
            d.driftTimer = 0.12 + Math.random()*0.16;
            d.lastDesiredSign = desiredSign;
            d.driftDir = desiredSign || d.driftDir;
          }

          let driftDisp = 0;
          if(d.driftTimer > 0){
            d.driftTimer -= dt;
            const driftStrength = (d.driftTimer / 0.28);
            driftDisp = d.driftDir * (110 * driftStrength) * dt;
          }

          const horizDisp = desiredVx * dt + driftDisp;

          if(e.formationOffsetX && !d._formationApplied){
            e.x += e.formationOffsetX;
            d._formationApplied = true;
          }

          e.x += horizDisp;

          if(e.x < 16) e.x = 16;
          if(e.x > W-16) e.x = W-16;

          e.wingPhase += dt * 12;
          e.antennaPhase += dt * 6;

          if(e.y > H-140 && Math.random() < 0.045){
            enemyBullets.push({ x: e.x, y: e.y + 12, vy: 200 + Math.random()*80, w:3, h:8 });
          }

          if(e.y > H + 24){
            e.state = STATE.OFFSCREEN;
            e.stateTimer = 0;
            e.dive = null;
            e.vx = 0; e.vy = 0;
            delete e.formationOffsetX;
          }

          if(player.alive && Math.abs(e.x - player.x) < 18 && Math.abs(e.y - player.y) < 12){
            playerHit();
            e.state = STATE.EXPLODING;
            e.stateTimer = 0;
            delete e.formationOffsetX;
          }

        } else {
          d.t0 += dt / d.duration;
          const t2 = d.t0;
          if(t2 <= 1){
            const p = bezierPoint(t2, {x:d.startX, y:d.startY}, d.cp1, d.cp2, d.end);
            e.x = p.x; e.y = p.y;
            e.wingPhase += dt * 10;
            e.antennaPhase += dt * 5;
            if(e.y > H-140 && Math.random() < 0.05){
              enemyBullets.push({ x: e.x, y: e.y + 12, vy: 200 + Math.random()*80, w:3, h:8 });
            }
          } else {
            e.y += VERTICAL_SPEED_BEZIER_FALLBACK * dt;
            e.wingPhase += dt * 8;
            e.antennaPhase += dt * 4;
          }
          if(e.y > H + 20){
            e.state = STATE.OFFSCREEN;
            e.stateTimer = 0;
            e.dive = null;
            delete e.formationOffsetX;
          }
        }
        break;

      case STATE.OFFSCREEN:
        if(e.stateTimer > 0.22 + Math.random()*0.18){
          e.state = STATE.REENTRY;
          e.y = -20;
          e.x = clamp(e.x + (Math.random()-0.5)*30, 20, W-20);
          e.stateTimer = 0;
        }
        break;

      case STATE.REENTRY:
        e.y += 140 * dt;
        e.wingPhase += dt * 6;
        e.antennaPhase += dt * 3;
        if(e.y > e.homeY - 30){
          e.state = STATE.RETURNING;
          e.stateTimer = 0;
        }
        break;

      case STATE.RETURNING:
        const speed = 220;
        const dx2 = e.homeX - e.x, dy2 = e.homeY - e.y;
        const dist = Math.hypot(dx2, dy2);
        if(dist < 6){
          e.x = e.homeX; e.y = e.homeY;
          e.state = STATE.IN_FORMATION;
          e.stateTimer = 0;
          e.dive = null;
          e.vx = 0; e.vy = 0;
          delete e.formationOffsetX;
        } else {
          e.x += (dx2/dist) * speed * dt + Math.sin((e.stateTimer*6) + e.col) * 6 * dt;
          e.y += (dy2/dist) * speed * dt;
          e.wingPhase += dt * 6;
          e.antennaPhase += dt * 3;
        }
        break;

      case STATE.EXPLODING:
        if(e.stateTimer === 0){
          spawnExplosion(e.x, e.y, 1.0, 'enemy');
        }
        if(e.stateTimer > 0.6) {
          e.state = null;
        }
        break;
    }
  }
}

// ---------- Bullets & collisions ----------
function updateBullets(dt){
  for(const b of playerBullets) b.y += b.vy * dt;
  for(const b of enemyBullets) b.y += b.vy * dt;

  // player bullets -> enemies
  for(let i=playerBullets.length-1;i>=0;i--){
    const b = playerBullets[i];
    if(b.y < -10){ playerBullets.splice(i,1); continue; }
    for(const e of enemies){
      if(!e.state || e.state===STATE.EXPLODING || e.state===STATE.OFFSCREEN) continue;
      if(Math.abs(b.x - e.x) < 14 && Math.abs(b.y - e.y) < 10){
        playerBullets.splice(i,1);

        // Bonus scoring while diving
        let pts = e.type.score;
        if(e.state === STATE.DIVING){
          if(e.row === 0) pts += 50;
          else if(e.row === 1) pts += 30;
        }
        score += pts;

        // Spawn an independent explosion and mark enemy exploding
        e.state = STATE.EXPLODING;
        e.stateTimer = 0;
        spawnExplosion(e.x, e.y, 1.0, 'enemy');
        break;
      }
    }
  }

  // enemy bullets -> player
  for(let i=enemyBullets.length-1;i>=0;i--){
    const b = enemyBullets[i];
    if(b.y > H+20){ enemyBullets.splice(i,1); continue; }
    if(player.state === 'ALIVE' && Math.abs(b.x - player.x) < 18 && Math.abs(b.y - player.y) < 12){
      enemyBullets.splice(i,1);
      playerHit();
      break;
    }
  }
}

// ---------- Player hit / death ----------
function playerHit(){
  if(player.state !== 'ALIVE') return;
  lives--;
  player.state = 'EXPLODING';
  player.alive = false;

  // Lock the explosion to the hit position
  playerExplosion = spawnExplosion(player.x, player.y, 1.25, 'player');

  // After a delay, respawn if lives remain
  setTimeout(() => {
    if(lives>0){
      player.x = W/2; player.y = H-40;
      player.state = 'ALIVE'; player.alive = true;
    }
  }, 1000);
}

// --- Add these globals somewhere near your player setup ---
let mobileLeft = false;
let mobileRight = false;
let mobileFire = false;

// --- Hook up mobile buttons (touch + mouse for flexibility) ---
const btnLeft = document.getElementById("btnLeft");
const btnRight = document.getElementById("btnRight");
const btnFire = document.getElementById("btnFire");

function pressLeft(e){ e.preventDefault(); mobileLeft = true; }
function releaseLeft(e){ e.preventDefault(); mobileLeft = false; }
btnLeft.addEventListener("touchstart", pressLeft);
btnLeft.addEventListener("touchend", releaseLeft);
btnLeft.addEventListener("mousedown", pressLeft);
btnLeft.addEventListener("mouseup", releaseLeft);

function pressRight(e){ e.preventDefault(); mobileRight = true; }
function releaseRight(e){ e.preventDefault(); mobileRight = false; }
btnRight.addEventListener("touchstart", pressRight);
btnRight.addEventListener("touchend", releaseRight);
btnRight.addEventListener("mousedown", pressRight);
btnRight.addEventListener("mouseup", releaseRight);

function pressFire(e){ e.preventDefault(); mobileFire = true; }
function releaseFire(e){ e.preventDefault(); mobileFire = false; }
btnFire.addEventListener("touchstart", pressFire);
btnFire.addEventListener("touchend", releaseFire);
btnFire.addEventListener("mousedown", pressFire);
btnFire.addEventListener("mouseup", releaseFire);

// ---------- Player update ----------
function updatePlayer(dt){
  // Disable movement while exploding
  if(player.state !== 'ALIVE') return;

  // Movement: keyboard OR mobile flags
  if(keys['ArrowLeft'] || mobileLeft) player.x -= player.speed * dt;
  if(keys['ArrowRight'] || mobileRight) player.x += player.speed * dt;
  player.x = clamp(player.x, 20, W-20);

  // Fire: keyboard OR mobile flag
  playerFireTimer -= dt;
  if((keys['Space'] || mobileFire) && playerFireTimer <= 0 && player.alive && playerBullets.length===0){
    spawnPlayerBullet();
    playerFireTimer = PLAYER_FIRE_RATE;
    mobileFire = false; // optional: single-shot per tap
  }
}

// ---------- Starfield (single declaration) ----------
const starsNear = Array.from({length:120}, () => ({ x: Math.random()*W, y: Math.random()*H, r: Math.random()*0.6 + 0.4 }));
const starsFar  = Array.from({length:140}, () => ({ x: Math.random()*W, y: Math.random()*H, r: Math.random()*1.2 + 0.4 }));

function drawStars(dt){
  ctx.fillStyle = 'rgba(170,170,255,0.35)';
  for(const s of starsFar){
    ctx.fillRect(Math.floor(s.x), Math.floor(s.y), s.r, s.r);
    s.y += 14 * dt;
    if(s.y > H) s.y -= H;
  }
  ctx.fillStyle = 'rgba(240,240,255,0.95)';
  for(const s of starsNear){
    ctx.fillRect(Math.floor(s.x), Math.floor(s.y), s.r, s.r);
    s.y += 22 * dt;
    if(s.y > H) s.y -= H;
  }
}

// ---------- Procedural bug draw (guarded) ----------
function drawBug(e, now){
  try {
    if (!ctx || !e) return;
    const x = Number.isFinite(e.x) ? e.x : 0;
    const y = Number.isFinite(e.y) ? e.y : 0;
    const scale = (typeof e.bugScale === 'number' && isFinite(e.bugScale)) ? e.bugScale : 1;
    const wingPhase = (typeof e.wingPhase === 'number' ? e.wingPhase : 0);
    const antennaPhase = (typeof e.antennaPhase === 'number' ? e.antennaPhase : 0);
    const row = Number.isFinite(e.row) ? e.row : 2;
    const hueShift = Number.isFinite(e.hueShift) ? e.hueShift : 0;

    const t = (now || performance.now()) / 1000;
    const wingFlap = Math.max(0, Math.sin(wingPhase + t*6) * 0.6 + 0.6);
    const antennaTwitch = Math.sin(antennaPhase + t*4) * 0.6;

    const baseHue = 20 + hueShift;
    const hue = Math.round(baseHue + row * 6);
    const bodyColor = `hsl(${hue}, 80%, ${Math.max(20, 45 - row*2)}%)`;
    const accent = `hsl(${hue+30}, 85%, ${Math.max(55, 75 - row*3)}%)`;
    const wingColor = 'rgba(220,220,255,0.9)';
    const strokeColor = 'rgba(0,0,0,0.6)';

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);

    // wings
    ctx.save();
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = wingColor;
    ctx.beginPath();
    ctx.moveTo(-6, -2);
    ctx.quadraticCurveTo(-18 - 8*wingFlap, -14 - 6*wingFlap, -6, 6);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(6, -2);
    ctx.quadraticCurveTo(18 + 8*wingFlap, -14 - 6*wingFlap, 6, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // body main
    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    if (ctx.ellipse) ctx.ellipse(0, 2, 10, 6, 0, 0, Math.PI*2);
    else ctx.arc(0,2,8,0,Math.PI*2);
    ctx.fill();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // middle shadow
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.beginPath();
    if (ctx.ellipse) ctx.ellipse(-2, -2, 8, 5, -0.15, 0, Math.PI*2);
    else ctx.arc(-2,-2,6,0,Math.PI*2);
    ctx.fill();

    // head
    ctx.beginPath();
    ctx.fillStyle = accent;
    if (ctx.ellipse) ctx.ellipse(6, -6, 6, 5, -0.2, 0, Math.PI*2);
    else ctx.arc(6,-6,5,0,Math.PI*2);
    ctx.fill();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 0.6;
    ctx.stroke();

    // mandibles
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(8, -4);
    ctx.lineTo(12, -2);
    ctx.moveTo(8, -4);
    ctx.lineTo(12, -6);
    ctx.stroke();

    // legs
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 1.0;
    for (let i = 0; i < 3; i++) {
      const yOff = -2 + i * 3;
      const legSwing = Math.sin(t * 6 + (e.col || 0) + i) * 3;
      ctx.beginPath();
      ctx.moveTo(-2 + i * 0.6, yOff);
      ctx.lineTo(-8 + i * 0.6 + legSwing * 0.2, yOff + 6 + i * 0.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(2 - i * 0.6, yOff);
      ctx.lineTo(8 - i * 0.6 + legSwing * 0.2, yOff + 6 + i * 0.6);
      ctx.stroke();
    }

    // antennae
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(8, -9);
    ctx.quadraticCurveTo(10 + antennaTwitch*2, -18 + antennaTwitch*2, 14 + antennaTwitch*3, -22 + antennaTwitch*1.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(8, -9);
    ctx.quadraticCurveTo(6 - antennaTwitch*2, -18 - antennaTwitch*2, 2 - antennaTwitch*3, -22 - antennaTwitch*1.5);
    ctx.stroke();

    // eyes
    const eyeGlow = 0.6 + 0.4 * Math.abs(Math.sin(t * 8 + (e.col || 0)));
    ctx.fillStyle = `rgba(255,255,255,${Math.min(1, eyeGlow)})`;
    ctx.beginPath(); ctx.arc(9, -8, 1.2, 0, Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.arc(5, -7, 1.0, 0, Math.PI*2); ctx.fill();

    ctx.restore();
  } catch (err) {
    try { console.error('drawBug error', err); } catch(e){}
  }
}

// ---------- Comic explosion system ----------
const explosions = [];
let playerExplosion = null;

function spawnExplosion(x,y,scale=1,type='enemy'){
  const duration = type==='player'?1.1:0.8;
  const shards=[], sparks=[], clouds=[];
  const shardCount = type==='player'?28:18;
  const puffCount = 6 + Math.floor(Math.random()*4); // 6–9 puffs

  // shards
  for(let i=0;i<shardCount;i++){
    const a=Math.random()*Math.PI*2;
    const sp=(type==='player'?160:120)+Math.random()*60;
    shards.push({x,y,a,vx:Math.cos(a)*sp,vy:Math.sin(a)*sp,life:0.5+Math.random()*0.4,r:1+Math.random()*2,hue:30+Math.random()*30});
  }

  // sparks
  for(let i=0;i<14;i++){
    const a=Math.random()*Math.PI*2;
    const sp=100+Math.random()*120;
    sparks.push({x,y,a,vx:Math.cos(a)*sp,vy:Math.sin(a)*sp,life:0.35+Math.random()*0.25,hue:45+Math.random()*30});
  }

  // cloud puffs
  for(let i=0;i<puffCount;i++){
    clouds.push({
      x: x + rand(12), y: y + rand(12),
      r: 10 + Math.random()*14,
      alpha: 0.8,
      growth: 40 + Math.random()*30,
      fade: 0.6 + Math.random()*0.3,
      hue: 30 + Math.random()*20
    });
  }

  const e={x,y,scale:scale*0.5,type,duration,t:0,shards,sparks,clouds};
  explosions.push(e);
  if(type==='player') playerExplosion=e;
  return e;
}

function updateExplosions(dt){
  for(let i=explosions.length-1;i>=0;i--){
    const e=explosions[i]; e.t+=dt;
    // shards
    for(const s of e.shards){ s.life-=dt; s.x+=s.vx*dt; s.y+=s.vy*dt; s.vy+=100*dt*0.2; }
    e.shards=e.shards.filter(s=>s.life>0);

    // sparks
    for(const sp of e.sparks){ sp.life-=dt; sp.x+=sp.vx*dt; sp.y+=sp.vy*dt; sp.vx*=0.98; sp.vy*=0.98; }
    e.sparks=e.sparks.filter(sp=>sp.life>0);

    // clouds expand and fade
    for(const c of e.clouds){
      c.r += c.growth*dt;
      c.alpha -= c.fade*dt;
    }
    e.clouds=e.clouds.filter(c=>c.alpha>0);

    if(e.t>=e.duration && e.shards.length===0 && e.sparks.length===0 && e.clouds.length===0){
      explosions.splice(i,1);
      if(playerExplosion===e) playerExplosion=null;
    }
  }
}

function drawExplosions(){
  for(const e of explosions){
    // cloud puffs
    for(const c of e.clouds){
      ctx.fillStyle=`hsla(${c.hue},40%,60%,${c.alpha})`;
      ctx.beginPath(); ctx.arc(c.x,c.y,c.r*e.scale,0,Math.PI*2); ctx.fill();
    }
    // shards
    for(const s of e.shards){
      const alpha=Math.max(0,s.life/0.8);
      ctx.save(); ctx.translate(s.x,s.y); ctx.rotate(s.a);
      ctx.fillStyle=`hsla(${s.hue},95%,60%,${alpha})`;
      ctx.fillRect(-s.r*0.5,-s.r*2,s.r,s.r*4);
      ctx.restore();
    }
    // sparks
    for(const sp of e.sparks){
      const alpha=Math.max(0,sp.life/0.4);
      ctx.fillStyle=`hsla(${sp.hue},100%,70%,${alpha})`;
      ctx.fillRect(sp.x,sp.y,2,2);
    }
  }
}

// ---------- Draw ----------
function draw(dt){
  ctx.clearRect(0,0,W,H);

  // starfield
  drawStars(dt);

  // explosions
  drawExplosions();

  // enemies
  const now = performance.now();
  for(const e of enemies){
    if(!e.state) continue;
    if(e.state === STATE.OFFSCREEN) continue;
    if(e.state === STATE.EXPLODING){
      // Enemy visuals handled by explosions; optional ember
      ctx.fillStyle = 'rgba(255,140,40,0.2)';
      ctx.beginPath(); ctx.arc(e.x, e.y, 6, 0, Math.PI*2); ctx.fill();
      continue;
    }
    drawBug(e, now);
  }

  // bullets
  ctx.fillStyle = '#fff';
  for(const b of playerBullets) ctx.fillRect(b.x-1, b.y-6, b.w, b.h);
  ctx.fillStyle = '#f44';
  for(const b of enemyBullets) ctx.fillRect(b.x-1, b.y, b.w, b.h);

  // player
  if(player.state === 'ALIVE'){
    ctx.save(); ctx.translate(player.x, player.y);
    ctx.fillStyle = '#0ff';
    ctx.beginPath(); ctx.moveTo(-11,6); ctx.lineTo(11,6); ctx.lineTo(0,-10); ctx.closePath(); ctx.fill();
    ctx.restore();
  } else {
    // optional glow at explosion center
    if(playerExplosion){
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath(); ctx.arc(playerExplosion.x, playerExplosion.y, 14, 0, Math.PI*2); ctx.fill();
    }
  }

  // HUD
  ctx.fillStyle = '#fff';
  ctx.font = '22px monospace';
  ctx.textAlign = 'left';
  ctx.fillText('SCORE: '+score, 10, 30);

  for(let i=0;i<lives;i++){
    ctx.save(); ctx.translate(10 + i*28, H-20);
    ctx.fillStyle = '#0aa';
    ctx.beginPath(); ctx.moveTo(-6,4); ctx.lineTo(6,4); ctx.lineTo(0,-5); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  if(lives <= 0){
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(0,0,W,H);
    ctx.fillStyle = '#fff'; ctx.font = '28px monospace'; ctx.textAlign='center';
    ctx.fillText('GAME OVER', W/2, H/2 - 10);
    ctx.font = '14px monospace';
    ctx.fillText('Press SPACE to restart', W/2, H/2 + 18);
  }
}

// ---------- Main loop ----------
function gameStep(now){
  const dt = Math.min(0.05, (now - lastTime)/1000);
  lastTime = now;
  if(lives > 0){
    scheduleDives(dt);
    updatePlayer(dt);
    updateEnemies(dt);
    updateBullets(dt);
    updateExplosions(dt);
  }

  // next wave
  if (enemies.every(e => !e.state)) {
    buildEnemies();
    playerBullets.length = 0;
    enemyBullets.length = 0;
    diveCooldown = 2.5;
  }

  draw(dt);

  // Start New Game
  if (lives <= 0 && keys['Space']) {
    restart();
    keys['Space'] = false;
  }
  requestAnimationFrame(gameStep);
}

// ---------- Restart ----------
function restart(){
  buildEnemies();
  player.x = W/2; player.y = H-40;
  player.state = 'ALIVE'; player.alive = true;
  lives = 3; score = 0;
  playerBullets.length = 0; enemyBullets.length = 0;
  explosions.length = 0; playerExplosion = null;
  diveCooldown = 0.6 + Math.random()*0.6;
}
restart();
requestAnimationFrame(gameStep);

// ---------- Restart ----------
function restart(){
  buildEnemies();
  player.x = W/2; 
  player.y = H-40;
  player.state = 'ALIVE'; 
  player.alive = true;
  lives = 3; 
  score = 0;
  playerBullets.length = 0; 
  enemyBullets.length = 0;
  explosions.length = 0; 
  playerExplosion = null;
  diveCooldown = 0.6 + Math.random()*0.6;
}

// initialize and start the loop
restart();
requestAnimationFrame(gameStep);