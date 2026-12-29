//! v1.1 "IK, Contraptions & Juice" deterministic simulation helpers.
//!
//! Everything here is pure math (no Rapier handles, no RNG, no clocks) so it can be
//! unit-tested and is bit-reproducible across native and WASM builds.
//!
//! - [`solve_two_bone_ik`] + [`plant_foot_on_surface`]: analytic 2-bone IK with a
//!   vertical raycast onto flat or sloped ground for biped/quadruped foot planting.
//! - [`CritSpring`] + [`home_with_velocity`]: critically damped spring used for the
//!   pelvis/home offset (`home = hip + offset + vel * 0.15`).
//! - [`Connector`]: Weld / Pin-Axle / Rope / Spring / Electric Wire constraints.
//! - [`plan_fracture`]: deterministic shard plan for `rigid_breakable`.
//! - [`cavity_flow`]: tilted cavity outflow for cellular-grid containers.

/// Analytic two-bone IK result in 2D (world metres).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct IkSolution {
    pub knee: [f32; 2],
    pub foot: [f32; 2],
    pub reached: bool,
}

/// Solve a 2-bone chain from `hip` to `target`. `bend` selects the knee side
/// (positive = counter-clockwise side of the hip->target axis).
pub fn solve_two_bone_ik(
    hip: [f32; 2],
    target: [f32; 2],
    l1: f32,
    l2: f32,
    bend: f32,
) -> IkSolution {
    let l1 = l1.max(0.01);
    let l2 = l2.max(0.01);
    let dx = target[0] - hip[0];
    let dy = target[1] - hip[1];
    let d0 = (dx * dx + dy * dy).sqrt();
    let d_min = (l1 - l2).abs() + 0.0001;
    let d_max = (l1 + l2) - 0.0001;
    let reached = d0 >= d_min && d0 <= d_max;
    let d = d0.clamp(d_min, d_max);
    let (ux, uy) = if d0 > 1e-6 {
        (dx / d0, dy / d0)
    } else {
        (0.0, 1.0)
    };
    let a = ((l1 * l1 - l2 * l2) + d * d) / (2.0 * d);
    let h = (l1 * l1 - a * a).max(0.0).sqrt();
    let side = if bend >= 0.0 { 1.0 } else { -1.0 };
    // Perpendicular (CCW) of the hip->target axis.
    let px = -uy * side;
    let py = ux * side;
    let knee = [hip[0] + ux * a + px * h, hip[1] + uy * a + py * h];
    let foot = [hip[0] + ux * d, hip[1] + uy * d];
    IkSolution {
        knee,
        foot,
        reached,
    }
}

/// Ground surface used for foot raycasts: `y = height + slope * x`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Surface {
    pub height: f32,
    pub slope: f32,
}

impl Default for Surface {
    fn default() -> Self {
        Self {
            height: 0.0,
            slope: 0.0,
        }
    }
}

impl Surface {
    pub fn y_at(&self, x: f32) -> f32 {
        self.height + self.slope * x
    }
}

/// Raycast a ray against a sloped ground plane. Returns the first hit point in
/// `[0, max_dist]` along `dir` (normalised internally), or `None`.
pub fn raycast_surface(
    origin: [f32; 2],
    dir: [f32; 2],
    surface: Surface,
    max_dist: f32,
) -> Option<[f32; 2]> {
    let len = (dir[0] * dir[0] + dir[1] * dir[1]).sqrt();
    if len < 1e-6 || !max_dist.is_finite() || max_dist <= 0.0 {
        return None;
    }
    let dx = dir[0] / len;
    let dy = dir[1] / len;
    // o.y + t*dy = height + slope * (o.x + t*dx)
    let denom = dy - surface.slope * dx;
    if denom.abs() < 1e-6 {
        return None;
    }
    let t = (surface.height + surface.slope * origin[0] - origin[1]) / denom;
    if !t.is_finite() || t < 0.0 || t > max_dist {
        return None;
    }
    Some([origin[0] + dx * t, origin[1] + dy * t])
}

