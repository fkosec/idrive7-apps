'use strict';
/**
 * sim.js - a believable simulated drive for demo mode (VM / bench), the one demo drive every app's demo shares.
 *
 * 76 s loop, a ZF 8-speed gearbox:
 *    0-4   idle
 *    4-17  full-throttle pull through gears 1-5 to ~165 km/h, 0-100 in ~6 s (each upshift takes its time: longer on a
 *          cold gearbox)
 *   17-19  lift            19-25  hard stop                      25-29  full throttle back up to speed in 1st and 2nd
 *   29-43  a few corners at ~0.9 g, on light throttle
 *   43-52  light-throttle climb through the higher gears to ~100 km/h   52-55  cruise in 8th
 * Only the full-throttle scenes are under load (Redline: 150 Nm or 0.08 g): the light ones stay under it, so the pull
 * per gear the apps learn from the drive is the engine's full-load pull (Sim.pullG).
 *   55-64  kickdown: floored from the cruise; the gearbox drops to 5th (4th in Sport) after a moment that depends on the
 *          driving mode and the gearbox oil, then pulls; in Eco Pro every second one holds 8th instead
 *   64-76  lift and brake to a stop
 * The driving mode moves on each loop: Sport, Comfort, Eco Pro. Engine and gearbox temperatures start cold and warm up
 * (the engine over ~4 minutes, the gearbox oil over ~8). Units: rpm, km/h, g, deg C.
 *
 * sample(now) -> { rpm, speed, gear, gLong, gLat, coolant, oil, gearbox, torque, throttle, mode }
 * Sim.RATIOS, Sim.kFor(gear) (rpm per km/h in that gear), Sim.fullTorque(rpm, redline) (Nm at full throttle),
 * Sim.pullG(gear, rpm, redline) (g at full throttle), Sim.upshiftMs(gear, gearbox oil C, full), Sim.LOOP_S
 */
const RATIOS = [0, 4.71, 3.14, 2.1, 1.67, 1.29, 1.0, 0.84, 0.67];   // gearbox (ZF 8HP)
const TOP = RATIOS.length - 1;
const FINAL = 3.15, WHEEL_M = 0.335 * 2 * Math.PI;     // final drive, tyre circumference
const LOOP_S = 76, MODES = ['sport', 'comfort', 'eco'];
const rpmFor = (kmh, g) => (kmh / 3.6) / WHEEL_M * 60 * RATIOS[g] * FINAL;
const fullTorque = (rpm, red) => 380 + 200 * Math.sin(Math.min(1, rpm / (red || 7000)) * Math.PI);
// a gear change or a kickdown takes longer on cold gearbox oil
const coldOf = (gb) => (gb < 40 ? 1.45 : gb < 70 ? 1.18 : gb < 90 ? 1.04 : 1);
const MODE_K = { sport: 0.72, comfort: 1, eco: 1.35 };
/** How long an upshift from gear g takes (ms): quicker at full throttle, softer at part throttle, longer on cold oil. */
const upshiftMs = (g, gb, full) => Math.round((full ? 150 + g * 18 + Math.random() * 70 : 260 + g * 15 + Math.random() * 80) * coldOf(gb));
/** m/s^2 at full throttle in gear g at rpm: the engine's torque through the gearbox and final drive (88 %) on 1750 kg
 *  plus the spinning engine and gears (more in the low gears), at most the tyres' grip (0.85 g), less air and rolling
 *  drag at that speed. */
function accelAt(rpm, g, red) {
    const v = rpm / rpmFor(1, g) / 3.6, k = RATIOS[g] * FINAL, m = 1750 * (1.06 + 0.004 * k * k);
    return Math.min(8.3, fullTorque(rpm, red) * k * 0.88 / (WHEEL_M / (2 * Math.PI)) / m) - 0.39 * v * v / 1750 - 0.13;
}

class Sim {
    constructor() {
        this.t0 = Date.now(); this.last = null;
        this.v = 0; this.gear = 1; this.oil = 18; this.coolant = 20; this.gearbox = 20; this.lat = 0;
        this.red = 7000; this.shift = null; this.kick = null;
    }

    /** Rev limit of the simulated engine (7000 = the petrol drive; a diesel cuts off lower). */
    setRedline(rpm) { this.red = rpm; this.shiftRpm = 0; }

