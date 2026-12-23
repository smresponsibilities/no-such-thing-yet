//! NSTY-202: flat SoA chemistry arrays and a 2 m fixed-cell spatial hash.
//!
//! Everything here is deterministic: BTreeMap only, sorted query results, no hash maps.

use std::collections::BTreeMap;

pub const SPATIAL_CELL_M: f32 = 2.0;
pub const SPATIAL_MAX_RADIUS_M: f32 = 6.0;

/// Flat SoA chemistry storage, index-aligned with `World::entities`.
#[derive(Clone, Default)]
pub struct ChemSoA {
    pub temp: Vec<f32>,
    pub hp: Vec<f32>,
    pub traits_bitmask: Vec<u32>,
    pub charge: Vec<f32>,
}

impl ChemSoA {
    pub fn new() -> Self {
        Self::default()
    }

    /// Resize all four flat arrays to `len`, keeping existing values where possible.
    pub fn sync_len(&mut self, len: usize) {
        self.temp.resize(len, 20.0);
        self.hp.resize(len, 1.0);
        self.traits_bitmask.resize(len, 0);
        self.charge.resize(len, 0.0);
        self.temp.truncate(len);
        self.hp.truncate(len);
        self.traits_bitmask.truncate(len);
        self.charge.truncate(len);
    }
}

/// 2 m fixed-cell spatial hash used for magnetism, shockwaves, creature vision,
/// and electricity adjacency. Queries return sorted, deduplicated indices.
#[derive(Clone, Default)]
pub struct SpatialHash {
    cells: BTreeMap<(i32, i32), Vec<usize>>,
    count: usize,
}

impl SpatialHash {
    pub fn new() -> Self {
        Self::default()
    }

    #[inline]
    fn key(cx: f32, cy: f32) -> (i32, i32) {
        (
            (cx / SPATIAL_CELL_M).floor() as i32,
            (cy / SPATIAL_CELL_M).floor() as i32,
        )
    }

    pub fn rebuild(&mut self, positions: &[[f32; 2]]) {
        self.cells.clear();
        self.count = positions.len();
        for (i, p) in positions.iter().enumerate() {
            if p[0].is_finite() && p[1].is_finite() {
                let key = Self::key(p[0], p[1]);
                self.cells.entry(key).or_default().push(i);
            }
        }
    }

    /// All entity indices whose 2 m cell is within `radius` of (cx, cy).
    /// The radius is clamped to `SPATIAL_MAX_RADIUS_M`; results are sorted ascending.
    pub fn candidates(&self, cx: f32, cy: f32, radius: f32) -> Vec<usize> {
        let r = radius.max(0.0).min(SPATIAL_MAX_RADIUS_M);
        if !cx.is_finite() || !cy.is_finite() {
            return Vec::new();
        }
        let min = Self::key(cx - r, cy - r);
        let max = Self::key(cx + r, cy + r);
        let mut out: Vec<usize> = Vec::new();
        for gx in min.0..=max.0 {
            for gy in min.1..=max.1 {
                if let Some(list) = self.cells.get(&(gx, gy)) {
                    out.extend_from_slice(list);
                }
            }
        }
        out.sort_unstable();
        out.dedup();
        out
    }

    pub fn len(&self) -> usize {
        self.count
    }

    pub fn is_empty(&self) -> bool {
        self.count == 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spatial_hash_returns_sorted_candidates() {
        let mut h = SpatialHash::new();
        let pos = [[1.0, 1.0], [1.5, 1.2], [5.0, 1.0], [1.1, 3.0]];
        h.rebuild(&pos);
        let c = h.candidates(1.2, 1.2, 2.0);
        assert_eq!(c, vec![0, 1, 3]);
        // Deterministic and sorted even when rebuilt.
        h.rebuild(&pos);
        assert_eq!(h.candidates(1.2, 1.2, 2.0), vec![0, 1, 3]);
    }

    #[test]
    fn chem_soa_resizes_flat_arrays() {
        let mut c = ChemSoA::new();
        c.sync_len(4);
        assert_eq!(c.temp.len(), 4);
        assert_eq!(c.hp.len(), 4);
        assert_eq!(c.traits_bitmask.len(), 4);
        assert_eq!(c.charge.len(), 4);
        c.sync_len(2);
        assert_eq!(c.temp.len(), 2);
    }
}