/// Plant a foot: cast a ray downward from the hip, then solve 2-bone IK so the
/// foot lands exactly on the ground hit point. `hip` is the current hip joint
/// (pelvis spring already applied), `leg_len` is `l1 + l2`.
pub fn plant_foot_on_surface(
    hip: [f32; 2],
    leg_len: f32,
    surface: Surface,
    bend: f32,
) -> (IkSolution, Option<[f32; 2]>) {
    let l1 = leg_len * 0.5;
    let l2 = leg_len * 0.5;
    let max_cast = (leg_len * 1.6).max(0.5);
    match raycast_surface(hip, [0.0, -1.0], surface, max_cast) {
        Some(hit) => (solve_two_bone_ik(hip, hit, l1, l2, bend), Some(hit)),
        None => {
            // No ground in reach: dangle straight down, fully extended.
            let target = [hip[0], hip[1] - leg_len * 0.98];
            (solve_two_bone_ik(hip, target, l1, l2, bend), None)
        }
    }
}

/// Critically damped spring (exact integration for a constant target).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CritSpring {
    pub pos: f32,
    pub vel: f32,
    pub target: f32,
}

impl CritSpring {
    pub fn new(rest: f32) -> Self {
        Self {
            pos: rest,
            vel: 0.0,
            target: rest,
        }
    }

    /// Advance toward `target` with angular frequency `omega` (rad/s).
    /// Exact solution: no overshoot, settles monotonically.
    pub fn step_crit(&mut self, target: f32, omega: f32, dt: f32) {
        let dt = dt.max(0.0);
        let omega = omega.max(0.001);
        self.target = target;
        let off = self.pos - target;
        let exp = (-omega * dt).exp();
        let temp = (self.vel + omega * off) * dt;
        self.vel = (self.vel - omega * temp) * exp;
        self.pos = target + (off + temp) * exp;
    }

    /// Current offset relative to the spring target.
    pub fn offset(&self) -> f32 {
        self.pos - self.target
    }
}

/// Pelvis home formula: `home = hip + offset + vel * 0.15`.
pub fn home_with_velocity(hip: f32, offset: f32, vel: f32) -> f32 {
    hip + offset + vel * 0.15
}

/// Player connector tools.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConnectorKind {
    Weld,
    PinAxle,
    Rope,
    Spring,
    Wire,
}

impl ConnectorKind {
    pub fn parse(name: &str) -> Option<Self> {
        match name.trim().to_lowercase().replace('_', "-").as_str() {
            "weld" => Some(Self::Weld),
            "pin" | "pin-axle" | "pinaxle" | "axle" => Some(Self::PinAxle),
            "rope" => Some(Self::Rope),
            "spring" => Some(Self::Spring),
            "wire" | "electric-wire" | "electric" => Some(Self::Wire),
            _ => None,
        }
    }

    pub fn conducts(&self) -> bool {
        *self == Self::Wire
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Weld => "weld",
            Self::PinAxle => "pin-axle",
            Self::Rope => "rope",
            Self::Spring => "spring",
            Self::Wire => "wire",
        }
    }
}

/// Deterministic connector between two entity ids.
#[derive(Clone, Debug, PartialEq)]
pub struct Connector {
    pub kind: ConnectorKind,
    pub a: u32,
    pub b: u32,
    /// Target length in metres. Weld ignores it (0), Pin-Axle is a rigid rod,
    /// Rope is a maximum length, Spring is the rest length.
    pub rest_len: f32,
    pub broken: bool,
}

impl Connector {
    pub fn new(kind: ConnectorKind, a: u32, b: u32, rest_len: f32) -> Self {
        let rest = match kind {
            ConnectorKind::Weld => 0.0,
            _ => rest_len.max(0.0),
        };
        Self {
            kind,
            a,
            b,
            rest_len: rest,
            broken: false,
        }
    }

