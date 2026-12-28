//! NSTY-201: 256x144 deterministic cellular grid (fluids, fire, ice, heat).
//!
//! Determinism rules:
//! - fixed scanline order alternates by tick parity (`tick.is_multiple_of(2)`: left-to-right, else right-to-left)
//! - dirty chunks are stored in a fixed `[bool; 45]` array (9 x 5 of 32x32 tiles) and
//!   iterated in strict index order; no hash maps, no `Math.random`/`Date.now`, no floats from RNG.
//! - cell motion is driven only by fixed rules; no per-run randomness.

use crate::WorldConfig;

pub const GRID_W: usize = 256;
pub const GRID_H: usize = 144;
pub const GRID_CELLS: usize = GRID_W * GRID_H;
pub const CHUNK_SIZE: usize = 32;
/// 9 x 5 chunk array (last column covers x 256..287, clamped to the 256-wide grid).
pub const CHUNKS_X: usize = 9;
pub const CHUNKS_Y: usize = 5;
pub const CHUNK_COUNT: usize = CHUNKS_X * CHUNKS_Y;

pub const EMPTY: u8 = 0;
pub const WATER: u8 = 1;
pub const RAIN: u8 = 2;
pub const OIL: u8 = 3;
pub const FIRE: u8 = 4;
pub const SMOKE: u8 = 5;
pub const STEAM: u8 = 6;
pub const SAND: u8 = 7;
pub const ICE: u8 = 8;
pub const LAVA: u8 = 9;

pub const RAIN_TEMP_C: f32 = 15.0;

/// Fractions of the real circular collider sampled at cell centers.
#[derive(Default)]
pub(crate) struct LiquidContact {
    pub immersion: f32,
    pub displaced_density: f32,
    pub water_point: Option<[f32; 2]>,
}

#[derive(Clone)]
pub struct CellularGrid {
    pub cells: Vec<u8>,
    pub temp: Vec<f32>,
    pub wind: Vec<f32>,
    pub life: Vec<u8>,
    moved: Vec<bool>,
    chunks: [bool; CHUNK_COUNT],
    next_chunks: [bool; CHUNK_COUNT],
    pub phase_enabled: bool,
    pub steps: u64,
    revision: u64,
    changed_this_step: bool,
    non_empty: u32,
}

impl CellularGrid {
    pub fn new(ambient_c: f32) -> Self {
        Self {
            cells: vec![EMPTY; GRID_CELLS],
            temp: vec![ambient_c; GRID_CELLS],
            wind: vec![0.0; GRID_CELLS],
            life: vec![0; GRID_CELLS],
            moved: vec![false; GRID_CELLS],
            chunks: [false; CHUNK_COUNT],
            next_chunks: [false; CHUNK_COUNT],
            phase_enabled: true,
            steps: 0,
            revision: 0,
            changed_this_step: false,
            non_empty: 0,
        }
    }

    #[inline]
    pub fn index(x: usize, y: usize) -> usize {
        y * GRID_W + x
    }

    #[inline]
    pub fn in_bounds(x: i32, y: i32) -> bool {
        x >= 0 && y >= 0 && (x as usize) < GRID_W && (y as usize) < GRID_H
    }

    #[inline]
    fn chunk_of(x: usize, y: usize) -> usize {
        (y / CHUNK_SIZE) * CHUNKS_X + (x / CHUNK_SIZE)
    }

    fn wake_current(&mut self, x: usize, y: usize) {
        let c = Self::chunk_of(x, y);
        self.chunks[c] = true;
    }

    fn wake_next(&mut self, x: usize, y: usize) {
        let cx = x / CHUNK_SIZE;
        let cy = y / CHUNK_SIZE;
        for dy in -1i32..=1 {
            for dx in -1i32..=1 {
                let nx = cx as i32 + dx;
                let ny = cy as i32 + dy;
                if nx >= 0 && ny >= 0 && (nx as usize) < CHUNKS_X && (ny as usize) < CHUNKS_Y {
                    let c = (ny as usize) * CHUNKS_X + nx as usize;
                    self.chunks[c] = true;
                    self.next_chunks[c] = true;
                }
            }
        }
    }

    #[inline]
    pub fn cell(&self, x: usize, y: usize) -> u8 {
        self.cells[y * GRID_W + x]
    }

    #[inline]
    pub fn cell_at_world(&self, wx: f32, wy: f32) -> u8 {
        let cx = (wx / crate::WORLD_W * GRID_W as f32).floor() as i32;
        let cy = (wy / crate::WORLD_H * GRID_H as f32).floor() as i32;
        if Self::in_bounds(cx, cy) {
            self.cells[cy as usize * GRID_W + cx as usize]
        } else {
            EMPTY
        }
    }