    sample(now) {
        now = now || Date.now();
        const dt = this.last ? Math.min(0.2, (now - this.last) / 1000) : 0.05;
        this.last = now;
        const run = (now - this.t0) / 1000, t = run % LOOP_S, loop = Math.floor(run / LOOP_S);
        const mode = MODES[loop % MODES.length], held = mode === 'eco' && loop % 6 === 5;
        const cold = coldOf(this.gearbox);
        const shifting = this.shift && now < this.shift.t0 + this.shift.ms;
        const pull = () => (shifting ? 0.2 : accelAt(Math.max(1000, this.rpm || 3000), this.gear, this.red));
        // upAt: the rpm a part-throttle upshift comes at (scenes after the corners shift earlier, as a gearbox does; never
        // so early that the next gear's revs fall under the 1400 rpm downshift: 7th to 8th divides them by 1.25)
        let accel = 0, lat = 0, throttle = 0, upAt = 3000, tq = null;
        if (t < 4) { accel = -this.v / 3.6 * 0.5; }                         // roll to a stop / idle
        else if (t < 17) { throttle = 1; accel = pull(); }                  // full-throttle pull
        else if (t < 19) { accel = -0.6; }                                  // lift
        else if (t < 25) { accel = this.v > 0.3 ? -10.2 : 0; }              // hard stop
        else if (t < 29) { throttle = 1; accel = pull(); }                  // full throttle back up to speed
        else if (t < 43) {                                                  // corners, light throttle
            throttle = 0.4; accel = this.v < 75 ? 0.6 : -0.3;
            lat = 0.92 * Math.sin((t - 29) / 14 * Math.PI * 4) * 9.81;
        } else if (t < 52) { throttle = 0.6; upAt = 2600; tq = 140; accel = this.v < 100 ? 0.6 : 0; }   // light climb
        else if (t < 55) { throttle = 0.3; upAt = 1800; tq = 90; accel = this.v < 100 ? 0.4 : 0; }      // cruise in 8th
        else if (t < 64) {                                                  // kickdown, then a full-throttle pull
            throttle = 1;
            if (!this.kick) {
                const f = MODE_K[mode] * cold;
                this.kick = { t0: now, from: this.gear, to: held ? this.gear : Math.max(1, this.gear - (mode === 'sport' ? 4 : 3)),
                    wait: Math.round((110 + Math.random() * 80) * f), ramp: Math.round((220 + Math.random() * 120) * f), held };
            }
            accel = pull();                                                 // (held: the gear's own full pull)
        } else if (t < 70) { accel = -4; }                                  // lift
        else { accel = this.v > 0.3 ? -8 : 0; }                             // brake to a stop
        if (t < 55 || t >= 64) this.kick = null;
        this.v = Math.max(0, this.v + accel * dt * 3.6);
        if (this.v === 0 && accel < 0) accel = 0;

        // gearbox: upshift 550-0 rpm below the redline under full throttle (6450-7010 at 7000), at part throttle from upAt;
        // the rpm falls to the new gear's over the shift's time; downshift below 1400
        if (this.v < 3) { this.gear = 1; this.shift = null; }
        let rpm = Math.max(850, rpmFor(this.v, this.gear));
        if (!this.shiftRpm) this.shiftRpm = this.red - 250;
        // the kickdown: the gear stays for its wait, then the revs climb to the lower gear's over its ramp, and from then
        // on it drives as usual; held: the gear stays and the converter slips (the revs a little higher)
        const k = this.kick;
        if (k && !k.held && !k.done) {
            if (now - k.t0 < k.wait) rpm = rpmFor(this.v, k.from);
            else {
                const f = (now - k.t0 - k.wait) / k.ramp;
                if (f >= 1) { this.gear = k.to; k.done = true; this.shiftRpm = this.red - 550 + Math.random() * 560; }
                else rpm = rpmFor(this.v, k.from) + (rpmFor(this.v, k.to) - rpmFor(this.v, k.from)) * f;
            }
        }
        const kicking = !!(k && !k.held && !k.done), slip = !!(k && k.held && now - k.t0 >= k.wait);
        if (!kicking && !(k && k.held)) {
            // every upshift takes its time: quicker at full throttle, softer at part throttle, longer on cold oil
            const full = throttle > 0.9;
            // (at part throttle not within 2 s of the last one: a gearbox doesn't run up through the gears that fast)
            if (this.gear < TOP && !shifting && rpm > (full ? this.shiftRpm : upAt) && (full || !(now - this.upAt < 2000))) {
                const ms = upshiftMs(this.gear, this.gearbox, full);
                this.shift = { t0: now, ms, rpm0: rpm };
                this.gear++; this.upAt = now;
                if (full) this.shiftRpm = this.red - 550 + Math.random() * 560;
            }
            if (!this.shift && rpm < 1400 && this.gear > 1) this.gear--;
        }
        // a full-throttle upshift: from the old gear's revs down to the new one's over its time
        if (this.shift && now >= this.shift.t0 + this.shift.ms) this.shift = null;
        if (this.shift) rpm = this.shift.rpm0 + (rpmFor(this.v, this.gear) - this.shift.rpm0) * (now - this.shift.t0) / this.shift.ms;
        else if (!kicking) rpm = Math.max(850, rpmFor(this.v, this.gear) * (slip ? 1.06 : 1));
        if (this.v < 3) rpm = throttle > 0.9 ? 3200 : 850 + Math.random() * 20;
        rpm = Math.min(rpm, this.red + 20 + Math.random() * 30);      // rev limiter
        this.rpm = rpm;

        // warm-up: oil lags coolant, the gearbox oil lags both
        this.coolant = Math.min(92, this.coolant + dt * (0.35 + throttle * 0.5));
        this.oil = Math.min(104, this.oil + dt * (0.22 + throttle * 0.55) * (this.coolant > 70 ? 1.2 : 1));
        this.gearbox = Math.min(96, this.gearbox + dt * (0.06 + throttle * 0.2));
        this.lat += (lat - this.lat) * Math.min(1, dt * 8);
        return {
            rpm, speed: this.v, gear: this.v < 0.5 && throttle < 0.9 ? 0 : this.gear,
            gLong: accel / 9.81 + (Math.random() - 0.5) * 0.02, gLat: this.lat / 9.81 + (Math.random() - 0.5) * 0.02,
            coolant: this.coolant, oil: this.oil, gearbox: this.gearbox,
            torque: throttle > 0.9 ? fullTorque(rpm, this.red) : tq !== null ? tq : 40,
            throttle, mode,
        };
    }
}

Sim.RATIOS = RATIOS;
Sim.LOOP_S = LOOP_S;
/** rpm per km/h in gear g (the drive's gearbox), or null for a gear it doesn't have. */
Sim.kFor = (g) => (g >= 1 && g <= TOP ? rpmFor(1, g) : null);
Sim.fullTorque = fullTorque;
Sim.upshiftMs = upshiftMs;
/** g at full throttle in gear g at rpm, as the drive would pull there (for gears the loop never floors at high revs). */
Sim.pullG = (g, rpm, red) => (Sim.kFor(g) ? accelAt(rpm, g, red) / 9.81 : null);
module.exports = Sim;