    /// Electric wires conduct but exert no mechanical force.
    pub fn conducts(&self) -> bool {
        self.kind == ConnectorKind::Wire
    }

    /// Returns velocity impulses `(dv_a, dv_b)` this tick. The caller applies
    /// them symmetrically to both bodies. Pure and deterministic.
    pub fn impulses(
        &self,
        pa: [f32; 2],
        pb: [f32; 2],
        va: [f32; 2],
        vb: [f32; 2],
        dt: f32,
    ) -> ([f32; 2], [f32; 2]) {
        if self.broken || self.kind == ConnectorKind::Wire {
            return ([0.0, 0.0], [0.0, 0.0]);
        }
        let dx = pb[0] - pa[0];
        let dy = pb[1] - pa[1];
        let dist = (dx * dx + dy * dy).sqrt();
        if dist < 1e-5 {
            return ([0.0, 0.0], [0.0, 0.0]);
        }
        let ux = dx / dist;
        let uy = dy / dist;
        let rel = (vb[0] - va[0]) * ux + (vb[1] - va[1]) * uy;
        let (stiff, damp): (f32, f32) = match self.kind {
            ConnectorKind::Weld => (16.0, 6.0),
            ConnectorKind::PinAxle => (12.0, 5.0),
            ConnectorKind::Rope => (10.0, 4.0),
            ConnectorKind::Spring => (6.0, 0.9),
            ConnectorKind::Wire => (0.0, 0.0),
        };
        let err = match self.kind {
            ConnectorKind::Rope => (dist - self.rest_len.max(0.01)).max(0.0),
            _ => dist - self.rest_len,
        };
        if self.kind == ConnectorKind::Rope && err <= 0.0 {
            return ([0.0, 0.0], [0.0, 0.0]);
        }
        // j > 0 pulls b toward a (shortening the distance), j < 0 pushes apart.
        let j = ((stiff * err + damp * rel) * dt).clamp(-12.0, 12.0);
        let dvb = [-ux * j, -uy * j];
        let dva = [ux * j, uy * j];
        (dva, dvb)
    }
}

/// One fracture shard relative to the broken body's centre.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shard {
    pub offset: [f32; 2],
    pub vel: [f32; 2],
    pub radius: f32,
    pub spin: f32,
}

/// Plan a deterministic fracture into `n` shards (2..=6).
/// `impulse` is the impact vector in newtons; `seed_hash` decorrelates layouts.
pub fn plan_fracture(
    pos: [f32; 2],
    radius: f32,
    impulse: [f32; 2],
    n: usize,
    seed_hash: u64,
) -> Vec<Shard> {
    let n = n.clamp(2, 6);
    let r = radius.max(0.03);
    let mut out = Vec::with_capacity(n);
    let base = ((seed_hash % 6283) as f32) / 1000.0;
    let imp_speed = (impulse[0] * impulse[0] + impulse[1] * impulse[1]).sqrt();
    let inv = 1.0 / n as f32;
    for i in 0..n {
        let ang = base + std::f32::consts::TAU * (i as f32) * inv;
        let (sa, ca) = ang.sin_cos();
        let spread = 0.45 + 0.12 * ((i % 3) as f32);
        let vx = ca * spread + impulse[0] * 0.08;
        let vy = sa * spread + 0.35 + impulse[1] * 0.08;
        let _ = imp_speed;
        out.push(Shard {
            offset: [pos[0] + ca * r * 0.45, pos[1] + sa * r * 0.45],
            vel: [vx, vy],
            radius: (r * 0.42).max(0.02),
            spin: if i % 2 == 0 { 2.5 } else { -2.5 },
        });
    }
    out
}

/// Container word ids that carry a concave cavity coupled to the cellular grid.
pub const CAVITY_CONTAINERS: [&str; 6] = [
    "in.kulhad",
    "in.tiffin",
    "in.brass-pot",
    "core.bucket",
    "core.kettle",
    "in.diya",
];

