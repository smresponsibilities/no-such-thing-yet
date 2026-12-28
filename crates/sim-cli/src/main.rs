//! sim-cli: headless deterministic tape verifier and mutation tester.
//!
//! Usage:
//!   sim-cli verify-tapes [--cases DIR] [--out FILE] [--write]
//!   sim-cli verify-mutations [--cases DIR] [--json]
#![forbid(unsafe_code)]
#![allow(
    clippy::needless_range_loop,
    clippy::too_many_arguments,
    clippy::type_complexity
)]
use serde::{Deserialize, Serialize};
use sim_core::situation::Situation;
use sim_core::{SimEvent, Snapshot, World, WorldConfig, PX_PER_M};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct TapeSpawn {
    tick: u64,
    prompt: String,
    #[serde(default)]
    x: Option<f32>,
    #[serde(default)]
    y: Option<f32>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct TapeInjectNan {
    tick: u64,
    body: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct TapeForce {
    tick: u64,
    body: u32,
    ix: f32,
    iy: f32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct TapeGridFill {
    x: usize,
    y: usize,
    width: usize,
    height: usize,
    cell: String,
    #[serde(default)]
    temp: Option<f32>,
}
/// NSTY-402: optional tape assertions checked by verify-tapes (not stored in golden snapshots).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum TapeAssertion {
    TerrainReloadEqual,
    XLessThan { body: u32, value: f32 },
    BodyWet { body: u32, wet: bool },
    BodyVyLessThan { body: u32, value: f32 },
    GridWindAtLeast { value: f32 },
    BodyBurning { body: u32, burning: bool },
    BurningBodies { op: String, value: u32 },
    Ignitions { op: String, value: u64 },
    Extinguishments { op: String, value: u64 },
    WaterAtLeast { value: u64 },
    WaterFrozen,
    BodyYBetween { body: u32, min: f32, max: f32 },
    PeakActiveBodiesAtMost { value: usize },
    PeakHibernatedAtLeast { value: usize },
    HibernatedAtLeast { value: usize },
    EntityCountAtLeast { value: usize },
    ChunksLoadedAtLeast { value: usize },
    CameraX { x: f32 },
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TapeCameraPan {
    tick: u64,
    #[serde(default)]
    dx: f32,
    #[serde(default)]
    x: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Tape {
    name: String,
    seed: u64,
    #[serde(default)]
    config: Option<WorldConfig>,
    steps: u64,
    #[serde(default)]
    camera_pans: Vec<TapeCameraPan>,
    #[serde(default)]
    spawns: Vec<TapeSpawn>,
    #[serde(default)]
    inject_nan: Vec<TapeInjectNan>,
    #[serde(default)]
    grid_fills: Vec<TapeGridFill>,
    #[serde(default)]
    forces: Vec<TapeForce>,
    #[serde(default)]
    assertions: Vec<TapeAssertion>,
}

/// NSTY-404: a golden word-solution tape for one starter situation.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SituationTape {
    name: String,
    situation: String,
    #[serde(default)]
    solution_nouns: Vec<String>,
    seed: u64,
    steps: u64,
    #[serde(default)]
    spawns: Vec<TapeSpawn>,
    #[serde(default)]
    grid_fills: Vec<TapeGridFill>,
    #[serde(default)]
    forces: Vec<TapeForce>,
}

fn grid_cell_from_name(name: &str) -> u8 {
    match name {
        "water" => sim_core::grid::WATER,
        "rain" => sim_core::grid::RAIN,
        "oil" => sim_core::grid::OIL,
        "fire" => sim_core::grid::FIRE,
        "smoke" => sim_core::grid::SMOKE,
        "steam" => sim_core::grid::STEAM,
        "sand" => sim_core::grid::SAND,
        "ice" => sim_core::grid::ICE,
        "lava" => sim_core::grid::LAVA,
        _ => sim_core::grid::EMPTY,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TapeReport {
    name: String,
    snapshot: Snapshot,
    events: BTreeMap<String, u64>,
    events_total: usize,
}

#[derive(Debug, Clone, Copy)]
enum Fault {
    GravityPlus5,
    BurningDisabled,
    ExtraRngDraw,
    GridPhaseDisabled,
    ChunkRestorePerturbed,
}
impl Fault {
    fn name(self) -> &'static str {
        match self {
            Fault::GravityPlus5 => "gravity_plus_5_percent",
            Fault::BurningDisabled => "burning_rule_disabled",
            Fault::ExtraRngDraw => "extra_sim_rng_draw",
            Fault::GridPhaseDisabled => "grid_phase_change_disabled",
            Fault::ChunkRestorePerturbed => "chunk_restore_y_perturbed",
        }
    }
}

fn run_tape(tape: &Tape, fault: Option<Fault>) -> (TapeReport, World) {
    let mut cfg = tape.config.unwrap_or_default();
    if let Some(Fault::GravityPlus5) = fault {
        cfg.gravity *= 1.05;
    }
    let mut w = World::new(tape.seed, cfg);
    if let Some(Fault::GridPhaseDisabled) = fault {
        // Deliberate fault: cellular grid phase changes (freeze/melt/boil) never run.
        w.grid.phase_enabled = false;
    }
    if let Some(Fault::ChunkRestorePerturbed) = fault {
        // Deliberate fault: restored entities get a Y offset, breaking exact restore.
        w.restore_y_bias = 0.25;
    }
    for fill in &tape.grid_fills {
        let cell = grid_cell_from_name(&fill.cell);
        for y in fill.y..(fill.y + fill.height).min(sim_core::grid::GRID_H) {
            for x in fill.x..(fill.x + fill.width).min(sim_core::grid::GRID_W) {
                w.grid.set_cell(x, y, cell);
                if let Some(t) = fill.temp {
                    w.grid.set_cell_temp(x, y, t);
                }
            }
        }
    }
    let mut all_events: Vec<SimEvent> = Vec::new();
    for step in 0..tape.steps {
        for p in &tape.camera_pans {
            if p.tick == step {
                match p.x {
                    Some(x) => w.set_camera_x(x),
                    None => w.pan_camera(p.dx),
                }
            }
        }
        for s in &tape.spawns {
            if s.tick == step {
                match (s.x, s.y) {
                    (Some(x), Some(y)) => {
                        w.request_spawn_at(&s.prompt, [x / PX_PER_M, y / PX_PER_M])
                    }
                    _ => w.request_spawn(&s.prompt),
                }
            }
        }
        for n in &tape.inject_nan {
            if n.tick == step {
                w.inject_nan(n.body);
            }
        }
        for f in &tape.forces {
            if f.tick == step {
                w.impulse_body(f.body, f.ix, f.iy);
            }
        }
        if let Some(Fault::ExtraRngDraw) = fault {
            let _ = w.draw_sim();
        }
        if let Some(Fault::BurningDisabled) = fault {
            // Deliberate fault: strip flammability/heat so ignition cannot happen.
            for e in &mut w.entities {
                e.traits.flammable = false;
                if e.word_id != "core.fire" {
                    e.traits.heat = 0.0;
                    e.burning = 0;
                }
            }
        }
        w.step();
        all_events.extend(w.drain_events());
    }
    let mut counts: BTreeMap<String, u64> = BTreeMap::new();
    for e in &all_events {
        let key = match e {
            SimEvent::Spawn { .. } => "spawn",
            SimEvent::Collision { .. } => "collision",
            SimEvent::Ignition { .. } => "ignition",
            SimEvent::Extinguish { .. } => "extinguish",
            SimEvent::Melt { .. } => "melt",
            SimEvent::Quarantine { .. } => "quarantine",
            SimEvent::UnmappedWord { .. } => "unmapped_word",
            SimEvent::CapEvict { .. } => "cap_evict",
            SimEvent::Flee { .. } => "flee",
        };
        *counts.entry(key.to_string()).or_insert(0) += 1;
    }
    let snapshot = w.snapshot();
    (
        TapeReport {
            name: tape.name.clone(),
            snapshot,
            events: counts,
            events_total: all_events.len(),
        },
        w,
    )
}

fn cmp_u64(op: &str, actual: u64, value: u64) -> bool {
    match op {
        "gte" => actual >= value,
        "lte" => actual <= value,
        "gt" => actual > value,
        "lt" => actual < value,
        _ => actual == value,
    }
}

fn check_assertions(tape: &Tape, w: &World, report: &TapeReport) -> Vec<String> {
    let mut fails = Vec::new();
    for a in &tape.assertions {
        match a {
            TapeAssertion::TerrainReloadEqual => {
                let cfg = tape.config.unwrap_or_default();
                let a1 = World::new(tape.seed, cfg);
                let a2 = World::new(tape.seed, cfg);
                if a1.terrain_hash() != a2.terrain_hash() || a1.terrain_hash() != w.terrain_hash() {
                    fails.push("terrain hash differs across reloads".to_string());
                }
                if a1.snapshot().step_hash != a2.snapshot().step_hash {
                    fails.push("fresh-world snapshot hash differs across reloads".to_string());
                }
            }
            TapeAssertion::XLessThan { body, value } => {
                match w.entities.iter().find(|e| e.id == *body) {
                    Some(e) if e.pos[0] < *value => {}
                    Some(e) => {
                        fails.push(format!("body {body} x={:.3} is not < {value}", e.pos[0]))
                    }
                    None => fails.push(format!("body {body} missing")),
                }
            }
            TapeAssertion::BodyWet { body, wet } => {
                if !w.entities.iter().any(|e| e.id == *body && e.wet == *wet) {
                    fails.push(format!("body {body} did not report wet={wet}"));
                }
            }
            TapeAssertion::BodyVyLessThan { body, value } => {
                if !w
                    .entities
                    .iter()
                    .any(|e| e.id == *body && e.vel[1] < *value)
                {
                    fails.push(format!("body {body} has no vertical speed below {value}"));
                }
            }
            TapeAssertion::GridWindAtLeast { value } => {
                if !w.grid.wind.iter().any(|v| *v >= *value) {
                    fails.push(format!("no grid wind cells reached {value}"));
                }
            }
            TapeAssertion::BodyBurning { body, burning } => {
                match w.entities.iter().find(|e| e.id == *body) {
                    Some(e) if (e.burning > 0) == *burning => {}
                    Some(e) => fails.push(format!(
                        "body {body} burning={} expected {burning}",
                        e.burning > 0
                    )),
                    None => fails.push(format!("body {body} missing")),
                }
            }
            TapeAssertion::BurningBodies { op, value } => {
                let count = w
                    .entities
                    .iter()
                    .filter(|e| !e.dead && e.burning > 0)
                    .count() as u32;
                if !cmp_u64(op, u64::from(count), u64::from(*value)) {
                    fails.push(format!("burning bodies {count} not {op} {value}"));
                }
            }
            TapeAssertion::Ignitions { op, value } => {
                let n = report.events.get("ignition").copied().unwrap_or(0);
                if !cmp_u64(op, n, *value) {
                    fails.push(format!("ignitions {n} not {op} {value}"));
                }
            }
            TapeAssertion::Extinguishments { op, value } => {
                let n = report.events.get("extinguish").copied().unwrap_or(0);
                if !cmp_u64(op, n, *value) {
                    fails.push(format!("extinguish events {n} not {op} {value}"));
                }
            }
            TapeAssertion::WaterAtLeast { value } => {
                let n = w.grid.count_cell(sim_core::grid::WATER) as u64;
                if n < *value {
                    fails.push(format!("water cells {n} < {value}"));
                }
            }
            TapeAssertion::WaterFrozen => {
                let water = w.grid.count_cell(sim_core::grid::WATER);
                let ice = w.grid.count_cell(sim_core::grid::ICE);
                if water != 0 || ice == 0 {
                    fails.push(format!("water={water} ice={ice} (expected all frozen)"));
                }
            }
            TapeAssertion::BodyYBetween { body, min, max } => {
                match w.entities.iter().find(|e| e.id == *body) {
                    Some(e) if e.pos[1] >= *min && e.pos[1] <= *max => {}
                    Some(e) => fails.push(format!(
                        "body {body} y={:.3} is outside [{min}, {max}]",
                        e.pos[1]
                    )),
                    None => fails.push(format!("body {body} missing")),
                }
            }
            TapeAssertion::PeakActiveBodiesAtMost { value } => {
                if w.peak_active_bodies > *value || w.active_body_count() > *value {
                    fails.push(format!(
                        "peak active bodies {} (end {}) exceeds {value}",
                        w.peak_active_bodies,
                        w.active_body_count()
                    ));
                }
            }
            TapeAssertion::PeakHibernatedAtLeast { value } => {
                if w.peak_hibernated < *value {
                    fails.push(format!(
                        "peak hibernated {} is below {value}",
                        w.peak_hibernated
                    ));
                }
            }
            TapeAssertion::HibernatedAtLeast { value } => {
                let n = w.hibernated_count();
                if n < *value {
                    fails.push(format!("hibernated {n} is below {value}"));
                }
            }
            TapeAssertion::EntityCountAtLeast { value } => {
                if w.entities.len() < *value {
                    fails.push(format!(
                        "active entity count {} is below {value}",
                        w.entities.len()
                    ));
                }
            }
            TapeAssertion::ChunksLoadedAtLeast { value } => {
                let n = w.loaded_chunk_count();
                if n < *value {
                    fails.push(format!("loaded chunks {n} is below {value}"));
                }
            }
            TapeAssertion::CameraX { x } => {
                if (w.camera_x - *x).abs() > 0.01 {
                    fails.push(format!("camera_x {:.3} is not {x}", w.camera_x));
                }
            }
        }
    }
    fails
}

fn load_tapes(dir: &Path) -> Result<Vec<Tape>, String> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir)
        .map_err(|e| format!("cannot read cases dir {}: {e}", dir.display()))?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().map(|x| x == "json").unwrap_or(false))
        .filter(|p| {
            p.file_name()
                .map(|n| n.to_string_lossy().ends_with(".tape.json"))
                .unwrap_or(false)
        })
        .collect();
    files.sort();
    let mut tapes = Vec::new();
    for f in files {
        let text = std::fs::read_to_string(&f).map_err(|e| format!("{}: {e}", f.display()))?;
        let t: Tape = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", f.display()))?;
        tapes.push(t);
    }
    if tapes.is_empty() {
        return Err(format!("no *.tape.json files in {}", dir.display()));
    }
    Ok(tapes)
}

fn expected_path(cases_dir: &Path, name: &str) -> PathBuf {
    cases_dir
        .join("expected")
        .join(format!("{name}.snapshot.json"))
}

fn diff_snapshot(expected: &TapeReport, actual: &TapeReport) -> Vec<String> {
    let mut diffs = Vec::new();
    let e = serde_json::to_value(expected).unwrap_or_default();
    let a = serde_json::to_value(actual).unwrap_or_default();
    walk_diff("", &e, &a, &mut diffs);
    diffs
}

fn walk_diff(prefix: &str, e: &serde_json::Value, a: &serde_json::Value, out: &mut Vec<String>) {
    use serde_json::Value;
    match (e, a) {
        (Value::Object(eo), Value::Object(ao)) => {
            let mut keys: Vec<&String> = eo.keys().chain(ao.keys()).collect();
            keys.sort();
            keys.dedup();
            for k in keys {
                let path = if prefix.is_empty() {
                    k.clone()
                } else {
                    format!("{prefix}.{k}")
                };
                match (eo.get(k), ao.get(k)) {
                    (Some(ev), Some(av)) => walk_diff(&path, ev, av, out),
                    (Some(ev), None) => out.push(format!("{path}: expected {ev}, got <missing>")),
                    (None, Some(av)) => out.push(format!("{path}: expected <missing>, got {av}")),
                    _ => {}
                }
            }
        }
        (Value::Array(ea), Value::Array(aa)) => {
            if ea.len() != aa.len() {
                out.push(format!(
                    "{prefix}.length: expected {}, got {}",
                    ea.len(),
                    aa.len()
                ));
            }
            for i in 0..ea.len().min(aa.len()) {
                walk_diff(&format!("{prefix}[{i}]"), &ea[i], &aa[i], out);
            }
        }
        _ => {
            if e != a {
                out.push(format!("{prefix}: expected {e}, got {a}"));
            }
        }
    }
}

fn verify_tapes(cases_dir: &Path, out_file: Option<&Path>, write: bool) -> Result<(), String> {
    let tapes = load_tapes(cases_dir)?;
    let mut hashes: BTreeMap<String, String> = BTreeMap::new();
    let mut failures = 0usize;
    for tape in &tapes {
        let (report, world) = run_tape(tape, None);
        let exp_file = expected_path(cases_dir, &tape.name);
        if write {
            std::fs::create_dir_all(exp_file.parent().unwrap()).map_err(|e| e.to_string())?;
            std::fs::write(
                &exp_file,
                serde_json::to_string_pretty(&report).unwrap() + "\n",
            )
            .map_err(|e| e.to_string())?;
        }
        match std::fs::read_to_string(&exp_file) {
            Ok(text) => {
                let expected: TapeReport = serde_json::from_str(&text)
                    .map_err(|e| format!("{}: {e}", exp_file.display()))?;
                let diffs = diff_snapshot(&expected, &report);
                if diffs.is_empty() {
                    println!(
                        "ok   tape {} hash={} rngDraws={} bodies={}",
                        tape.name,
                        report.snapshot.step_hash,
                        report.snapshot.rng_draws,
                        report.snapshot.entity_count
                    );
                } else {
                    failures += 1;
                    println!("FAIL tape {} diffs:", tape.name);
                    for d in diffs.iter().take(10) {
                        println!("  - {d}");
                    }
                }
            }
            Err(e) => {
                failures += 1;
                println!(
                    "FAIL tape {}: no expected snapshot ({}); run with --write",
                    tape.name, e
                );
            }
        }
        let assertion_fails = check_assertions(tape, &world, &report);
        if !assertion_fails.is_empty() {
            failures += 1;
            println!("FAIL tape {} assertions:", tape.name);
            for d in assertion_fails {
                println!("  - {d}");
            }
        }
        hashes.insert(tape.name.clone(), report.snapshot.step_hash.clone());
    }
    if let Some(out) = out_file {
        if let Some(parent) = out.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let mut map = serde_json::Map::new();
        map.insert(
            "replayVersion".into(),
            serde_json::json!(sim_core::REPLAY_VERSION),
        );
        map.insert(
            "rapierVersion".into(),
            serde_json::json!(sim_core::RAPIER_VERSION),
        );
        let mut hashes_obj = serde_json::Map::new();
        for (k, v) in &hashes {
            hashes_obj.insert(k.clone(), serde_json::json!(v));
        }
        map.insert("hashes".into(), serde_json::Value::Object(hashes_obj));
        let text = serde_json::to_string_pretty(&serde_json::Value::Object(map)).unwrap() + "\n";
        std::fs::write(out, text).map_err(|e| e.to_string())?;
        println!("wrote {}", out.display());
    }
    if failures > 0 {
        return Err(format!("{failures} tape(s) failed"));
    }
    println!(
        "verify:tapes ok: {} deterministic golden tapes",
        tapes.len()
    );
    Ok(())
}

fn verify_mutations(cases_dir: &Path, json_out: bool) -> Result<(), String> {
    let tapes = load_tapes(cases_dir)?;
    let faults = [
        Fault::GravityPlus5,
        Fault::BurningDisabled,
        Fault::ExtraRngDraw,
        Fault::GridPhaseDisabled,
        Fault::ChunkRestorePerturbed,
    ];
    let mut report: Vec<serde_json::Value> = Vec::new();
    let mut missed = 0usize;
    for fault in faults {
        let mut detected = 0usize;
        let mut field_paths: Vec<String> = Vec::new();
        for tape in &tapes {
            let exp_file = expected_path(cases_dir, &tape.name);
            let expected: TapeReport =
                serde_json::from_str(&std::fs::read_to_string(&exp_file).map_err(|e| {
                    format!(
                        "{}: {e}; run verify-tapes --write first",
                        exp_file.display()
                    )
                })?)
                .map_err(|e| e.to_string())?;
            let actual = run_tape(tape, Some(fault)).0;
            let diffs = diff_snapshot(&expected, &actual);
            if !diffs.is_empty() {
                detected += 1;
                for d in diffs {
                    let field = d.split(':').next().unwrap_or("").to_string();
                    field_paths.push(format!("{}:{field}", tape.name));
                }
            }
            // Make sure fault never panics (all-finite output).
            if !actual
                .snapshot
                .step_hash
                .chars()
                .all(|c| c.is_ascii_hexdigit())
            {
                return Err(format!("fault {} produced invalid hash", fault.name()));
            }
        }
        // A deliberate fault is caught when at least one golden tape diverges.
        // It must never pass silently and must never panic.
        let ok = detected >= 1;
        if !ok {
            missed += 1;
        }
        if !json_out {
            println!(
                "{} mutation {}: detected on {}/{} tapes (fields: {})",
                if ok { "ok  " } else { "FAIL" },
                fault.name(),
                detected,
                tapes.len(),
                field_paths
                    .iter()
                    .take(4)
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(", ")
            );
        }
        report.push(serde_json::json!({
            "mutation": fault.name(),
            "tapes": tapes.len(),
            "detected": detected,
            "ok": ok,
            "fieldPaths": field_paths,
        }));
    }
    if json_out {
        println!("{}", serde_json::to_string_pretty(&report).unwrap());
    }
    if missed > 0 {
        return Err(format!("{missed} mutation(s) escaped detection"));
    }
    println!(
        "verify:mutations ok: all {} deliberate faults fail with exact field-path diffs",
        faults.len()
    );
    Ok(())
}

#[derive(Clone)]
struct SituationRun {
    tape: String,
    nouns: Vec<String>,
    won: bool,
    prompt_text: String,
}

/// NSTY-404: run every golden situation tape and enforce the 3-solution CI rule:
/// each starter situation needs 3 winning tapes with pairwise-disjoint solution nouns.
fn verify_situations(cases_dir: &Path, packs_dir: &Path) -> Result<(), String> {
    let sit_path = packs_dir.join("situations.json");
    let text = std::fs::read_to_string(&sit_path)
        .map_err(|e| format!("{}: {e}; run npm run build:packs first", sit_path.display()))?;
    let doc: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let entries = doc
        .get("situations")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    if entries.is_empty() {
        return Err("no starter situations in dist/packs/situations.json (run node tools/generate-earth-packs.mjs --only all --situations && npm run build:packs)".into());
    }
    let mut sit_entries: BTreeMap<String, serde_json::Value> = BTreeMap::new();
    for e in &entries {
        if let Some(id) = e.get("id").and_then(|v| v.as_str()) {
            sit_entries.insert(id.to_string(), e.clone());
        }
    }
    let mut files: Vec<PathBuf> = std::fs::read_dir(cases_dir)
        .map_err(|e| format!("cannot read situations dir {}: {e}", cases_dir.display()))?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .map(|n| n.to_string_lossy().ends_with(".tape.json"))
                .unwrap_or(false)
        })
        .collect();
    files.sort();
    if files.is_empty() {
        return Err(format!("no *.tape.json files in {}", cases_dir.display()));
    }
    let mut by_sit: BTreeMap<String, Vec<SituationRun>> = BTreeMap::new();
    let mut failures = 0usize;
    for f in &files {
        let text = std::fs::read_to_string(f).map_err(|e| format!("{}: {e}", f.display()))?;
        let tape: SituationTape =
            serde_json::from_str(&text).map_err(|e| format!("{}: {e}", f.display()))?;
        let Some(entry) = sit_entries.get(&tape.situation) else {
            println!(
                "FAIL tape {}: unknown situation \"{}\"",
                tape.name, tape.situation
            );
            failures += 1;
            continue;
        };
        let sit: Situation = serde_json::from_value(entry.clone())
            .map_err(|e| format!("situation {}: {e}", tape.situation))?;
        let wc_val = entry
            .get("worldConfig")
            .cloned()
            .unwrap_or_else(|| serde_json::json!({}));
        let wc: WorldConfig = serde_json::from_value(wc_val)
            .map_err(|e| format!("situation {} worldConfig: {e}", tape.situation))?;
        let bundle = entry
            .get("packBundle")
            .and_then(|v| v.as_str())
            .ok_or_else(|| format!("situation {} has no packBundle", tape.situation))?;
        let bundle_path = packs_dir.join(bundle);
        let bundle_text = std::fs::read_to_string(&bundle_path)
            .map_err(|e| format!("{}: {e}", bundle_path.display()))?;
        let mut w = World::new(tape.seed, wc);
        w.register_pack_json(&bundle_text)
            .map_err(|e| format!("{}: {e}", bundle_path.display()))?;
        for fill in &tape.grid_fills {
            let cell = grid_cell_from_name(&fill.cell);
            for y in fill.y..(fill.y + fill.height).min(sim_core::grid::GRID_H) {
                for x in fill.x..(fill.x + fill.width).min(sim_core::grid::GRID_W) {
                    w.grid.set_cell(x, y, cell);
                    if let Some(t) = fill.temp {
                        w.grid.set_cell_temp(x, y, t);
                    }
                }
            }
        }
        for step in 0..tape.steps {
            for s in &tape.spawns {
                if s.tick == step {
                    match (s.x, s.y) {
                        (Some(x), Some(y)) => {
                            w.request_spawn_at(&s.prompt, [x / PX_PER_M, y / PX_PER_M])
                        }
                        _ => w.request_spawn(&s.prompt),
                    }
                }
            }
            for fc in &tape.forces {
                if fc.tick == step {
                    w.impulse_body(fc.body, fc.ix, fc.iy);
                }
            }
            w.step();
            let _ = w.drain_events();
        }
        let eval = w.evaluate_situation(&sit);
        let prompt_text = tape
            .spawns
            .iter()
            .map(|s| s.prompt.to_lowercase())
            .collect::<Vec<_>>()
            .join(" | ");
        if !eval.won {
            failures += 1;
            let detail = eval
                .predicates
                .iter()
                .map(|p| format!("{}={} ({})", p.kind, p.ok, p.detail))
                .collect::<Vec<_>>()
                .join("; ");
            println!(
                "FAIL tape {} situation {}: {detail}",
                tape.name, tape.situation
            );
        } else {
            println!(
                "ok   tape {} -> {} ({})",
                tape.name, eval.status, tape.situation
            );
        }
        let nouns = tape
            .solution_nouns
            .iter()
            .map(|n| n.trim().to_lowercase())
            .filter(|n| !n.is_empty())
            .collect::<Vec<_>>();
        by_sit
            .entry(tape.situation.clone())
            .or_default()
            .push(SituationRun {
                tape: tape.name.clone(),
                nouns,
                won: eval.won,
                prompt_text,
            });
    }
    let mut total_ok = 0usize;
    for (sid, entry) in &sit_entries {
        let runs = by_sit.get(sid).cloned().unwrap_or_default();
        let target = entry
            .get("targetNoun")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_lowercase());
        let winners: Vec<SituationRun> = runs
            .into_iter()
            .filter(|r| r.won && !r.nouns.is_empty())
            .collect();
        let mut problems: Vec<String> = Vec::new();
        if winners.len() < 3 {
            problems.push(format!(
                "only {} winning solution tape(s), need 3",
                winners.len()
            ));
        }
        for (i, a) in winners.iter().enumerate() {
            for n in &a.nouns {
                if Some(n) == target.as_ref() {
                    problems.push(format!(
                        "{} uses the target noun \"{n}\" as a solution noun",
                        a.tape
                    ));
                }
                if !a.prompt_text.contains(n.as_str()) {
                    problems.push(format!(
                        "{} lists solution noun \"{n}\" that never appears in a spawn prompt",
                        a.tape
                    ));
                }
            }
            for b in winners.iter().skip(i + 1) {
                for n in &a.nouns {
                    if b.nouns.contains(n) {
                        problems.push(format!(
                            "overlapping primary noun \"{n}\" between {} and {}",
                            a.tape, b.tape
                        ));
                    }
                }
            }
        }
        if problems.is_empty() {
            total_ok += 1;
            println!(
                "ok   situation {sid}: {} winning tapes, disjoint nouns [{}]",
                winners.len(),
                winners
                    .iter()
                    .map(|w| w.nouns.join("+"))
                    .collect::<Vec<_>>()
                    .join(", ")
            );
        } else {
            failures += 1;
            println!("FAIL situation {sid}: {}", problems.join("; "));
        }
    }
    if failures > 0 {
        return Err(format!("{failures} situation tape/rule failure(s)"));
    }
    println!(
        "verify:situations ok: {total_ok} situations x 3 distinct winning solutions ({} tapes)",
        files.len()
    );
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("");
    if cmd == "forge-phrase" {
        let phrase = args[2..].join(" ");
        let forged = sim_core::forger::forge_phrase(&phrase);
        println!("{}", serde_json::to_string(&forged).unwrap());
        return;
    }
    if cmd == "forge-vectors" {
        let mut vectors_path = PathBuf::from("cases/forger_vectors.json");
        let mut vi = 2;
        while vi < args.len() {
            if args[vi] == "--vectors" {
                vi += 1;
                if let Some(v) = args.get(vi) {
                    vectors_path = PathBuf::from(v);
                }
            }
            vi += 1;
        }
        let raw = std::fs::read_to_string(&vectors_path)
            .unwrap_or_else(|e| panic!("{}: {e}", vectors_path.display()));
        let doc: serde_json::Value = serde_json::from_str(&raw).expect("forger vectors JSON");
        let vectors = doc["vectors"].as_array().expect("vectors array");
        for v in vectors {
            let phrase = v["phrase"].as_str().expect("phrase");
            let forged = sim_core::forger::forge_phrase(phrase);
            let got = serde_json::to_value(&forged).unwrap();
            for key in ["worldId", "keywords", "skyToken", "surfaceToken"] {
                if got[key] != v[key] {
                    eprintln!(
                        "forger vector mismatch for {phrase:?} at {key}: rust={} ts={}",
                        got[key], v[key]
                    );
                    std::process::exit(1);
                }
            }
            let ts_cfg: sim_core::WorldConfig = serde_json::from_value(v["config"].clone())
                .unwrap_or_else(|e| panic!("config for {phrase:?}: {e}"));
            if ts_cfg != forged.config {
                eprintln!(
                    "forger vector mismatch for {phrase:?} at config: rust={:?} ts={:?}",
                    forged.config, ts_cfg
                );
                std::process::exit(1);
            }
        }
        println!(
            "forge:vectors ok: {} phrases match TS golden vectors (Rust mirror identical)",
            vectors.len()
        );
        return;
    }
    let mut cases_dir = PathBuf::from("cases");
    let mut packs_dir = PathBuf::from("dist/packs");
    let mut out_file: Option<PathBuf> = None;
    let mut write = false;
    let mut json_out = false;
    let mut i = 2;
    while i < args.len() {
        match args[i].as_str() {
            "--cases" => {
                i += 1;
                if let Some(v) = args.get(i) {
                    cases_dir = PathBuf::from(v);
                }
            }
            "--packs" => {
                i += 1;
                if let Some(v) = args.get(i) {
                    packs_dir = PathBuf::from(v);
                }
            }
            "--out" => {
                i += 1;
                out_file = args.get(i).map(PathBuf::from);
            }
            "--write" => write = true,
            "--json" => json_out = true,
            other => {
                eprintln!("unknown argument: {other}");
                std::process::exit(2);
            }
        }
        i += 1;
    }
    let result = match cmd {
        "verify-tapes" | "verify:tapes" => verify_tapes(&cases_dir, out_file.as_deref(), write),
        "verify-mutations" | "verify:mutations" => verify_mutations(&cases_dir, json_out),
        "verify-situations" | "verify:situations" => verify_situations(&cases_dir, &packs_dir),
        _ => {
            eprintln!("usage: sim-cli verify-tapes|verify-mutations|verify-situations|forge-phrase|forge-vectors [--cases DIR] [--packs DIR] [--out FILE] [--write] [--json]");
            std::process::exit(2);
        }
    };
    if let Err(e) = result {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}
