/* ============================================================
   DEADEYE — Archery Range
   Bow draw mechanic (GSAP TweenMax) + a TARGET THAT MOVES,
   limited arrows, streak bonus, accuracy, persistent best,
   start / game-over screens, reset & play-again.
   No premium/dead plugins — the flight path is sampled from
   the live #arc with getPointAtLength.
   ============================================================ */

TweenMax.defaultEase = Linear.easeNone;

var SVGNS = "http://www.w3.org/2000/svg";
var XLINK = "http://www.w3.org/1999/xlink";

var svg      = document.querySelector("#game");
var arc      = document.querySelector("#arc");
var arrowsG  = document.querySelector(".arrows");
var fxLayer  = document.querySelector(".fx");
var targetEl = document.querySelector("#target");

var pivot       = { x: 100, y: 250 };
var TARGET_X    = 899;          // fixed x; the target floats on the y axis
var TARGET_HOME = 249;          // y centre when offset is 0
var randomAngle = 0;
var flying      = false;

/* game state */
var TOTAL_ARROWS = 12;
var phase  = "start";           // start | playing | over
var score  = 0;
var combo  = 0;
var shots  = 0;
var hits   = 0;
var ammo   = TOTAL_ARROWS;
var best   = +(localStorage.getItem("deadeye_best") || 0);

/* DOM refs */
var scoreEl  = document.getElementById("score");
var bestEl   = document.getElementById("best");
var comboEl  = document.getElementById("combo");
var comboBox = document.getElementById("comboStat");
var quiverEl = document.getElementById("quiver");
var flashEl  = document.getElementById("flash");
var hintEl   = document.getElementById("hint");

/* ------------------------------------------------------------
   THE MOVING TARGET  (this is why every shot is no longer a
   guaranteed bullseye — you must read the drift)
   ------------------------------------------------------------ */
/* difficulty presets — range = how far it floats, speed = how fast */
var DIFFS = {
    low:    { range: 40,  speed: 0.32 },
    medium: { range: 68,  speed: 0.55 },
    high:   { range: 102, speed: 0.85 }
};
var difficulty = localStorage.getItem("deadeye_diff") || "medium";

var bob      = { o: 0 };
var tgtPhase = 0, prevO = 0;     // integrated phase so changing speed never jumps

function startTargetMotion() {
    TweenMax.killTweensOf(bob);
    TweenMax.to(bob, 1, {
        o: 1, repeat: -1, ease: Linear.easeNone,
        onUpdate: applyTargetMotion
    });
}
function applyTargetMotion() {
    var cfg = DIFFS[difficulty] || DIFFS.medium;
    // accumulate phase from the looping clock, scaled by the current speed
    var dO = bob.o - prevO;
    if (dO < 0) dO += 1;          // handle the 1 -> 0 wrap
    prevO = bob.o;
    tgtPhase += dO * cfg.speed;

    var t = tgtPhase * Math.PI * 2;
    // layered sine = lively, non-robotic float
    var y = Math.sin(t) * cfg.range + Math.sin(t * 2.3 + 1) * (cfg.range * 0.14);
    TweenMax.set(targetEl, { y: y });
}

function setDifficulty(level) {
    if (!DIFFS[level]) return;
    difficulty = level;
    localStorage.setItem("deadeye_diff", level);
    var btns = document.querySelectorAll(".diff");
    for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle("active", btns[i].getAttribute("data-diff") === level);
    }
}
function targetCenterY() {
    var tr = targetEl._gsTransform;
    return TARGET_HOME + (tr ? tr.y : 0);
}

/* ------------------------------------------------------------
   Mouse -> SVG coords
   ------------------------------------------------------------ */
function getMouseSVG(e) {
    var pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
}

/* ------------------------------------------------------------
   AIM — bow flex, string pull, arrow nock, trajectory arc
   ------------------------------------------------------------ */
