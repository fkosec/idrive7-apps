'use strict';
/**
 * shiftdemo.js - the shift timing pages' demo (no car): all of it from the kit's shared demo drive (kit/sim.js), the
 * same drive the rest of the demo shows, never a scenario of its own.
 *
 *   const demo = make({ now, red })   a ShiftLog and a KickLog that already hold the drives before the demo started:
 *                                     the shared drive run (at once) for LOOPS of its loops, from a cold gearbox to a
 *                                     hot one, so every page has something to show from the start; the
 *                                     Pull lines of gears the loop never floors come from the drive's engine model
 *   feed(demo, d, t)                  then each live sample of the demo drive (car.data(), demo: true) adds to them
 *   demo.lab, demo.kick               as Redline's own: shifts, ratios, pullCurves(), perGear(), kicks
 * Never saved. The ratios are the drive's gearbox's (Sim.kFor), the full-load torque its engine's (Sim.fullTorque).
 */
const Sim = require('./kit/sim');
const { ShiftLog, MAX: SHIFTS_MAX } = require('./shiftlab');
const { KickLog } = require('./kickdown');

const LOOPS = 12, STEP_MS = 50, BIN = 250;

/** One sample of the drive (sim.sample() or car.data() in the demo) into the demo's logs. */
function feed(demo, d, t) {
    if (!demo || !d) return;
    const s = { rpm: d.rpm, speed: d.speed, gear: d.gear, torque: d.torque, gLong: d.gLong, mode: d.mode, gb: d.gearbox };
    demo.lab.feed(s, t);
    demo.kick.feed(s, demo.lab.ratios, t);
}

function make(o) {
    const now = (o && o.now) || Date.now(), red = (o && o.red) || 7000;
    const lab = new ShiftLog({ minTorque: 150, known: (g) => Sim.kFor(g) });
    const kick = new KickLog({ fullTorque: (rpm) => Sim.fullTorque(rpm, red) });
    const demo = { lab, kick };
    // the drives before the demo started: the shared drive from a cold start, ending now
    const sim = new Sim();
    sim.setRedline(red);
    const span = LOOPS * Sim.LOOP_S * 1000;
    sim.t0 = now - span;
    const loops = [];                       // each loop's start and its gearbox oil then (for the pre-filled shifts)
    for (let t = sim.t0; t < now; t += STEP_MS) {
        const d = sim.sample(t), n = Math.floor((t - sim.t0) / (Sim.LOOP_S * 1000));
        if (!loops[n]) loops[n] = { t, gb: d.gearbox };
        feed(demo, d, t);
    }
    // upshifts the loop never makes under load (the top gears, shifted at part load near 2800 rpm as on the road): one
    // a loop from the drive's own shift model, so Shift times and Cold vs hot show every gear change
    const timed = {};
    lab.shifts.forEach((x) => { timed[x.from] = true; });
    for (let g = 1; g < Sim.RATIOS.length - 1; g++) {
        if (timed[g]) continue;
        loops.forEach((l, i) => {
            const before = 2650 + Math.round(Math.random() * 350), after = Math.round(before * Sim.kFor(g + 1) / Sim.kFor(g)), part = 0.45;
            const gB = Sim.pullG(g, before, red) * part, gA = Sim.pullG(g + 1, after, red) * part;
            lab.shifts.push({ at: l.t + 48000 + g * 1500, from: g, to: g + 1, ms: Math.round(Sim.upshiftMs(g, l.gb, false) / 10) * 10,
                rpmBefore: before, rpmAfter: after, kmh: Math.round(before / Sim.kFor(g) * 10) / 10,
                gBefore: Math.round(gB * 1000) / 1000, gDip: Math.round(gB * 300) / 1000, gAfter: Math.round(gA * 1000) / 1000,
                tqBefore: Math.round(Sim.fullTorque(before, red) * part), tqAfter: Math.round(Sim.fullTorque(after, red) * part), gb: Math.round(l.gb) });
        });
    }
    lab.shifts.sort((a, b) => b.at - a.at);
    if (lab.shifts.length > SHIFTS_MAX) lab.shifts.length = SHIFTS_MAX;
    // the loop floors it only up to 5th or 6th (higher gears would need 200+ km/h): the other gears' pull from the
    // drive's own engine model, wherever the loop left no line (up to 250 km/h, where the car still gains speed)
    for (let g = 1; g < Sim.RATIOS.length; g++) {
        const p = (lab.pull[g] = lab.pull[g] || {});
        for (let b = Math.ceil(1200 / BIN); (b + 1) * BIN <= red; b++) {
            const rpm = b * BIN + BIN / 2, pg = Sim.pullG(g, rpm, red);
            if ((p[b] && p[b][1] >= 3) || rpm / Sim.kFor(g) > 250 || !(pg > 0.03)) continue;
            p[b] = [pg * 3, 3];
        }
        if (!Object.keys(p).length) delete lab.pull[g];
    }
    return demo;
}

module.exports = { make, feed, LOOPS };