/// Returns `(capacity_ml, tilt_threshold_rad)` for a cavity container.
pub fn container_spec(word_id: &str) -> Option<(f32, f32)> {
    match word_id {
        "in.kulhad" => Some((250.0, 0.6)),
        "in.tiffin" => Some((800.0, 0.7)),
        "in.brass-pot" => Some((1200.0, 0.65)),
        "core.bucket" => Some((1500.0, 0.7)),
        "core.kettle" => Some((1000.0, 0.6)),
        "in.diya" => Some((40.0, 0.8)),
        _ => None,
    }
}

/// How many millilitres spill from a container at tilt `tilt_rad` (0 = upright).
/// Below the cup's threshold nothing spills; past it the outflow ramps to full.
pub fn cavity_flow(amount_ml: f32, tilt_rad: f32, threshold_rad: f32) -> f32 {
    let t = tilt_rad.abs();
    if amount_ml <= 0.0 || t <= threshold_rad {
        return 0.0;
    }
    let span = (std::f32::consts::FRAC_PI_2 - threshold_rad).max(0.05);
    let frac = ((t - threshold_rad) / span).clamp(0.0, 1.0);
    (amount_ml * frac).max(0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approx(a: f32, b: f32, eps: f32) -> bool {
        (a - b).abs() <= eps
    }

    #[test]
    fn ik_reaches_target_within_chain_length() {
        let hip = [2.0, 1.5];
        let target = [2.4, 2.2];
        let (l1, l2) = (0.6, 0.6);
        let sol = solve_two_bone_ik(hip, target, l1, l2, 1.0);
        assert!(sol.reached);
        let d_hip_knee = ((sol.knee[0] - hip[0]).powi(2) + (sol.knee[1] - hip[1]).powi(2)).sqrt();
        let d_knee_foot = ((sol.knee[0] - sol.foot[0]).powi(2) + (sol.knee[1] - sol.foot[1]).powi(2)).sqrt();
        assert!(approx(d_hip_knee, l1, 1e-3), "bone 1 = {l1}, got {d_hip_knee}");
        assert!(approx(d_knee_foot, l2, 1e-3), "bone 2 = {l2}, got {d_knee_foot}");
        assert!(approx(sol.foot[0], target[0], 1e-3) && approx(sol.foot[1], target[1], 1e-3));
    }

    #[test]
    fn ik_clamps_unreachable_target_and_flips_bend() {
        let hip = [0.0, 0.0];
        let far = [5.0, 0.0];
        let sol = solve_two_bone_ik(hip, far, 0.5, 0.5, 1.0);
        assert!(!sol.reached);
        let d = (sol.foot[0].powi(2) + sol.foot[1].powi(2)).sqrt();
        assert!(d <= 1.0 + 1e-3 && d > 0.99, "clamped to chain length, got {d}");
        let a = solve_two_bone_ik(hip, [0.0, -0.8], 0.5, 0.5, 1.0);
        let b = solve_two_bone_ik(hip, [0.0, -0.8], 0.5, 0.5, -1.0);
        assert!(a.reached && b.reached);
        assert!(a.knee[0] * b.knee[0] < 0.0, "bend sign selects knee side");
    }

    #[test]
    fn raycast_foot_plant_hits_sloped_ground() {
        // 30-degree-ish slope rising to the right.
        let surface = Surface { height: 0.9, slope: 0.45 };
        let hip = [2.0, 2.2];
        let leg = 1.4;
        let (sol, hit) = plant_foot_on_surface(hip, leg, surface, 1.0);
        let hit = hit.expect("ray should hit the slope");
        assert!(approx(hit[0], hip[0], 1e-4));
        assert!(approx(hit[1], surface.y_at(hit[0]), 1e-3));
        assert!(sol.reached);
        assert!(approx(sol.foot[1], hit[1], 1e-3));
        // Slope walk: the foothold follows the surface as the creature moves right.
        let hip_r = [2.6, 2.2 + 0.45 * 0.6];
        let (sol_r, hit_r) = plant_foot_on_surface(hip_r, leg, surface, 1.0);
        let hit_r = hit_r.expect("ray hits slope further right");
        assert!(hit_r[1] > hit[1] + 0.2, "foothold rises with the slope");
        assert!(sol_r.reached);
        // Flat ground under the feet (no hit within reach when the hip is too high).
        let high = [2.0, 4.3];
        let (_, none) = plant_foot_on_surface(high, 1.0, Surface::default(), 1.0);
        assert!(none.is_none(), "no ground inside cast range");
    }

    #[test]
    fn critical_spring_settles_without_overshoot() {
        let mut s = CritSpring::new(0.0);
        s.step_crit(0.4, 14.0, 1.0 / 60.0);
        let mut prev = s.pos;
        assert!(s.pos > 0.0 && s.pos < 0.4, "first step moves toward target");
        for _ in 0..240 {
            s.step_crit(0.4, 14.0, 1.0 / 60.0);
            assert!(s.pos <= 0.4 + 1e-6, "critically damped spring must not overshoot");
            assert!(s.pos + 1e-4 >= prev, "monotonic approach");
            prev = s.pos;
        }
        assert!(approx(s.pos, 0.4, 1e-3), "settles at target, got {}", s.pos);
        assert!(s.vel.abs() < 1e-2);
        // Pelvis home = hip + offset + vel * 0.15
        assert!(approx(home_with_velocity(2.0, 0.05, 0.4), 2.0 + 0.05 + 0.06, 1e-6));
    }

    #[test]
    fn connector_kinds_parse_and_conserve() {
        assert_eq!(ConnectorKind::parse("pin_axle"), Some(ConnectorKind::PinAxle));
        assert_eq!(ConnectorKind::parse("electric wire"), None);
        assert_eq!(ConnectorKind::parse("electric-wire"), Some(ConnectorKind::Wire));
        assert_eq!(ConnectorKind::parse("glue"), None);
        for k in [ConnectorKind::Weld, ConnectorKind::PinAxle, ConnectorKind::Rope, ConnectorKind::Spring, ConnectorKind::Wire] {
            assert!(!k.as_str().is_empty());
        }
    }

    #[test]
    fn rope_is_slack_until_taut_then_pulls() {
        let rope = Connector::new(ConnectorKind::Rope, 1, 2, 1.0);
        let (a, b) = rope.impulses([0.0, 0.0], [0.5, 0.0], [0.0, 0.0], [0.0, 0.0], 1.0 / 60.0);
        assert_eq!(a, [0.0, 0.0]);
        assert_eq!(b, [0.0, 0.0]);
        let (a, b) = rope.impulses([0.0, 0.0], [2.0, 0.0], [0.0, 0.0], [0.0, 0.0], 1.0 / 60.0);
        assert!(a[0] > 0.0 && b[0] < 0.0, "taut rope pulls bodies together");
        assert!(approx(a[0] + b[0], 0.0, 1e-6), "equal and opposite impulses");
    }

    #[test]
    fn spring_obeys_hooke_and_wire_exerts_no_force() {
        let spring = Connector::new(ConnectorKind::Spring, 1, 2, 1.0);
        let (a, b) = spring.impulses([0.0, 0.0], [0.5, 0.0], [0.0, 0.0], [0.0, 0.0], 1.0 / 60.0);
        assert!(b[0] > 0.0 && a[0] < 0.0, "compressed spring pushes apart");
        let (a, b) = spring.impulses([0.0, 0.0], [1.5, 0.0], [0.0, 0.0], [0.0, 0.0], 1.0 / 60.0);
        assert!(b[0] < 0.0 && a[0] > 0.0, "stretched spring pulls together");
        let wire = Connector::new(ConnectorKind::Wire, 1, 2, 0.0);
        assert_eq!(wire.impulses([0.0, 0.0], [3.0, 0.0], [0.0, 0.0], [0.0, 0.0], 1.0 / 60.0).0, [0.0, 0.0]);
        assert!(wire.conducts() && !spring.conducts());
    }

    #[test]
    fn weld_and_pin_hold_their_rest_length() {
        let weld = Connector::new(ConnectorKind::Weld, 1, 2, 0.8);
        assert_eq!(weld.rest_len, 0.0);
        let pin = Connector::new(ConnectorKind::PinAxle, 1, 2, 0.8);
        let mut pa = [0.0, 0.0];
        let mut pb = [1.2, 0.0];
        let mut va = [0.0, 0.0];
        let mut vb = [0.0, 0.0];
        let dt = 1.0 / 60.0;
        for _ in 0..120 {
            let (dva, dvb) = pin.impulses(pa, pb, va, vb, dt);
            va[0] += dva[0];
            vb[0] += dvb[0];
            pa[0] += va[0] * dt;
            pb[0] += vb[0] * dt;
        }
        assert!(approx((pb[0] - pa[0]).abs(), 0.8, 0.02), "pin rod length held: {}", pb[0] - pa[0]);
        let mut pa = [0.0, 0.0];
        let mut pb = [0.6, 0.0];
        let mut va = [0.0, 0.0];
        let mut vb = [0.0, 0.0];
        for _ in 0..120 {
            let (dva, dvb) = weld.impulses(pa, pb, va, vb, dt);
            va[0] += dva[0];
            vb[0] += dvb[0];
            pa[0] += va[0] * dt;
            pb[0] += vb[0] * dt;
        }
        assert!(approx(pb[0] - pa[0], 0.0, 0.02), "weld closes the gap");
    }

    #[test]
    fn fracture_plan_is_deterministic_and_bounded() {
        let a = plan_fracture([2.0, 3.0], 0.4, [10.0, -5.0], 4, 12345);
        let b = plan_fracture([2.0, 3.0], 0.4, [10.0, -5.0], 4, 12345);
        let c = plan_fracture([2.0, 3.0], 0.4, [10.0, -5.0], 4, 54321);
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert_eq!(a.len(), 4);
        for s in &a {
            assert!(s.vel[0].is_finite() && s.vel[1].is_finite());
            assert!(s.radius >= 0.02 && s.radius < 0.4);
            let off = ((s.offset[0] - 2.0).powi(2) + (s.offset[1] - 3.0).powi(2)).sqrt();
            assert!(off <= 0.4 * 0.45 + 1e-3, "shard starts inside the body");
            assert!(s.spin.abs() > 0.0);
        }
        assert_eq!(plan_fracture([0.0, 0.0], 0.2, [0.0, 0.0], 1, 1).len(), 2);
        assert_eq!(plan_fracture([0.0, 0.0], 0.2, [0.0, 0.0], 9, 1).len(), 6);
    }

    #[test]
    fn cavity_pour_ignites_only_when_tilted() {
        assert!(container_spec("in.kulhad").is_some());
        assert!(container_spec("in.tiffin").is_some());
        assert!(container_spec("core.crate").is_none());
        let (cap, threshold) = container_spec("in.kulhad").unwrap();
        assert_eq!(cavity_flow(cap, 0.0, threshold), 0.0);
        assert_eq!(cavity_flow(cap, threshold - 0.01, threshold), 0.0);
        let half = cavity_flow(cap, threshold + 0.25, threshold);
        assert!(half > 0.0 && half < cap);
        assert!(approx(cavity_flow(cap, std::f32::consts::FRAC_PI_2, threshold), cap, 1e-3));
        assert!(CAVITY_CONTAINERS.contains(&"in.kulhad") && CAVITY_CONTAINERS.contains(&"in.tiffin"));
    }
}
