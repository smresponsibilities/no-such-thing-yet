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
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Tape {
    name: String,
    seed: u64,
    #[serde(default)]
    config: Option<WorldConfig>,
    steps: u64,
    #[serde(default)]
    spawns: Vec<TapeSpawn>,
    #[serde(default)]
    inject_nan: Vec<TapeInjectNan>,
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
}
impl Fault {
    fn name(self) -> &'static str {
        match self {
            Fault::GravityPlus5 => "gravity_plus_5_percent",
            Fault::BurningDisabled => "burning_rule_disabled",
            Fault::ExtraRngDraw => "extra_sim_rng_draw",
            Fault::GridPhaseDisabled => "grid_phase_change_disabled",
        }
    }
}

fn run_tape(tape: &Tape, fault: Option<Fault>) -> TapeReport {
    let mut cfg = tape.config.unwrap_or_default();
    if let Some(Fault::GravityPlus5) = fault {
        cfg.gravity *= 1.05;
    }
    let mut w = World::new(tape.seed, cfg);
    if let Some(Fault::GridPhaseDisabled) = fault {
        // Deliberate fault: cellular grid phase changes (freeze/melt/boil) never run.
        w.grid.phase_enabled = false;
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
    TapeReport {
        name: tape.name.clone(),
        snapshot,
        events: counts,
        events_total: all_events.len(),
    }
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
        let report = run_tape(tape, None);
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
            let actual = run_tape(tape, Some(fault));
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

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("");
    let mut cases_dir = PathBuf::from("cases");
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
        _ => {
            eprintln!("usage: sim-cli verify-tapes|verify-mutations [--cases DIR] [--out FILE] [--write] [--json]");
            std::process::exit(2);
        }
    };
    if let Err(e) = result {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}
