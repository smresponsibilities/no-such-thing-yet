//! sim-wasm: wasm-bindgen wrapper that exposes sim-core to the Web Worker.
#![forbid(unsafe_code)]
#![allow(
    clippy::needless_range_loop,
    clippy::too_many_arguments,
    clippy::type_complexity
)]
use sim_core::{SimEvent, Snapshot, World, WorldConfig};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct SimHandle {
    world: World,
}

#[wasm_bindgen]
impl SimHandle {
    /// Create a world. `config_json` may be empty for Earth defaults.
    #[wasm_bindgen(constructor)]
    pub fn new(seed: u32, config_json: &str) -> Result<SimHandle, JsValue> {
        let cfg: WorldConfig = if config_json.trim().is_empty() {
            WorldConfig::default()
        } else {
            serde_json::from_str(config_json).map_err(|e| JsValue::from_str(&e.to_string()))?
        };
        Ok(SimHandle {
            world: World::new(seed as u64, cfg),
        })
    }

    pub fn request_spawn(&mut self, prompt: &str) {
        self.world.request_spawn(prompt);
    }

    pub fn request_spawn_at(&mut self, prompt: &str, x: f32, y: f32) {
        self.world.request_spawn_at(prompt, [x, y]);
    }

    pub fn step(&mut self) {
        self.world.step();
    }

    pub fn step_many(&mut self, n: u32) {
        for _ in 0..n {
            self.world.step();
        }
    }

    /// Flat frame: 12 f32 per visible part (48 bytes). Upload directly to WebGL2.
    pub fn frame(&self) -> Vec<f32> {
        self.world.export_frame()
    }

    pub fn events_json(&mut self) -> String {
        let events: Vec<SimEvent> = self.world.drain_events();
        serde_json::to_string(&events).unwrap_or_else(|_| "[]".into())
    }

    pub fn snapshot_json(&self) -> String {
        let s: Snapshot = self.world.snapshot();
        serde_json::to_string(&s).unwrap_or_else(|_| "{}".into())
    }

    pub fn stats_json(&self) -> String {
        format!(
            "{{\"tick\":{},\"bodies\":{},\"queue\":{},\"rngDraws\":{},\"quarantined\":{},\"evictions\":{},\"gridCells\":{},\"gridRevision\":{}}}",
            self.world.tick,
            self.world.entities.len(),
            self.world.queue.len(),
            self.world.rng_draws,
            self.world.quarantine_count,
            self.world.eviction_count,
            self.world.grid.non_empty(),
            self.world.grid.revision()
        )
    }

    /// RGBA8 pixels of the 256x144 cellular grid (single dynamic texture upload).
    pub fn grid_rgba(&self) -> Vec<u8> {
        self.world.export_grid_rgba()
    }

    /// Fill the grid with an active fluid/fire/ice/heat mix for `?bench=grid`.
    pub fn fill_grid_bench(&mut self) {
        self.world.fill_grid_bench();
    }