function aim(e) {
    var point = getMouseSVG(e);
    point.x = Math.min(point.x, pivot.x - 7);
    point.y = Math.max(point.y, pivot.y + 7);
    var dx = point.x - pivot.x;
    var dy = point.y - pivot.y;
    var angle    = Math.atan2(dy, dx) + randomAngle;
    var bowAngle = angle - Math.PI;
    var distance = Math.min(Math.sqrt((dx * dx) + (dy * dy)), 50);
    var scale    = Math.min(Math.max(distance / 30, 1), 2);

    TweenMax.to("#bow", 0.3, {
        scaleX: scale, rotation: bowAngle + "rad", transformOrigin: "right center"
    });
    var arrowX = Math.min(pivot.x - ((1 / scale) * distance), 88);
    TweenMax.to(".arrow-angle", 0.3, { rotation: bowAngle + "rad", svgOrigin: "100 250" });
    TweenMax.to(".arrow-angle use", 0.3, { x: -distance });
    TweenMax.to("#bow polyline", 0.3, { attr: { points: "88,200 " + arrowX + ",250 88,300" } });

    var radius = distance * 9;
    var offset = { x: Math.cos(bowAngle) * radius, y: Math.sin(bowAngle) * radius };
    var arcWidth = offset.x * 3;
    TweenMax.to("#arc", 0.3, {
        attr: {
            d: "M100,250c" + offset.x + "," + offset.y + "," +
                (arcWidth - offset.x) + "," + (offset.y + 50) + "," + arcWidth + ",50"
        },
        autoAlpha: distance / 60
    });
}

/* ------------------------------------------------------------
   DRAW / LOOSE
   ------------------------------------------------------------ */
function draw(e) {
    if (phase !== "playing" || flying || ammo <= 0) return;
    randomAngle = Math.random() * 0.1 - 0.05;     // tiny aim wobble
    window.addEventListener("mousemove", aim);
    window.addEventListener("mouseup", loose);
    aim(e);
}

function loose() {
    window.removeEventListener("mousemove", aim);
    window.removeEventListener("mouseup", loose);
    if (flying || phase !== "playing") return;
    flying = true;

    ammo--;
    shots++;
    updateQuiver();
    if (hintEl) hintEl.style.opacity = "0";

    var path = samplePath(arc, 80);

    var flier = document.createElementNS(SVGNS, "use");
    flier.setAttributeNS(XLINK, "xlink:href", "#arrow");
    flier.setAttribute("href", "#arrow");
    arrowsG.appendChild(flier);

    // snap bow & nocked arrow back to rest
    TweenMax.to("#bow", 0.4, { scaleX: 1, rotation: 0, transformOrigin: "right center" });
    TweenMax.to(".arrow-angle", 0.4, { rotation: 0, svgOrigin: "100 250" });
    TweenMax.to(".arrow-angle use", 0.4, { x: 0 });
    TweenMax.to("#bow polyline", 0.4, { attr: { points: "88,200 88,250 88,300" } });
    TweenMax.to("#arc", 0.25, { autoAlpha: 0 });

    var prog    = { i: 0 };
    var settled = false;
    var trailT  = 0;

    TweenMax.to(prog, 0.55, {
        i: path.length - 1,
        ease: Power1.easeIn,
        onUpdate: function () {
            var idx  = Math.floor(prog.i);
            var frac = prog.i - idx;
            var p0 = path[idx];
            var p1 = path[Math.min(idx + 1, path.length - 1)];
            // (tx,ty) = arrow TIP riding the arc (arc ends at the aim point)
            var tx  = p0.x + (p1.x - p0.x) * frac;
            var ty  = p0.y + (p1.y - p0.y) * frac;
            var ang = Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180 / Math.PI;
            var rad = ang * Math.PI / 180;
            var nx  = tx - Math.cos(rad) * 62;     // nock trails the tip
            var ny  = ty - Math.sin(rad) * 62;

            TweenMax.set(flier, { x: nx, y: ny, rotation: ang, transformOrigin: "0px 0px" });
            if (++trailT % 2 === 0) spawnTrail(tx, ty);

            // judge the instant the tip reaches the target plane,
            // comparing against the target's CURRENT (moving) centre
            if (!settled && tx >= TARGET_X) {
                settled = true;
                this.pause();
                var d = Math.abs(ty - targetCenterY());
                if      (d < 12) onBullseye(ty);
                else if (d < 40) onHit(ty);
                else             onMiss();
                endShot();
            }
        },
        onComplete: function () {
            if (!settled) { onMiss(); endShot(); }
        }
    });
}

function endShot() {
    TweenMax.delayedCall(0.3, function () { flying = false; });
    if (ammo <= 0) TweenMax.delayedCall(1.1, gameOver);
}

