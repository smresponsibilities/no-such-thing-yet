//! NSTY-404: stateless physics win-predicate evaluator. Zero hardcoded solution words.
use crate::grid;
use crate::World;
use serde::{Deserialize, Serialize};

fn default_op() -> String {
    "eq".into()
}
fn default_gap() -> f32 {
    2.5
}
fn default_depth() -> f32 {
    1.0
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SituationFile {
    #[serde(rename = "schemaVersion")]
    pub schema_version: u32,
    pub situations: Vec<Situation>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Situation {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub target_noun: Option<String>,
    pub predicates: Vec<Predicate>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Predicate {
    EntityInZone {
        zone: [f32; 4],
        #[serde(default)]
        word: Option<String>,
    },
    FireCountEq {
        #[serde(default = "default_op")]
        op: String,
        value: u32,
        #[serde(default)]
        word: Option<String>,
    },
    EntityAlive {
        word: String,
    },
    BridgeSpanConnected {
        zone: [f32; 4],
        #[serde(default = "default_gap")]
        max_gap: f32,
    },
    TempBelow {
        zone: [f32; 4],
        threshold: f32,
    },
    WaterDepthAbove {
        zone: [f32; 4],
        #[serde(default = "default_depth")]
        min_depth: f32,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PredicateResult {
    #[serde(rename = "type")]
    pub kind: String,
    pub ok: bool,
    pub detail: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SituationEval {
    pub status: String,
    pub won: bool,
    pub predicates: Vec<PredicateResult>,
}

/// Match an entity against a word filter: object suffix (`in.chai` -> `chai`), alias label, or id.
pub fn word_matches(e: &crate::Entity, word: &str) -> bool {
    let w = word.trim().to_lowercase().replace('_', "-");
    if w.is_empty() {
        return true;
    }
    let wid = e.word_id.to_lowercase();
    if wid == w {
        return true;
    }
    let suffix = wid
        .split_once('.')
        .map(|(_, s)| s.to_string())
        .unwrap_or_default();
    if suffix == w || suffix.replace(' ', "-") == w {
        return true;
    }
    e.label.to_lowercase() == w
}

/// Match an entity against a word filter, including lazily registered pack aliases
/// (`chai` -> `in.masala-chai`).
fn entity_matches(world: &World, e: &crate::Entity, word: &str) -> bool {
    if word_matches(e, word) {
        return true;
    }
    let key = word.trim().to_lowercase();
    !key.is_empty()
        && world
            .aliases
            .get(&key)
            .map(|id| id == &e.word_id)
            .unwrap_or(false)
}

fn in_zone(zone: [f32; 4], pos: [f32; 2]) -> bool {
    pos[0] >= zone[0] && pos[0] <= zone[2] && pos[1] >= zone[1] && pos[1] <= zone[3]
}

fn cell_bounds(zone: [f32; 4]) -> (usize, usize, usize, usize) {
    let cx0 = ((zone[0].max(0.0) / crate::WORLD_W) * grid::GRID_W as f32).floor() as usize;
    let cy0 = ((zone[1].max(0.0) / crate::WORLD_H) * grid::GRID_H as f32).floor() as usize;
    let cx1 =
        (((zone[2].min(crate::WORLD_W)) / crate::WORLD_W) * grid::GRID_W as f32).ceil() as usize;
    let cy1 =
        (((zone[3].min(crate::WORLD_H)) / crate::WORLD_H) * grid::GRID_H as f32).ceil() as usize;
    (
        cx0.min(grid::GRID_W.saturating_sub(1)),
        cy0.min(grid::GRID_H.saturating_sub(1)),
        cx1.min(grid::GRID_W),
        cy1.min(grid::GRID_H),
    )
}

fn eval_predicate(world: &World, pred: &Predicate) -> PredicateResult {
    match pred {
        Predicate::EntityInZone { zone, word } => {
            let hit = world.entities.iter().find(|e| {
                !e.dead
                    && !e.unknown
                    && in_zone(*zone, e.pos)
                    && word
                        .as_ref()
                        .map(|w| entity_matches(world, e, w))
                        .unwrap_or(true)
            });
            PredicateResult {
                kind: "entity_in_zone".into(),
                ok: hit.is_some(),
                detail: match hit {
                    Some(e) => format!(
                        "{} at [{:.2}, {:.2}] inside zone",
                        e.word_id, e.pos[0], e.pos[1]
                    ),
                    None => format!(
                        "no matching entity inside zone [{:.1},{:.1},{:.1},{:.1}]",
                        zone[0], zone[1], zone[2], zone[3]
                    ),
                },
            }
        }
        Predicate::FireCountEq { op, value, word } => {
            let mut count = 0u32;
            for e in &world.entities {
                if !e.dead
                    && e.burning > 0
                    && word
                        .as_ref()
                        .map(|w| entity_matches(world, e, w))
                        .unwrap_or(true)
                {
                    count += 1;
                }
            }
            if word.is_none() {
                count += world.grid.count_cell(grid::FIRE) as u32;
            }
            let ok = match op.as_str() {
                "gte" => count >= *value,
                "lte" => count <= *value,
                _ => count == *value,
            };
            PredicateResult {
                kind: "fire_count_eq".into(),
                ok,
                detail: format!("fire count {count} {op} {value}"),
            }
        }
        Predicate::EntityAlive { word } => {
            let hit = world
                .entities
                .iter()
                .any(|e| !e.dead && entity_matches(world, e, word));
            PredicateResult {
                kind: "entity_alive".into(),
                ok: hit,
                detail: format!("entity \"{word}\" alive: {hit}"),
            }
        }
        Predicate::BridgeSpanConnected { zone, max_gap } => {
            let mut pts: Vec<f32> = world
                .entities
                .iter()
                .filter(|e| !e.dead && !e.unknown && in_zone(*zone, e.pos))
                .map(|e| e.pos[0])
                .collect();
            pts.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let mut ok = pts.len() >= 2;
            let mut worst_gap = 0.0f32;
            if ok {
                for w in pts.windows(2) {
                    let gap = w[1] - w[0];
                    worst_gap = worst_gap.max(gap);
                    if gap > *max_gap {
                        ok = false;
                    }
                }
                let min_x = pts[0];
                let max_x = pts[pts.len() - 1];
                if min_x > zone[0] + *max_gap || max_x < zone[2] - *max_gap {
                    ok = false;
                }
            }
            PredicateResult {
                kind: "bridge_span_connected".into(),
                ok,
                detail: format!(
                    "{} nodes span [{:.2}..{:.2}], worst gap {:.2} (max {:.2})",
                    pts.len(),
                    pts.first().copied().unwrap_or(0.0),
                    pts.last().copied().unwrap_or(0.0),
                    worst_gap,
                    max_gap
                ),
            }
        }
        Predicate::TempBelow { zone, threshold } => {
            let (cx0, cy0, cx1, cy1) = cell_bounds(*zone);
            let mut min_t = f32::INFINITY;
            let mut cells = 0u32;
            for cy in cy0..cy1 {
                for cx in cx0..cx1 {
                    let t = world.grid.temp[cy * grid::GRID_W + cx];
                    if t < min_t {
                        min_t = t;
                    }
                    cells += 1;
                }
            }
            let ok = cells > 0 && min_t < *threshold;
            PredicateResult {
                kind: "temp_below".into(),
                ok,
                detail: format!("min cell temp {min_t:.2} C < {threshold:.2} C over {cells} cells"),
            }
        }
        Predicate::WaterDepthAbove { zone, min_depth } => {
            let (cx0, cy0, cx1, cy1) = cell_bounds(*zone);
            let mut max_depth = 0u32;
            for cx in cx0..cx1 {
                let mut depth = 0u32;
                for cy in cy0..cy1 {
                    let c = world.grid.cells[cy * grid::GRID_W + cx];
                    if matches!(c, grid::WATER | grid::RAIN | grid::ICE) {
                        depth += 1;
                    }
                }
                max_depth = max_depth.max(depth);
            }
            let ok = f32::from(max_depth as u16) > *min_depth;
            PredicateResult {
                kind: "water_depth_above".into(),
                ok,
                detail: format!("max water column depth {max_depth} cells > {min_depth}"),
            }
        }
    }
}

/// Evaluate every predicate. `won` requires at least one predicate and all predicates true.
pub fn evaluate(world: &World, sit: &Situation) -> SituationEval {
    let mut predicates: Vec<PredicateResult> = Vec::new();
    for p in &sit.predicates {
        predicates.push(eval_predicate(world, p));
    }
    let won = !predicates.is_empty() && predicates.iter().all(|p| p.ok);
    SituationEval {
        status: if won { "won".into() } else { "playing".into() },
        won,
        predicates,
    }
}