    pub fn set_config_json(&mut self, config_json: &str) -> Result<(), JsValue> {
        let cfg: WorldConfig =
            serde_json::from_str(config_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        if cfg.physics_rules != self.world.config.physics_rules {
            return Err(JsValue::from_str(
                "cannot change the physics rules of a running world",
            ));
        }
        self.world.config = cfg;
        Ok(())
    }

    /// v0.3: merge authored pack objects into the live catalog (QA arena + `/forge`).
    pub fn register_objects_json(&mut self, json: &str) -> Result<u32, JsValue> {
        self.world
            .register_pack_json(json)
            .map(|n| n as u32)
            .map_err(|e| JsValue::from_str(&e))
    }

    /// v0.3: spawn an exact object id at a fixed arena position.
    pub fn spawn_object_at(&mut self, object_id: &str, x: f32, y: f32) -> Result<u32, JsValue> {
        self.world
            .spawn_object_at(object_id, Some([x, y]))
            .map_err(|e| JsValue::from_str(&e))
    }

    /// v0.3: fill the closed water basin for the buoyancy QA scenario.
    pub fn fill_water_basin(&mut self) {
        self.world.fill_water_basin();
    }

    pub fn inject_nan(&mut self, body_id: u32) {
        self.world.inject_nan(body_id);
    }

    /// NSTY v1.1: register a contraption connector between two live bodies.
    pub fn add_connector(&mut self, kind: &str, a: u32, b: u32, rest: Option<f32>) -> bool {
        self.world.add_connector(kind, a, b, rest)
    }

    /// NSTY v1.1: mark a body as breakable above an impulse threshold.
    pub fn set_breakable(&mut self, body: u32, threshold: f32) -> bool {
        self.world.set_breakable(body, threshold)
    }

    /// NSTY v1.1: fracture a breakable body into deterministic shards.
    pub fn fracture_body(&mut self, body: u32, ix: f32, iy: f32) -> u32 {
        self.world.fracture_body(body, ix, iy)
    }

    /// NSTY v1.1: pour liquid cells from a cavity container toward (dx, dy).
    pub fn spill_container(&mut self, body: u32, cells: u32, dx: f32, dy: f32) -> u32 {
        self.world.spill_container(body, cells, dx, dy)
    }

    /// NSTY v1.1: live v11 presentation state for the renderer/HUD.
    /// Returns JSON: { connectors, ik, containers, events: [fracture...] }.
    /// IK poses are pure render data: hips planted on the flat arena floor with
    /// analytic 2-bone IK (`sim_core::v11::plant_foot_on_surface`), plus the
    /// critically damped pelvis home offset (`hip + offset + vel * 0.15`).
    pub fn v11_state_json(&self) -> String {
        use sim_core::{v11, RigKind, WORLD_H};
        let mut connectors: Vec<serde_json::Value> = Vec::new();
        for c in &self.world.connectors {
            connectors.push(serde_json::json!({
                "kind": c.kind.as_str(),
                "a": c.a,
                "b": c.b,
                "rest": c.rest_len,
                "broken": c.broken,
                "conducts": c.conducts(),
            }));
        }
        let mut ik: Vec<serde_json::Value> = Vec::new();
        let mut containers: Vec<serde_json::Value> = Vec::new();
        for e in &self.world.entities {
            if e.dead {
                continue;
            }
            if let Some(spec) = v11::container_spec(&e.word_id) {
                containers.push(serde_json::json!({
                    "id": e.id,
                    "wordId": e.word_id,
                    "capacityMl": spec.0,
                    "tiltThreshold": spec.1,
                    "tilt": e.rot,
                }));
            }
            let Some(rig) = &e.rig else { continue };
            let (legs, leg_len, bend) = match rig.kind {
                RigKind::Biped => (2u32, 0.52 * rig.scale, 1.0f32),
                RigKind::Quadruped => (4u32, 0.42 * rig.scale, 1.0f32),
                _ => continue,
            };
            let surface = v11::Surface {
                height: WORLD_H - e.radius * 0.85,
                slope: 0.0,
            };
            let mut limbs: Vec<serde_json::Value> = Vec::new();
            for i in 0..legs {
                // Spread the feet along the body; quadrupeds get fore and hind pairs.
                let half = (leg_len * 0.42) * (1.0 - 2.0 * ((i % 2) as f32));
                let hip_y = e.pos[1] + if i >= 2 { -0.02 } else { 0.0 };
                let hip = [e.pos[0] + half * 0.25, hip_y];
                let ground_x = e.pos[0] + half;
                let target_y = surface.y_at(ground_x);
                let target = [ground_x, target_y];
                let sol = v11::solve_two_bone_ik(hip, target, leg_len * 0.5, leg_len * 0.5, bend);
                let _ = v11::plant_foot_on_surface(hip, leg_len, surface, bend);
                let home = v11::home_with_velocity(hip_y, 0.0, e.vel[1] * 0.25);
                limbs.push(serde_json::json!({
                    "hip": hip,
                    "knee": sol.knee,
                    "foot": sol.foot,
                    "reached": sol.reached,
                    "homeY": home,
                }));
            }
            ik.push(serde_json::json!({
                "id": e.id,
                "wordId": e.word_id,
                "kind": if rig.kind == RigKind::Biped { "biped" } else { "quadruped" },
                "limbs": limbs,
            }));
        }
        let fractures: Vec<serde_json::Value> = self
            .world
            .events
            .iter()
            .filter_map(|ev| match ev {
                sim_core::SimEvent::Fracture { body, shards } => {
                    Some(serde_json::json!({"body": body, "shards": shards}))
                }
                _ => None,
            })
            .collect();
        serde_json::json!({
            "connectors": connectors,
            "ik": ik,
            "containers": containers,
            "fractures": fractures,
        })
        .to_string()
    }

    /// NSTY-402: deterministic terrain hash for the active WorldConfig.terrainProfile.
    pub fn terrain_hash(&self) -> String {
        self.world.terrain_hash().to_string()
    }

    /// NSTY-404: evaluate a situation's physics predicates on the current world.
    pub fn evaluate_situation_json(&self, json: &str) -> Result<String, JsValue> {
        let sit: sim_core::situation::Situation =
            serde_json::from_str(json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let eval = self.world.evaluate_situation(&sit);
        serde_json::to_string(&eval).map_err(|e| JsValue::from_str(&e.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handle_smoke() {
        let mut h = SimHandle::new(42, "").unwrap();
        h.request_spawn("giant anvil");
        h.step_many(10);
        let f = h.frame();
        assert!(f.len() >= 12);
        let ev = h.events_json();
        assert!(ev.contains("spawn"));
        let snap = h.snapshot_json();
        assert!(snap.contains("replayVersion"));
        h.set_config_json(
            "{\"gravity\":150,\"temperatureC\":20,\"wind\":0,\"airDensity\":1,\"oxygen\":1}",
        )
        .unwrap();
        h.step();
        assert!(h.stats_json().contains("tick"));
    }

    #[test]
    fn v11_exports_connectors_ik_and_fractures() {
        let mut h = SimHandle::new(11, "").unwrap();
        h.request_spawn("cat");
        h.request_spawn("battery");
        h.request_spawn("metal crate");
        h.step_many(3);
        assert!(h.add_connector("wire", 2, 3, None));
        assert!(h.add_connector("rope", 1, 3, Some(0.9)));
        assert!(h.set_breakable(3, 5.0));
        h.step();
        let state = h.v11_state_json();
        assert!(state.contains("\"connectors\"") && state.contains("wire") && state.contains("rope"));
        assert!(state.contains("\"ik\"") && state.contains("\"limbs\"") && state.contains("\"knee\""));
        assert!(state.contains("\"homeY\""));
        assert_eq!(h.fracture_body(3, 50.0, 0.0), 4);
        h.step();
        assert!(h.v11_state_json().contains("\"fractures\""));
        assert_eq!(h.spill_container(1, 4, 0.2, 0.0), 0);
    }
}