    #[inline]
    pub fn world_to_cell(wx: f32, wy: f32) -> Option<(usize, usize)> {
        let cx = (wx / crate::WORLD_W * GRID_W as f32).floor() as i32;
        let cy = (wy / crate::WORLD_H * GRID_H as f32).floor() as i32;
        if Self::in_bounds(cx, cy) {
            Some((cx as usize, cy as usize))
        } else {
            None
        }
    }

    /// World-aligned emitter bounds. Partial intersection is valid, a
    /// disjoint, empty or non-finite rectangle can never touch the grid.
    pub(crate) fn clipped_cell_rect(min: [f32; 2], max: [f32; 2]) -> Option<[(usize, usize); 2]> {
        if min.into_iter().chain(max).any(|v| !v.is_finite())
            || min[0] >= max[0]
            || min[1] >= max[1]
            || max[0] <= 0.0
            || max[1] <= 0.0
            || min[0] >= crate::WORLD_W
            || min[1] >= crate::WORLD_H
        {
            return None;
        }
        let end = |v: f32, span: f32, cells: usize| {
            ((v / span * cells as f32).floor() as usize).min(cells - 1)
        };
        Some([
            Self::world_to_cell(min[0].max(0.0), min[1].max(0.0))?,
            (
                end(max[0], crate::WORLD_W, GRID_W),
                end(max[1], crate::WORLD_H, GRID_H),
            ),
        ])
    }

    // Visit circle centers in a fixed row-major order. Count off-grid centers
    // in the footprint so blocking an edge cannot make a partial fill buoyant
    // as if its full volume were displaced. The real body radius bounds work.
    fn walk_circle(
        pos: [f32; 2],
        r: f32,
        mut sample: impl FnMut(usize, usize, [f32; 2], f32),
    ) -> u32 {
        let [x, y] = pos;
        if !x.is_finite()
            || !y.is_finite()
            || !(0.0..=1.0).contains(&r)
            || r == 0.0
            || Self::clipped_cell_rect([x - r, y - r], [x + r, y + r]).is_none()
        {
            return 0;
        }
        let col = |v: f32| (v / crate::WORLD_W * GRID_W as f32).floor() as i32;
        let row = |v: f32| (v / crate::WORLD_H * GRID_H as f32).floor() as i32;
        let mut covered = 0u32;
        let r2 = r * r;
        for cy in row(y - r)..=row(y + r) {
            for cx in col(x - r)..=col(x + r) {
                let p = [
                    (cx as f32 + 0.5) / GRID_W as f32 * crate::WORLD_W,
                    (cy as f32 + 0.5) / GRID_H as f32 * crate::WORLD_H,
                ];
                let (dx, dy) = (p[0] - x, p[1] - y);
                let dist2 = dx * dx + dy * dy;
                if dist2 <= r2 {
                    covered += 1;
                    if Self::in_bounds(cx, cy) {
                        sample(cx as usize, cy as usize, p, dist2);
                    }
                }
            }
        }
        covered
    }

    pub(crate) fn liquid_contact(&self, pos: [f32; 2], radius: f32) -> LiquidContact {
        if self.non_empty == 0 {
            return LiquidContact::default();
        }
        let (mut wet, mut density) = (0u32, 0u32);
        let mut nearest_water = None;
        let mut min_water_dist = f32::INFINITY;
        let covered = Self::walk_circle(pos, radius, |x, y, p, d| match self.cell(x, y) {
            WATER | RAIN => {
                wet += 1;
                density += 5;
                if d < min_water_dist {
                    min_water_dist = d;
                    nearest_water = Some(p);
                }
            }
            OIL => {
                wet += 1;
                density += 4;
            }
            _ => {}
        });
        if covered == 0 {
            return LiquidContact::default();
        }
        LiquidContact {
            immersion: wet as f32 / covered as f32,
            displaced_density: density as f32 / (5 * covered) as f32,
            water_point: nearest_water,
        }
    }

    pub(crate) fn splash_liquid(&mut self, pos: [f32; 2], radius: f32, vx: f32) {
        if self.non_empty == 0 || !vx.is_finite() || vx == 0.0 {
            return;
        }
        // Distribute at most the old six taps' impulse; repeated points no
        // longer inject wind into dry cells, even when the center is wet.
        let covered = Self::walk_circle(pos, radius, |_, _, _, _| {});
        if covered > 0 {
            let share = (vx * 0.12) / covered as f32;
            Self::walk_circle(pos, radius, |x, y, _, _| {
                if matches!(self.cell(x, y), WATER | OIL | RAIN) {
                    self.add_wind(x, y, share);
                }
            });
        }
    }

    #[inline]
    pub fn cell_to_world(cx: usize, cy: usize) -> [f32; 2] {
        [
            (cx as f32 + 0.5) / GRID_W as f32 * crate::WORLD_W,
            (cy as f32 + 0.5) / GRID_H as f32 * crate::WORLD_H,
        ]
    }

    pub fn wind_at_world(&self, wx: f32, wy: f32) -> f32 {
        match Self::world_to_cell(wx, wy) {
            Some((cx, cy)) => self.wind[cy * GRID_W + cx],
            None => 0.0,
        }
    }

