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
            "{{\"tick\":{},\"bodies\":{},\"queue\":{},\"rngDraws\":{},\"quarantined\":{},\"evictions\":{},\"gridCells\":{},\"gridRevision\":{},\"terrainHash\":\"{}\",\"hibernated\":{},\"activeBodies\":{},\"peakActiveBodies\":{},\"chunks\":{},\"cameraX\":{:.4},\"streaming\":{}}}",
            self.world.tick,
            self.world.entities.len(),
            self.world.queue.len(),
            self.world.rng_draws,
            self.world.quarantine_count,
            self.world.eviction_count,
            self.world.grid.non_empty(),
            self.world.grid.revision(),
            self.world.terrain_hash(),
            self.world.hibernated_count(),
            self.world.active_body_count(),
            self.world.peak_active_bodies,
            self.world.loaded_chunk_count(),
            self.world.camera_x,
            self.world.chunk_streaming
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

    /// NSTY-402: deterministic terrain hash for the active WorldConfig.terrainProfile.
    pub fn terrain_hash(&self) -> String {
        self.world.terrain_hash().to_string()
    }

    /// NSTY-603: pan the horizontal camera by `dx` metres; returns the new camera centre.
    pub fn pan_camera(&mut self, dx: f32) -> f32 {
        self.world.pan_camera(dx);
        self.world.camera_x
    }

    /// NSTY-603: set the camera centre (metres); returns the clamped value.
    pub fn set_camera_x(&mut self, x: f32) -> f32 {
        self.world.set_camera_x(x);
        self.world.camera_x
    }

    /// NSTY-603: chunk-streaming readout for the HUD.
    pub fn camera_info_json(&self) -> String {
        format!(
            "{{\"cameraX\":{:.4},\"streaming\":{},\"hibernated\":{},\"activeBodies\":{},\"peakActiveBodies\":{},\"chunks\":{},\"chunkWidth\":{:.1},\"chunkHash\":{}}}",
            self.world.camera_x,
            self.world.chunk_streaming,
            self.world.hibernated_count(),
            self.world.active_body_count(),
            self.world.peak_active_bodies,
            self.world.loaded_chunk_count(),
            sim_core::CHUNK_WIDTH,
            sim_core::World::chunk_hash(self.world.config.terrain_profile.seed, (self.world.camera_x / sim_core::CHUNK_WIDTH).floor() as i32)
        )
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
}