function samplePath(pathEl, n) {
    var total = pathEl.getTotalLength();
    var pts = [];
    for (var i = 0; i <= n; i++) {
        var p = pathEl.getPointAtLength(total * (i / n));
        pts.push({ x: p.x, y: p.y });
    }
    return pts;
}

/* ============================================================
   OUTCOMES + JUICE
   ============================================================ */
function onBullseye(atY) {
    hits++; combo++; updateCombo();
    popLabel(".bullseye");
    addScore(100);
    targetHit(1.0);
    shake(22);
    burst(TARGET_X, atY, 34, ["#ffd23f", "#ff4d6d", "#fff", "#00e5c0"], 1.5);
    bullseyeFlash();
    slowMo();
}

function onHit(atY) {
    hits++; combo++; updateCombo();
    popLabel(".hit");
    addScore(50);
    targetHit(0.6);
    shake(10);
    burst(TARGET_X, atY, 16, ["#ffd23f", "#fff"], 1);
}

function onMiss() {
    combo = 0; updateCombo();
    popLabel(".miss");
    shake(5);
}

function addScore(base) {
    var bonus = combo > 1 ? (combo - 1) * 10 : 0;
    var total = base + bonus;
    score += total;
    scoreEl.textContent = score;
    bumpEl(scoreEl);
    floatText(TARGET_X, targetCenterY() - 70, "+" + total + (bonus ? " BONUS" : ""), "#fff", 30);
}

function updateCombo() {
    comboEl.textContent = combo;
    if (combo > 1) { comboBox.classList.add("live"); bumpEl(comboBox); }
    else            comboBox.classList.remove("live");
}

function bumpEl(el) {
    el.animate([{ transform: "scale(1.45)" }, { transform: "scale(1)" }],
        { duration: 280, easing: "ease-out" });
}

function popLabel(sel) {
    [".hit", ".miss", ".bullseye"].forEach(function (s) {
        TweenMax.killTweensOf(s);
        TweenMax.set(s, { opacity: 0 });
    });
    var el = document.querySelector(sel);
    var bb = el.getBBox();
    var cx = bb.x + bb.width / 2, cy = bb.y + bb.height / 2;
    TweenMax.fromTo(el, 0.45,
        { opacity: 0, scale: 0, rotation: -12, svgOrigin: cx + " " + cy },
        { opacity: 1, scale: 1.05, rotation: 0, svgOrigin: cx + " " + cy,
          ease: Back.easeOut.config(2.5) });
    TweenMax.to(el, 0.4, { opacity: 0, delay: 0.8 });
}

function targetHit(power) {
    var cy = targetCenterY();
    TweenMax.fromTo(targetEl, 0.5,
        { scale: 1 + 0.28 * power, svgOrigin: TARGET_X + " " + cy },
        { scale: 1, svgOrigin: TARGET_X + " " + cy, ease: Elastic.easeOut.config(1.1, 0.35) });
}

function burst(x, y, count, colors, scale) {
    for (var i = 0; i < count; i++) {
        var c = document.createElementNS(SVGNS, "circle");
        var r = (1.5 + Math.random() * 4) * scale;
        c.setAttribute("r", r);
        c.setAttribute("fill", colors[(Math.random() * colors.length) | 0]);
        c.setAttribute("cx", x); c.setAttribute("cy", y);
        c.setAttribute("filter", "url(#glow)");
        fxLayer.appendChild(c);
        var ang = Math.random() * Math.PI * 2;
        var dist = (20 + Math.random() * 70) * scale;
        TweenMax.to(c, 0.6 + Math.random() * 0.4, {
            attr: { cx: x + Math.cos(ang) * dist, cy: y + Math.sin(ang) * dist + 30 },
            opacity: 0, ease: Power2.easeOut,
            onComplete: function () { this.target.remove(); }
        });
        TweenMax.to(c, 0.5, { attr: { r: 0 }, delay: 0.3 });
    }
}

function spawnTrail(x, y) {
    var c = document.createElementNS(SVGNS, "circle");
    c.setAttribute("r", 3);
    c.setAttribute("cx", x); c.setAttribute("cy", y);
    c.setAttribute("fill", "#5ef3ff");
    c.setAttribute("opacity", "0.3");
    fxLayer.appendChild(c);
    TweenMax.to(c, 0.35, {
        attr: { r: 0 }, opacity: 0, ease: Power2.easeOut,
        onComplete: function () { this.target.remove(); }
    });
}