    pub fn temp_at_world(&self, wx: f32, wy: f32) -> f32 {
        match Self::world_to_cell(wx, wy) {
            Some((cx, cy)) => self.temp[cy * GRID_W + cx],
            None => 0.0,
        }
    }

    /// Place a cell directly. Marks the chunk and its neighbours active.
    pub fn set_cell(&mut self, x: usize, y: usize, cell: u8) {
        if x >= GRID_W || y >= GRID_H {
            return;
        }
        let i = y * GRID_W + x;
        let old = self.cells[i];
        if old == cell {
            return;
        }
        if old == EMPTY && cell != EMPTY {
            self.non_empty += 1;
        } else if old != EMPTY && cell == EMPTY {
            self.non_empty -= 1;
        }
        self.cells[i] = cell;
        match cell {
            FIRE => {
                self.life[i] = 24;
                self.temp[i] = self.temp[i].max(320.0);
            }
            STEAM | SMOKE => {
                self.life[i] = if cell == STEAM { 120 } else { 40 };
            }
            _ => self.life[i] = 0,
        }
        self.revision += 1;
        self.wake_current(x, y);
        self.wake_next(x, y);
    }

    pub fn set_cell_temp(&mut self, x: usize, y: usize, t: f32) {
        if x < GRID_W && y < GRID_H {
            self.temp[y * GRID_W + x] = t;
        }
    }

    pub fn add_wind(&mut self, x: usize, y: usize, w: f32) {
        if x < GRID_W && y < GRID_H {
            let i = y * GRID_W + x;
            self.wind[i] = (self.wind[i] + w).clamp(-8.0, 8.0);
            self.wake_next(x, y);
        }
    }

    pub fn add_wind_at_world(&mut self, wx: f32, wy: f32, w: f32) {
        if let Some((cx, cy)) = Self::world_to_cell(wx, wy) {
            self.add_wind(cx, cy, w);
        }
    }

    pub fn add_temp_at_world(&mut self, wx: f32, wy: f32, delta: f32) {
        if let Some((cx, cy)) = Self::world_to_cell(wx, wy) {
            let i = cy * GRID_W + cx;
            self.temp[i] = (self.temp[i] + delta).clamp(-273.15, 1200.0);
            self.wake_next(cx, cy);
            let cell = self.cells[i];
            if cell != EMPTY {
                self.wake_current(cx, cy);
            }
        }
    }

    /// Emit `count` steam cells on a deterministic ring around a world point.
    /// Used when a flaming body enters water (NSTY-202). Returns cells emitted.
    pub fn emit_steam_around_world(&mut self, wx: f32, wy: f32, count: usize) -> usize {
        let Some((cx, cy)) = Self::world_to_cell(wx, wy) else {
            return 0;
        };
        let mut emitted = 0usize;
        // Fixed spiral offsets in deterministic order.
        let mut ring = 1i32;
        let mut offset = 0usize;
        while emitted < count && ring <= 12 {
            let mut placed = false;
            for k in 0..ring * 8 {
                let side = k / (ring * 2);
                let step = k % (ring * 2);
                let (dx, dy) = match side {
                    0 => (step - ring, -ring),
                    1 => (ring, step - ring),
                    2 => (ring - step, ring),
                    _ => (-ring, ring - step),
                };
                let x = cx as i32 + dx;
                let y = cy as i32 + dy;
                if !Self::in_bounds(x, y) {
                    continue;
                }
                let (ux, uy) = (x as usize, y as usize);
                let cur = self.cells[uy * GRID_W + ux];
                if cur == EMPTY || cur == WATER || cur == RAIN {
                    self.set_cell(ux, uy, STEAM);
                    self.temp[uy * GRID_W + ux] = self.temp[uy * GRID_W + ux].max(105.0);
                    emitted += 1;
                    placed = true;
                    if emitted >= count {
                        break;
                    }
                }
            }
            if !placed {
                ring += 1;
            } else {
                offset += 1;
                if offset.is_multiple_of(2) {
                    ring += 1;
                }
            }
        }
        emitted
    }

    /// Fill a point with fluid/temperature (e.g. a liquid body leaking or touching the grid).
    pub fn paint_cell_at_world(&mut self, wx: f32, wy: f32, cell: u8) {
        if let Some((cx, cy)) = Self::world_to_cell(wx, wy) {
            let cur = self.cells[cy * GRID_W + cx];
            if cur == EMPTY || cur == cell {
                self.set_cell(cx, cy, cell);
            }
        }
    }

    pub fn count_cell(&self, cell: u8) -> usize {
        self.cells.iter().filter(|&&c| c == cell).count()
    }