function shake(intensity) {
    var tl = new TimelineMax();
    var steps = 6;
    for (var i = 0; i < steps; i++) {
        var f = intensity * (1 - i / steps);
        tl.to(svg, 0.04, { x: (Math.random() - 0.5) * f * 2, y: (Math.random() - 0.5) * f * 2 });
    }
    tl.to(svg, 0.06, { x: 0, y: 0 });
}

function bullseyeFlash() {
    TweenMax.fromTo(flashEl, 0.12, { opacity: 0 }, { opacity: 0.85 });
    TweenMax.to(flashEl, 0.5, { opacity: 0, delay: 0.12 });
}

function slowMo() {
    TweenMax.globalTimeScale(0.3);
    setTimeout(function () { TweenMax.globalTimeScale(1); }, 220);
}

function floatText(svgX, svgY, text, color, size) {
    var pt = svg.createSVGPoint();
    pt.x = svgX; pt.y = svgY;
    var sp = pt.matrixTransform(svg.getScreenCTM());
    var d = document.createElement("div");
    d.className = "floattext";
    d.textContent = text;
    d.style.left = sp.x + "px";
    d.style.top  = sp.y + "px";
    d.style.color = color;
    d.style.fontSize = size + "px";
    d.style.animation = "floatUp 1.3s ease-out forwards";
    document.body.appendChild(d);
    setTimeout(function () { d.remove(); }, 1300);
}

/* ============================================================
   GAME FLOW  (start / reset / game over)
   ============================================================ */
function updateScoreboard() {
    scoreEl.textContent = score;
    bestEl.textContent  = best;
    comboEl.textContent = combo;
}

function updateQuiver() {
    var html = "";
    for (var i = 0; i < TOTAL_ARROWS; i++) {
        html += '<i class="' + (i < TOTAL_ARROWS - ammo ? "spent" : "") + '"></i>';
    }
    quiverEl.innerHTML = html;
}

function newGame() {
    phase = "playing";
    score = 0; combo = 0; shots = 0; hits = 0; ammo = TOTAL_ARROWS;
    flying = false;
    // clear stuck arrows & particles
    arrowsG.innerHTML = "";
    fxLayer.innerHTML = "";
    [".hit", ".miss", ".bullseye"].forEach(function (s) {
        TweenMax.killTweensOf(s); TweenMax.set(s, { opacity: 0 });
    });
    comboBox.classList.remove("live");
    updateScoreboard();
    updateQuiver();
    document.getElementById("startScreen").hidden = true;
    document.getElementById("overScreen").hidden  = true;
    if (hintEl) { hintEl.style.opacity = ""; hintEl.textContent = "Drag back from the bow & release"; }
}

function gameOver() {
    phase = "over";
    var isBest = score > best;
    if (isBest) { best = score; localStorage.setItem("deadeye_best", best); }
    bestEl.textContent = best;

    var acc = shots ? Math.round((hits / shots) * 100) : 0;
    var rank = score >= 900 ? "DEADEYE!"
             : score >= 600 ? "SHARPSHOOTER"
             : score >= 350 ? "MARKSMAN"
             : score >= 150 ? "ARCHER"
             : "ROOKIE";

    document.getElementById("rankTitle").textContent = rank;
    document.getElementById("finalScore").textContent = score;
    document.getElementById("finalBest").textContent = best;
    document.getElementById("finalAcc").textContent = acc + "%";
    document.getElementById("newBest").hidden = !isBest;
    document.getElementById("overScreen").hidden = false;
}

/* ------------------------------------------------------------
   BOOT
   ------------------------------------------------------------ */
TweenMax.set("#arc", { autoAlpha: 0 });
updateScoreboard();
updateQuiver();
startTargetMotion();           // target floats even behind the menus

setDifficulty(difficulty);     // reflect saved/default level on the pills

var diffBtns = document.querySelectorAll(".diff");
for (var b = 0; b < diffBtns.length; b++) {
    diffBtns[b].addEventListener("click", function () {
        setDifficulty(this.getAttribute("data-diff"));
    });
}

window.addEventListener("mousedown", draw);
document.getElementById("playBtn").addEventListener("click", newGame);
document.getElementById("againBtn").addEventListener("click", newGame);
document.getElementById("resetBtn").addEventListener("click", function () {
    if (phase === "start") return;
    newGame();
});