    pub fn non_empty(&self) -> u32 {
        self.non_empty
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn active(&self) -> bool {
        self.non_empty > 0 || self.chunks.iter().any(|&c| c)
    }

    /// Deterministic content hash (cells + quantized temperatures + wind).
    pub fn state_hash(&self) -> u64 {
        let mut h: u64 = 0xcbf29ce484222325;
        let mut mix = |v: u64| {
            h ^= v;
            h = h.wrapping_mul(0x100000001b3);
        };
        for i in 0..GRID_CELLS {
            let c = self.cells[i];
            if c != EMPTY {
                mix(i as u64);
                mix(c as u64);
                mix((self.temp[i] * 100.0).round() as i64 as u64);
                mix((self.wind[i] * 100.0).round() as i64 as u64);
                mix(self.life[i] as u64);
            }
        }
        mix(self.steps);
        h
    }

    /// Pack the grid as RGBA8 pixels (256 x 144) for a single dynamic texture upload.
    pub fn export_rgba(&self) -> Vec<u8> {
        let mut out = vec![0u8; GRID_CELLS * 4];
        for i in 0..GRID_CELLS {
            let c = self.cells[i];
            if c == EMPTY {
                continue;
            }
            let t = self.temp[i];
            let (r, g, b, a) = match c {
                WATER => {
                    let cold = (-t / 30.0).clamp(0.0, 1.0);
                    (
                        (78.0 - 40.0 * cold) as u8,
                        (168.0 - 20.0 * cold) as u8,
                        (222.0 + 20.0 * cold) as u8,
                        205,
                    )
                }
                RAIN => (120, 190, 240, 200),
                OIL => (64, 48, 36, 230),
                FIRE => {
                    let hot = (self.life[i] as f32 / 24.0).clamp(0.0, 1.0);
                    (
                        (255.0 - 20.0 * hot) as u8,
                        (110.0 + 100.0 * hot) as u8,
                        40,
                        255,
                    )
                }
                SMOKE => (90, 90, 100, 130),
                STEAM => (230, 240, 250, 150),
                SAND => (215, 180, 130, 255),
                ICE => (169, 220, 255, 235),
                LAVA => (232, 70, 30, 255),
                _ => (255, 0, 255, 255),
            };
            let o = i * 4;
            out[o] = r;
            out[o + 1] = g;
            out[o + 2] = b;
            out[o + 3] = a;
        }
        out
    }

    /// Advance one tick. `tick` selects the X-scanline direction.
    pub fn step(&mut self, dt: f32, cfg: &WorldConfig, tick: u64) {
        self.steps += 1;
        let ambient = cfg.temperature_c;
        let relax = (dt * 3.0).clamp(0.0, 1.0);
        let wind_decay = (1.0 - dt * 2.0).clamp(0.0, 1.0);
        let oxygen_low = cfg.oxygen < 0.12;
        let left_to_right = tick.is_multiple_of(2);
        let mut next_chunks = [false; CHUNK_COUNT];

        // Current active chunks are those marked for this tick.
        let active = self.chunks;
        self.chunks = [false; CHUNK_COUNT];
        self.moved.fill(false);

        for c in 0..CHUNK_COUNT {
            if !active[c] {
                continue;
            }
            let cx = c % CHUNKS_X;
            let cy = c / CHUNKS_X;
            if cx >= GRID_W.div_ceil(CHUNK_SIZE) {
                continue;
            }
            let x0 = cx * CHUNK_SIZE;
            let x1 = (x0 + CHUNK_SIZE).min(GRID_W);
            let y0 = cy * CHUNK_SIZE;
            let y1 = (y0 + CHUNK_SIZE).min(GRID_H);
            let mut chunk_awake = false;
            for y in y0..y1 {
                if left_to_right {
                    for x in x0..x1 {
                        if self.step_cell(
                            x,
                            y,
                            dt,
                            relax,
                            wind_decay,
                            ambient,
                            oxygen_low,
                            &mut next_chunks,
                        ) {
                            chunk_awake = true;
                        }
                    }
                } else {
                    for x in (x0..x1).rev() {
                        if self.step_cell(
                            x,
                            y,
                            dt,
                            relax,
                            wind_decay,
                            ambient,
                            oxygen_low,
                            &mut next_chunks,
                        ) {
                            chunk_awake = true;
                        }
                    }
                }
            }
            if chunk_awake {
                next_chunks[c] = true;
            }
        }
        self.chunks = next_chunks;
        if self.changed_this_step {
            self.revision += 1;
            self.changed_this_step = false;
        }
    }

    #[inline(always)]
    fn wake_one(next: &mut [bool; CHUNK_COUNT], x: usize, y: usize) {
        next[(y / CHUNK_SIZE) * CHUNKS_X + (x / CHUNK_SIZE)] = true;
    }

    #[inline(always)]
    fn swap_cells(&mut self, i: usize, j: usize, next: &mut [bool; CHUNK_COUNT]) {
        self.cells.swap(i, j);
        self.temp.swap(i, j);
        self.life.swap(i, j);
        self.moved[i] = true;
        self.moved[j] = true;
        self.changed_this_step = true;
        let (xi, yi) = (i % GRID_W, i / GRID_W);
        let (xj, yj) = (j % GRID_W, j / GRID_W);
        Self::wake_one(next, xi, yi);
        Self::wake_one(next, xj, yj);
    }

    #[inline(always)]
    fn change_cell(&mut self, i: usize, to: u8, next: &mut [bool; CHUNK_COUNT]) {
        let old = self.cells[i];
        if old == to {
            return;
        }
        if old == EMPTY && to != EMPTY {
            self.non_empty += 1;
        } else if old != EMPTY && to == EMPTY {
            self.non_empty -= 1;
        }
        self.cells[i] = to;
        match to {
            FIRE => {
                self.life[i] = 24;
                self.temp[i] = self.temp[i].max(320.0);
            }
            STEAM => {
                self.life[i] = 120;
                self.temp[i] = self.temp[i].max(101.0);
            }
            SMOKE => {
                self.life[i] = 30;
            }
            _ => self.life[i] = 0,
        }
        self.changed_this_step = true;
        let (x, y) = (i % GRID_W, i / GRID_W);
        Self::wake_one(next, x, y);
    }

    #[inline(always)]
    fn can_gas_move_into(target: u8) -> bool {
        target == EMPTY
    }

    #[allow(clippy::too_many_arguments)]
    #[inline(always)]
    fn step_cell(
        &mut self,
        x: usize,
        y: usize,
        _dt: f32,
        relax: f32,
        wind_decay: f32,
        ambient: f32,
        oxygen_low: bool,
        next: &mut [bool; CHUNK_COUNT],
    ) -> bool {
        let i = y * GRID_W + x;
        if self.moved[i] {
            return false;
        }
        let cell = self.cells[i];
        if cell == EMPTY {
            return false;
        }
        // Ambient relaxation + wind decay (fast path when already at ambient).
        let mut t = self.temp[i];
        if (t - ambient).abs() > 0.001 {
            t = (t + (ambient - t) * relax).clamp(-273.15, 1200.0);
            self.temp[i] = t;
        }
        if self.wind[i] != 0.0 {
            self.wind[i] *= wind_decay;
            if self.wind[i].abs() < 0.001 {
                self.wind[i] = 0.0;
            } else {
                Self::wake_one(next, x, y);
            }
        }
        match cell {
            WATER => {
                if self.phase_enabled && t < 0.0 {
                    self.change_cell(i, ICE, next);
                    return true;
                }
                if self.phase_enabled && t > 100.0 {
                    self.change_cell(i, STEAM, next);
                    return true;
                }
                self.move_liquid(i, x, y, next);
            }
            RAIN => {
                if self.phase_enabled && t < 0.0 {
                    self.change_cell(i, ICE, next);
                    return true;
                }
                self.move_liquid(i, x, y, next);
                // Rain that settles turns into a water cell.
                if !self.moved[i] && (y + 1 >= GRID_H || self.cells[i] == RAIN) {
                    self.change_cell(i, WATER, next);
                }
            }
            OIL => {
                if self.phase_enabled && t < 0.0 {
                    self.change_cell(i, ICE, next);
                    return true;
                }
                self.move_liquid(i, x, y, next);
            }
            SAND => {
                self.move_sand(i, x, y, next);
            }
            ICE => {
                if self.phase_enabled && t > 0.0 {
                    self.change_cell(i, WATER, next);
                    return true;
                }
                // Ice cools touching cells slightly.
                self.apply_neighbor_heat(x, y, 0.0, 0.08, next);
            }
            FIRE => {
                let mut touching_water = false;
                for (nx, ny) in [
                    (x as i32 - 1, y as i32),
                    (x as i32 + 1, y as i32),
                    (x as i32, y as i32 - 1),
                    (x as i32, y as i32 + 1),
                ] {
                    if Self::in_bounds(nx, ny) {
                        let c = self.cells[ny as usize * GRID_W + nx as usize];
                        if matches!(c, WATER | RAIN) {
                            touching_water = true;
                            break;
                        }
                    }
                }
                if touching_water {
                    self.change_cell(i, SMOKE, next);
                    self.temp[i] = self.temp[i].min(120.0);
                    return true;
                }
                if oxygen_low && self.life[i] > 3 {
                    self.life[i] = 3;
                }
                if self.life[i] <= 1 {
                    // Dies within <= 3 ticks in low oxygen; turns into smoke normally.
                    self.change_cell(i, if oxygen_low { EMPTY } else { SMOKE }, next);
                    return true;
                }
                self.life[i] -= 1;
                self.revision += 1;
                self.apply_neighbor_heat(x, y, 320.0, 0.22, next);
            }
            SMOKE | STEAM => {
                // Gases rise, spread sideways, and eventually fade/condense.
                if self.life[i] <= 1 {
                    if cell == STEAM && self.phase_enabled && t < 100.0 {
                        self.change_cell(i, WATER, next);
                    } else {
                        self.change_cell(i, EMPTY, next);
                    }
                    return true;
                }
                self.life[i] -= 1;
                if y > 0
                    && Self::can_gas_move_into(self.cells[i - GRID_W])
                    && !self.moved[i - GRID_W]
                {
                    self.swap_cells(i, i - GRID_W, next);
                    return true;
                }
                let alt = (x + (self.steps as usize)).is_multiple_of(2);
                let dirs = if alt { [-1i32, 1] } else { [1, -1] };
                if y > 0 {
                    for dx in dirs {
                        let nx = x as i32 + dx;
                        let ny = y as i32 - 1;
                        if Self::in_bounds(nx, ny) {
                            let j = ny as usize * GRID_W + nx as usize;
                            if Self::can_gas_move_into(self.cells[j]) && !self.moved[j] {
                                self.swap_cells(i, j, next);
                                return true;
                            }
                        }
                    }
                }
                for dx in dirs {
                    let nx = x as i32 + dx;
                    if Self::in_bounds(nx, y as i32) {
                        let j = y * GRID_W + nx as usize;
                        if Self::can_gas_move_into(self.cells[j]) && !self.moved[j] {
                            self.swap_cells(i, j, next);
                            return true;
                        }
                    }
                }
            }
            LAVA => {
                self.temp[i] = self.temp[i].max(700.0);
                // Boil touching water into steam and heat neighbours.
                for (nx, ny) in [
                    (x as i32 - 1, y as i32),
                    (x as i32 + 1, y as i32),
                    (x as i32, y as i32 - 1),
                    (x as i32, y as i32 + 1),
                ] {
                    if Self::in_bounds(nx, ny) {
                        let j = ny as usize * GRID_W + nx as usize;
                        let c = self.cells[j];
                        if c == WATER && self.phase_enabled {
                            self.temp[j] = 105.0;
                            self.change_cell(j, STEAM, next);
                        }
                    }
                }
                self.apply_neighbor_heat(x, y, 500.0, 0.2, next);
            }
            _ => {}
        }
        true
    }

    fn apply_neighbor_heat(
        &mut self,
        x: usize,
        y: usize,
        target: f32,
        rate: f32,
        next: &mut [bool; CHUNK_COUNT],
    ) {
        for (nx, ny) in [
            (x as i32 - 1, y as i32),
            (x as i32 + 1, y as i32),
            (x as i32, y as i32 - 1),
            (x as i32, y as i32 + 1),
        ] {
            if Self::in_bounds(nx, ny) {
                let j = ny as usize * GRID_W + nx as usize;
                if self.cells[j] != EMPTY {
                    self.temp[j] += (target - self.temp[j]) * rate;
                    Self::wake_one(next, nx as usize, ny as usize);
                }
            }
        }
    }

    #[inline(always)]
    fn try_liquid(&mut self, i: usize, j: usize, next: &mut [bool; CHUNK_COUNT]) -> bool {
        let c = self.cells[j];
        if (c == EMPTY || c == SMOKE || c == STEAM) && !self.moved[j] {
            self.swap_cells(i, j, next);
            true
        } else {
            false
        }
    }

    #[inline(always)]
    fn try_sand(&mut self, i: usize, j: usize, next: &mut [bool; CHUNK_COUNT]) -> bool {
        let c = self.cells[j];
        if (c == EMPTY || c == WATER || c == RAIN || c == OIL || c == SMOKE || c == STEAM)
            && !self.moved[j]
        {
            self.swap_cells(i, j, next);
            true
        } else {
            false
        }
    }

    #[inline(always)]
    fn move_liquid(&mut self, i: usize, x: usize, y: usize, next: &mut [bool; CHUNK_COUNT]) {
        let alt = self.steps.is_multiple_of(2);
        if y + 1 < GRID_H {
            let down = i + GRID_W;
            if self.try_liquid(i, down, next) {
                return;
            }
            if alt {
                if x > 0 && self.try_liquid(i, down - 1, next) {
                    return;
                }
                if x + 1 < GRID_W && self.try_liquid(i, down + 1, next) {
                    return;
                }
            } else {
                if x + 1 < GRID_W && self.try_liquid(i, down + 1, next) {
                    return;
                }
                if x > 0 && self.try_liquid(i, down - 1, next) {
                    return;
                }
            }
        }
        if alt {
            if x > 0 && self.try_liquid(i, i - 1, next) {
                return;
            }
            if x + 1 < GRID_W {
                let _ = self.try_liquid(i, i + 1, next);
            }
        } else {
            if x + 1 < GRID_W && self.try_liquid(i, i + 1, next) {
                return;
            }
            if x > 0 {
                let _ = self.try_liquid(i, i - 1, next);
            }
        }
    }

    #[inline(always)]
    fn move_sand(&mut self, i: usize, x: usize, y: usize, next: &mut [bool; CHUNK_COUNT]) {
        if y + 1 < GRID_H {
            let down = i + GRID_W;
            if self.try_sand(i, down, next) {
                return;
            }
            if self.steps.is_multiple_of(2) {
                if x > 0 && self.try_sand(i, down - 1, next) {
                    return;
                }
                if x + 1 < GRID_W {
                    let _ = self.try_sand(i, down + 1, next);
                }
            } else {
                let moved = x + 1 < GRID_W && self.try_sand(i, down + 1, next);
                if !moved && x > 0 {
                    let _ = self.try_sand(i, down - 1, next);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splash_transfers_wind_to_liquid_in_the_overlap_not_dry_or_remote_cells() {
        let mut grid = CellularGrid::new(20.0);
        let pos = CellularGrid::cell_to_world(100, 60);
        grid.set_cell(100, 63, WATER);
        grid.set_cell(103, 60, OIL);
        grid.set_cell(130, 63, WATER);
        let before = grid.non_empty();
        let contact = grid.liquid_contact(pos, 0.15);
        assert!(contact.immersion > 0.0 && contact.immersion < 1.0);
        assert!(contact.displaced_density < contact.immersion);
        assert_eq!(
            contact.water_point,
            Some(CellularGrid::cell_to_world(100, 63))
        );
        grid.splash_liquid(pos, 0.15, 2.0);
        assert_eq!(
            grid.non_empty(),
            before,
            "wind cannot add/remove liquid cells"
        );
        assert_eq!(grid.wind[CellularGrid::index(100, 60)], 0.0);
        assert_eq!(grid.wind[CellularGrid::index(130, 63)], 0.0);
        assert!(grid.wind[CellularGrid::index(100, 63)] > 0.0);
        assert!(grid.wind[CellularGrid::index(103, 60)] > 0.0);
        assert_eq!(grid.wind.iter().filter(|v| **v != 0.0).count(), 2);
        grid.splash_liquid([f32::NAN, 0.0], 0.15, f32::INFINITY);
        assert!(grid.wind.iter().copied().all(f32::is_finite));
    }

    fn cfg(temp: f32, oxygen: f32) -> WorldConfig {
        WorldConfig {
            temperature_c: temp,
            oxygen,
            ..Default::default()
        }
    }

    fn run_grid(g: &mut CellularGrid, c: &WorldConfig, ticks: usize) {
        for t in 0..ticks {
            g.step(1.0 / 60.0, c, t as u64);
        }
    }

    #[test]
    fn grid_layout_and_chunks() {
        assert_eq!(GRID_W, 256);
        assert_eq!(GRID_H, 144);
        assert_eq!(CHUNK_COUNT, 45);
        let g = CellularGrid::new(20.0);
        assert_eq!(g.cells.len(), 36864);
        assert_eq!(g.temp.len(), 36864);
        assert_eq!(g.wind.len(), 36864);
    }

    #[test]
    fn closed_basin_water_mass_conserved_600_ticks() {
        let c = cfg(20.0, 0.21);
        let mut g = CellularGrid::new(20.0);
        let mut initial = 0usize;
        // Closed basin: the grid border is sealed. A full floor layer plus a tall
        // central column collapses and levels out over the 600 ticks.
        for y in 114..144 {
            for x in 0..GRID_W {
                g.set_cell(x, y, WATER);
                initial += 1;
            }
        }
        for y in 60..114 {
            for x in 100..156 {
                g.set_cell(x, y, WATER);
                initial += 1;
            }
        }
        assert_eq!(initial, 30 * 256 + 54 * 56);
        for t in 0..600 {
            g.step(1.0 / 60.0, &c, t);
            assert_eq!(
                g.count_cell(WATER) + g.count_cell(STEAM) + g.count_cell(ICE),
                initial,
                "mass leaked at tick {t}"
            );
        }
        assert_eq!(g.count_cell(WATER), initial);
        assert_eq!(g.count_cell(STEAM), 0);
        assert_eq!(g.count_cell(ICE), 0);
    }

    #[test]
    fn symmetric_sand_and_water_spread() {
        // Water blob.
        let c = cfg(20.0, 0.21);
        let mut g = CellularGrid::new(20.0);
        for y in 30..44 {
            for x in 116..140 {
                g.set_cell(x, y, WATER);
            }
        }
        run_grid(&mut g, &c, 180);
        let (mut left, mut right) = (0usize, 0usize);
        for y in 0..GRID_H {
            for x in 0..GRID_W {
                if g.cell(x, y) == WATER {
                    if x < 128 {
                        left += 1;
                    } else {
                        right += 1;
                    }
                }
            }
        }
        let total = left + right;
        let diff = left.abs_diff(right) as f32 / total.max(1) as f32;
        assert!(
            diff <= 0.02,
            "water spread asymmetric: left={left} right={right} diff={diff}"
        );

        // Sand pile.
        let mut s = CellularGrid::new(20.0);
        for y in 30..40 {
            for x in 120..136 {
                s.set_cell(x, y, SAND);
            }
        }
        run_grid(&mut s, &c, 240);
        let (mut sl, mut sr) = (0usize, 0usize);
        for y in 0..GRID_H {
            for x in 0..GRID_W {
                if s.cell(x, y) == SAND {
                    if x < 128 {
                        sl += 1;
                    } else {
                        sr += 1;
                    }
                }
            }
        }
        let stotal = sl + sr;
        let sdiff = sl.abs_diff(sr) as f32 / stotal.max(1) as f32;
        assert!(
            sdiff <= 0.02,
            "sand spread asymmetric: left={sl} right={sr} diff={sdiff}"
        );
    }

    #[test]
    fn three_world_configs_phase_changes() {
        // Earth: 25 C, 21% O2 -> water stays liquid.
        let earth = cfg(25.0, 0.21);
        let mut g = CellularGrid::new(25.0);
        for x in 60..65 {
            g.set_cell(x, 60, WATER);
        }
        run_grid(&mut g, &earth, 120);
        assert_eq!(g.count_cell(WATER), 5, "Earth water should stay liquid");
        assert_eq!(g.count_cell(ICE), 0);

        // Antarctica: -25 C, 21% O2 -> water freezes.
        let antarctica = cfg(-25.0, 0.21);
        let mut a = CellularGrid::new(-25.0);
        for y in 40..70 {
            for x in 50..80 {
                a.set_cell(x, y, WATER);
            }
        }
        run_grid(&mut a, &antarctica, 180);
        assert_eq!(
            a.count_cell(WATER),
            0,
            "Antarctica water should freeze to ice"
        );
        assert!(a.count_cell(ICE) > 0);

        // Low-O2 (vacuum) world: 20 C, 0% O2 -> fire dies in <= 3 ticks.
        let low_o2 = cfg(20.0, 0.0);
        let mut m = CellularGrid::new(20.0);
        for x in 10..20 {
            m.set_cell(x, 80, FIRE);
        }
        let mut ticks_to_die = None;
        for t in 0..3 {
            m.step(1.0 / 60.0, &low_o2, t as u64);
            if m.count_cell(FIRE) == 0 {
                ticks_to_die = Some(t + 1);
                break;
            }
        }
        assert!(
            ticks_to_die.is_some(),
            "vacuum fire must extinguish within 3 ticks"
        );
        // Water contact also extinguishes fire.
        let mut w = CellularGrid::new(20.0);
        w.set_cell(30, 80, FIRE);
        w.set_cell(31, 80, WATER);
        w.step(1.0 / 60.0, &cfg(20.0, 1.0), 0);
        assert_eq!(w.cell(30, 80), SMOKE);
    }

    #[test]
    fn water_boils_above_100c() {
        let hot = cfg(20.0, 0.21);
        let mut g = CellularGrid::new(20.0);
        g.set_cell(100, 100, WATER);
        g.set_cell_temp(100, 100, 150.0);
        g.step(1.0 / 60.0, &hot, 0);
        assert_eq!(g.cell(100, 100), STEAM);
    }

    #[test]
    fn full_grid_step_timing_benchmark() {
        let c = cfg(20.0, 0.21);
        let mut g = CellularGrid::new(20.0);
        for y in 0..GRID_H {
            for x in 0..GRID_W {
                let cell = match (x / 32 + y / 24) % 6 {
                    0 => SAND,
                    1 => WATER,
                    2 => OIL,
                    3 => WATER,
                    4 => SAND,
                    _ => {
                        if y > 100 {
                            WATER
                        } else {
                            EMPTY
                        }
                    }
                };
                if cell != EMPTY {
                    g.set_cell(x, y, cell);
                }
            }
        }
        // Add hot spots so fire/phase code also runs.
        for k in 0..24 {
            g.set_cell(8 + k * 10, 20, FIRE);
            g.set_cell(20 + k * 9, 110, ICE);
            g.set_cell(30 + k * 7, 60, LAVA);
        }
        let active = g.count_cell(WATER) + g.count_cell(SAND) + g.count_cell(OIL);
        assert!(active > 20000);
        // Warm up, then time.
        run_grid(&mut g, &c, 5);
        let t0 = std::time::Instant::now();
        let ticks = 60;
        for t in 0..ticks {
            g.step(1.0 / 60.0, &c, t as u64);
        }
        let avg_ms = t0.elapsed().as_secs_f64() * 1000.0 / ticks as f64;
        println!("grid full active benchmark: {avg_ms:.3} ms/tick (debug build target < 1.0 ms in release)");
        assert!(avg_ms.is_finite());
        // Release target is < 1.0 ms. Debug builds are much slower; keep a generous guard.
        #[cfg(not(debug_assertions))]
        assert!(avg_ms < 1.0, "grid step exceeded 1.0 ms: {avg_ms}");
        #[cfg(debug_assertions)]
        assert!(avg_ms < 100.0, "grid step unreasonably slow: {avg_ms}");
    }
}
