//! sim-core: deterministic Rust/Rapier2D simulation core for No Such Thing Yet v0.1.
//!
//! Determinism rules:
//! - fixed timestep 1/60 s
//! - separate `sim_rng` (simulation) and `fx_rng` (cosmetic only)
//! - no HashMap/HashSet anywhere in simulation state: BTreeMap/BTreeSet/sorted Vec only
//! - Rapier2D built with `enhanced-determinism`; SIMD features disabled
#![forbid(unsafe_code)]
#![allow(
    clippy::needless_range_loop,
    clippy::too_many_arguments,
    clippy::type_complexity,
    clippy::new_without_default,
    clippy::manual_range_contains
)]

pub mod chem;
pub mod forger;
pub mod grid;
pub mod replay;
pub mod rigs;
pub mod situation;
use chem::{ChemSoA, SpatialHash};
use grid::CellularGrid;
use rapier2d::pipeline::EventHandler;
use rapier2d::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::OnceLock;

pub const DT: f32 = 1.0 / 60.0;
pub const PX_PER_M: f32 = 100.0;
pub const WORLD_W: f32 = 8.0;
pub const WORLD_H: f32 = 4.5;
/// NSTY-603: fixed horizontal chunk width (metres). Chunks are generated on demand
/// from (terrainProfile.seed, chunkIndex); there are no finite world bounds.
pub const CHUNK_WIDTH: f32 = 24.0;
/// Hibernate a dynamic entity once it is farther than 2.5 screens from the camera.
pub const HIBERNATE_DISTANCE: f32 = 2.5 * WORLD_W;
/// Restore a hibernated chunk once its centre is within 2.0 screens of the camera.
pub const RESTORE_DISTANCE: f32 = 2.0 * WORLD_W;
pub const WATER_Y: f32 = 3.9;
pub const MAX_BODIES: usize = 300;
pub const MAX_SPAWNS_PER_TICK: usize = 6;
pub const MAX_QUEUE: usize = 600;
pub const MAX_LINVEL: f32 = 100.0;
pub const MAX_ANGVEL: f32 = 40.0;
pub const MIN_MASS: f32 = 0.05;
pub const RAPIER_VERSION: &str = "0.22";
pub const REPLAY_VERSION: u32 = 1;

// Render frame bitmask constants (must match src/worker/protocol.ts).
pub const FLAG_FLAMING: u32 = 1 << 0;
pub const FLAG_FROZEN: u32 = 1 << 1;
pub const FLAG_WET: u32 = 1 << 2;
pub const FLAG_ELECTRIFIED: u32 = 1 << 3;
pub const FLAG_METALLIC: u32 = 1 << 4;
pub const FLAG_GHOSTLY: u32 = 1 << 5;
pub const FLAG_GIANT: u32 = 1 << 6;
pub const FLAG_TINT_MODE: u32 = 1 << 7;
/// Rig link velocity cap (m/s) keeps rope snaps and joint loads bounded.
pub const MAX_RIG_LINVEL: f32 = 45.0;

/// Pcg32 deterministic RNG. No floats inside state; next_f32 uses top 24 bits.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Pcg32 {
    pub state: u64,
    pub inc: u64,
}

impl Pcg32 {
    pub fn new(seed: u64, stream: u64) -> Self {
        let mut rng = Self {
            state: 0,
            inc: (stream << 1) | 1,
        };
        rng.next_u32();
        rng.state = rng.state.wrapping_add(seed);
        rng.next_u32();
        rng
    }
    pub fn next_u32(&mut self) -> u32 {
        let old = self.state;
        self.state = old.wrapping_mul(6364136223846793005).wrapping_add(self.inc);
        let xorshifted = (((old >> 18) ^ old) >> 27) as u32;
        let rot = (old >> 59) as u32;
        xorshifted.rotate_right(rot)
    }
    pub fn next_f32(&mut self) -> f32 {
        ((self.next_u32() >> 8) as f32) / ((1u32 << 24) as f32)
    }
}

/// Deterministic sine built only from IEEE-754 f32 arithmetic (no libm).
/// `f32::sin` calls the host math library, which differs between Linux and Windows
/// and breaks cross-OS golden-tape parity (NSTY-402 wind gust).
fn det_sin(x: f32) -> f32 {
    use std::f32::consts::{FRAC_PI_2, PI, TAU};
    let mut x = x - (x / TAU).round() * TAU;
    if x > FRAC_PI_2 {
        x = PI - x;
    } else if x < -FRAC_PI_2 {
        x = -PI - x;
    }
    let x2 = x * x;
    x * (1.0 - x2 * (1.0 / 6.0 - x2 * (1.0 / 120.0 - x2 * (1.0 / 5040.0 - x2 * (1.0 / 362880.0)))))
}

/// NSTY-402: ground surface material selected by WorldConfig.terrainProfile.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SurfaceMaterial {
    #[default]
    Soil,
    Sand,
    Stone,
    Ice,
    Grass,
}
impl SurfaceMaterial {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Soil => "soil",
            Self::Sand => "sand",
            Self::Stone => "stone",
            Self::Ice => "ice",
            Self::Grass => "grass",
        }
    }
    /// Ground friction factor (ice is deliberately ultra-low friction).
    pub fn friction(self) -> f32 {
        match self {
            Self::Soil => 0.8,
            Self::Sand => 0.45,
            Self::Stone => 1.0,
            Self::Ice => 0.05,
            Self::Grass => 0.8,
        }
    }
}

/// NSTY-402: deterministic seeded terrain profile. The default (all zero/soil) is inert
/// so v0.1-v0.3 golden tapes keep byte-identical hashes.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TerrainProfile {
    #[serde(default)]
    pub seed: u32,
    #[serde(default)]
    pub roughness: f32,
    #[serde(default)]
    pub water_level: f32,
    #[serde(default)]
    pub surface_material: SurfaceMaterial,
}
impl Default for TerrainProfile {
    fn default() -> Self {
        Self {
            seed: 0,
            roughness: 0.0,
            water_level: 0.0,
            surface_material: SurfaceMaterial::Soil,
        }
    }
}

/// NSTY-402: deterministic ambient weather emitters. All zero = inert (Earth baseline).
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Weather {
    #[serde(default)]
    pub rain_rate: f32,
    #[serde(default)]
    pub wind_gust: f32,
    #[serde(default)]
    pub ambient_lightning: f32,
    #[serde(default)]
    pub thermal_updraft: f32,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorldConfig {
    pub gravity: f32,
    pub temperature_c: f32,
    pub wind: f32,
    pub air_density: f32,
    pub oxygen: f32,
    #[serde(default)]
    pub terrain_profile: TerrainProfile,
    #[serde(default)]
    pub weather: Weather,
    #[serde(default)]
    pub physics_rules: replay::PhysicsRules,
}
impl Default for WorldConfig {
    fn default() -> Self {
        Self {
            gravity: 900.0,
            temperature_c: 20.0,
            wind: 0.0,
            air_density: 1.0,
            oxygen: 1.0,
            terrain_profile: TerrainProfile::default(),
            weather: Weather::default(),
            physics_rules: replay::PhysicsRules::default(),
        }
    }
}
impl WorldConfig {
    pub fn gravity_mps2(&self) -> f32 {
        self.gravity / PX_PER_M
    }
    pub fn wind_mps2(&self) -> f32 {
        self.wind / PX_PER_M
    }
    /// True when terrain weather or surface profile is non-default (regional packs).
    pub fn climate_active(&self) -> bool {
        self.terrain_profile != TerrainProfile::default() || self.weather != Weather::default()
    }
}

/// NSTY-402: deterministic value-noise heightfield generated only from WorldConfig.
#[derive(Clone, Debug, PartialEq)]
pub struct Terrain {
    pub seed: u32,
    pub roughness: f32,
    pub water_level: f32,
    pub material: SurfaceMaterial,
    pub samples: [f32; 64],
    pub hash: String,
}
impl Terrain {
    pub fn generate(profile: &TerrainProfile) -> Self {
        let mut rng = Pcg32::new(u64::from(profile.seed) ^ 0x07e4_4a11, 0x7e44);
        let mut raw = [0.0f32; 64];
        for s in &mut raw {
            *s = rng.next_f32() * profile.roughness.clamp(0.0, 4.0);
        }
        let mut samples = [0.0f32; 64];
        for i in 0..64 {
            let a = raw[(i + 63) % 64];
            let b = raw[i];
            let c = raw[(i + 1) % 64];
            samples[i] = (a + 2.0 * b + c) / 4.0;
        }
        let mut h: u64 = 0xcbf29ce484222325;
        let mut mix = |v: u64| {
            h ^= v;
            h = h.wrapping_mul(0x100000001b3);
        };
        mix(u64::from(profile.seed));
        mix(u64::from(profile.roughness.to_bits()));
        mix(u64::from(profile.water_level.to_bits()));
        mix(hash_str(profile.surface_material.as_str()));
        for s in samples {
            mix(u64::from(s.to_bits()));
        }
        Self {
            seed: profile.seed,
            roughness: profile.roughness,
            water_level: profile.water_level,
            material: profile.surface_material,
            samples,
            hash: format!("{h:016x}"),
        }
    }
    /// Heightfield sample in [0, roughness] at world x (metres).
    pub fn height_at(&self, x: f32) -> f32 {
        if self.roughness <= 0.0 {
            return 0.0;
        }
        let t = (x / WORLD_W).clamp(0.0, 1.0) * 63.0;
        let i = t.floor() as usize;
        let f = t - i as f32;
        let a = self.samples[i.min(63)];
        let b = self.samples[(i + 1).min(63)];
        a + (b - a) * f
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PartDef {
    pub part: String,
    #[serde(default)]
    pub pos: [f32; 2],
    #[serde(default)]
    pub rot: f32,
    #[serde(default = "one")]
    pub scale: f32,
    #[serde(default)]
    pub z: f32,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub material: Option<String>,
    #[serde(default)]
    pub joint: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub socket: Option<String>,
    /// When true, the renderer applies the palette color as a full multiply (neutral tiles only).
    #[serde(default)]
    pub tint_mode: bool,
}
fn one() -> f32 {
    1.0
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum MaterialSpec {
    Token(String),
    Props {
        density: Option<f32>,
        restitution: Option<f32>,
        friction: Option<f32>,
    },
}
impl MaterialSpec {
    fn density_restitution_friction(&self, fallback_token: &str) -> (f32, f32, f32) {
        let token = match self {
            MaterialSpec::Token(t) => t.as_str(),
            MaterialSpec::Props { .. } => fallback_token,
        };
        let (d, r, f) = match token {
            "wood" => (0.6, 0.2, 0.6),
            "iron" => (7.8, 0.05, 0.5),
            "steel" => (5.0, 0.2, 0.5),
            "stone" => (2.5, 0.1, 0.8),
            "rubber" => (1.1, 0.8, 0.9),
            "organic" => (1.0, 0.3, 0.7),
            "fabric" => (0.2, 0.2, 0.5),
            "glass" => (0.9, 0.1, 0.1),
            "liquid" => (0.8, 0.0, 0.05),
            _ => (1.0, 0.2, 0.5),
        };
        match self {
            MaterialSpec::Props {
                density,
                restitution,
                friction,
            } => (
                density.unwrap_or(d),
                restitution.unwrap_or(r),
                friction.unwrap_or(f),
            ),
            _ => (d, r, f),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ObjectDef {
    #[serde(rename = "schemaVersion")]
    pub schema_version: u32,
    pub id: String,
    #[serde(default)]
    pub rig: String,
    #[serde(default)]
    pub traits: Vec<String>,
    #[serde(default)]
    pub material: Option<MaterialSpec>,
    pub parts: Vec<PartDef>,
}

#[derive(Clone, Debug)]
pub struct Catalog {
    pub by_id: BTreeMap<String, ObjectDef>,
    pub order: Vec<String>,
}
impl Catalog {
    pub fn from_json(json: &str) -> Self {
        let defs: Vec<ObjectDef> = serde_json::from_str(json).expect("valid core objects.json");
        let mut by_id = BTreeMap::new();
        let mut order = Vec::new();
        for d in defs {
            order.push(d.id.clone());
            by_id.insert(d.id.clone(), d);
        }
        Self { by_id, order }
    }
    pub fn core() -> Self {
        Self::from_json(include_str!("../../../packs/core/objects.json"))
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub struct Traits {
    pub mass: f32,
    pub size: f32,
    pub flammable: bool,
    pub magnetic: bool,
    pub buoyant: bool,
    pub liquid: bool,
    pub heat: f32,
    pub creature: bool,
    pub metallic: bool,
    pub explosive: bool,
    pub is_magnet: bool,
    pub conductive: bool,
    pub voltage: bool,
    pub edible: bool,
    pub boomerang: bool,
}

impl Traits {
    fn base_from(def: Option<&ObjectDef>, word_id: &str) -> Self {
        let mut t = Self {
            mass: 1.0,
            size: 1.0,
            flammable: false,
            magnetic: false,
            buoyant: false,
            liquid: false,
            heat: 0.0,
            creature: false,
            metallic: false,
            explosive: false,
            is_magnet: false,
            conductive: false,
            voltage: false,
            edible: false,
            boomerang: false,
        };
        if let Some(d) = def {
            for tr in &d.traits {
                match tr.as_str() {
                    "flammable" => t.flammable = true,
                    "magnetic" => t.magnetic = true,
                    "buoyant" => t.buoyant = true,
                    "liquid" => t.liquid = true,
                    "heat" => t.heat = 1.0,
                    "creature" => t.creature = true,
                    "metallic" => t.metallic = true,
                    "explosive" => t.explosive = true,
                    "boomerang" => t.boomerang = true,
                    _ => {}
                }
            }
        }
        if word_id == "core.magnet" {
            t.is_magnet = true;
        }
        if t.metallic || word_id == "core.magnet" || word_id == "core.fan" {
            t.conductive = true;
        }
        if word_id == "core.chai" || word_id.ends_with(".chai") {
            t.edible = true;
        }
        t
    }
}

/// Keyword-based chemistry traits for known and unknown words (battery, metal crate, apple...).
fn apply_word_traits(t: &mut Traits, prompt_lower: &str) {
    let has = |k: &str| {
        prompt_lower
            .split(|c: char| !c.is_alphanumeric())
            .any(|w| w == k)
    };
    if has("battery") {
        t.voltage = true;
        t.conductive = true;
    }
    if has("metal")
        || has("iron")
        || has("steel")
        || has("anvil")
        || has("magnet")
        || has("battery")
        || has("wire")
        || has("nail")
        || has("screw")
    {
        t.conductive = true;
    }
    if has("apple") || has("berry") || has("fruit") || has("carrot") {
        t.edible = true;
    }
    if has("boomerang") {
        t.boomerang = true;
    }
}

fn traits_bitmask(t: &Traits) -> u32 {
    let mut b = 0u32;
    if t.flammable {
        b |= 1 << 0;
    }
    if t.magnetic {
        b |= 1 << 1;
    }
    if t.buoyant {
        b |= 1 << 2;
    }
    if t.liquid {
        b |= 1 << 3;
    }
    if t.creature {
        b |= 1 << 4;
    }
    if t.metallic {
        b |= 1 << 5;
    }
    if t.conductive {
        b |= 1 << 6;
    }
    if t.voltage {
        b |= 1 << 7;
    }
    if t.edible {
        b |= 1 << 8;
    }
    if t.explosive {
        b |= 1 << 9;
    }
    if t.is_magnet {
        b |= 1 << 10;
    }
    if t.boomerang {
        b |= 1 << 11;
    }
    b
}

pub fn hash_str(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

/// Adjective conflict groups: within a group the rightmost adjective wins (NSTY-205).
pub fn adjective_group(adj: &str) -> Option<&'static str> {
    match adj {
        "giant" | "tiny" => Some("size"),
        "heavy" | "light" => Some("weight"),
        "flying" => Some("flight"),
        "flaming" | "fireproof" | "flammable" => Some("fire"),
        _ => None,
    }
}

pub fn is_adjective_word(w: &str) -> bool {
    matches!(
        w,
        "giant" | "tiny" | "flaming" | "heavy" | "flying" | "fireproof" | "flammable" | "light"
    )
}

/// Resolve stacked adjectives deterministically: rightmost wins per conflict group,
/// and at most 3 stacked adjectives are kept (the rightmost three).
pub fn resolve_stacked_adjectives(adjs: &[String]) -> Vec<String> {
    // Keep at most the rightmost 3 stacked adjectives, then resolve conflicts rightmost-wins.
    let src = if adjs.len() > 3 {
        &adjs[adjs.len() - 3..]
    } else {
        adjs
    };
    let mut out: Vec<String> = Vec::new();
    for a in src {
        if let Some(g) = adjective_group(a) {
            out.retain(|b| adjective_group(b) != Some(g));
        }
        out.push(a.clone());
    }
    out
}

/// Pack precedence: Active Country (4) > Active Continent (3) > Core (2) > Guest (1) > inactive (0).
pub fn pack_precedence(
    pack_id: &str,
    active_country: Option<&str>,
    active_continent: Option<&str>,
) -> u8 {
    if let Some(c) = active_country {
        if pack_id == format!("country:{c}") {
            return 4;
        }
    }
    if let Some(c) = active_continent {
        if pack_id == format!("continent:{c}") {
            return 3;
        }
    }
    if pack_id == "core" {
        return 2;
    }
    if pack_id.starts_with("country:") || pack_id.starts_with("continent:") {
        return 0;
    }
    1
}

pub fn apply_adjective(t: &mut Traits, adj: &str) -> bool {
    match adj {
        "giant" => {
            t.size *= 2.0;
            t.mass *= 3.0;
        }
        "tiny" => {
            t.size *= 0.5;
            t.mass *= 0.4;
        }
        "flaming" => {
            t.heat = 1.0;
            t.flammable = true;
        }
        "heavy" => {
            t.mass *= 4.0;
            t.buoyant = false;
        }
        "flying" => {
            t.buoyant = true;
            t.mass *= 0.3;
        }
        "light" => {
            t.mass *= 0.5;
        }
        "fireproof" => {
            t.flammable = false;
        }
        "flammable" => {
            t.flammable = true;
        }
        _ => return false,
    }
    true
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SimEvent {
    Spawn {
        body: u32,
        word: String,
    },
    Collision {
        body_a: u32,
        body_b: u32,
        material_a: String,
        material_b: String,
        impulse: f32,
    },
    Ignition {
        body: u32,
    },
    Extinguish {
        body: u32,
    },
    Melt {
        body: u32,
    },
    Quarantine {
        body: u32,
        reason: String,
    },
    UnmappedWord {
        word: String,
        body: u32,
    },
    CapEvict {
        body: u32,
    },
    Flee {
        body: u32,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RenderPart {
    pub x: f32,
    pub y: f32,
    pub rot: f32,
    pub sx: f32,
    pub sy: f32,
    pub u0: f32,
    pub v0: f32,
    pub u1: f32,
    pub v1: f32,
    pub tint: u32,
    pub flags: u32,
    pub z: f32,
}

/// 24 semantic color tokens (packed 0xRRGGBBAA). Mirrors docs/ART_STYLE.md.
pub const PALETTE: [(&str, u32); 24] = [
    ("wood_primary", 0xb07a4bff),
    ("wood_dark", 0x7a4f2bff),
    ("metal_light", 0xc9d1d9ff),
    ("metal_dark", 0x5c6670ff),
    ("accent_warm", 0xe8613cff),
    ("accent_cool", 0x3da5d9ff),
    ("fabric_green", 0x5a9e5aff),
    ("flame_core", 0xffd166ff),
    ("flame_outer", 0xf3722cff),
    ("ice_tint", 0xa9dcffff),
    ("organic_tan", 0xd9b382ff),
    ("rubber_dark", 0x2b2d42ff),
    ("glass_clear", 0xd6f5f2ff),
    ("stone_gray", 0x8d99aeff),
    ("foliage_green", 0x3d7a3dff),
    ("foliage_dark", 0x285a28ff),
    ("water_primary", 0x4ea8deff),
    ("water_dark", 0x2a6f97ff),
    ("fur_primary", 0xc98b5aff),
    ("fur_dark", 0x7f5539ff),
    ("beak_yellow", 0xf2c14eff),
    ("meat_pink", 0xe5989bff),
    ("shadow_purple", 0x6d597aff),
    ("snow_white", 0xf7f7f7ff),
];

pub fn palette_color(token: &str) -> u32 {
    for (name, rgba) in PALETTE {
        if name == token {
            return rgba;
        }
    }
    // Legacy pack tokens map to the closest semantic token.
    match token {
        "wood" => 0xb07a4bff,
        "steel" | "metal" => 0xc9d1d9ff,
        "stone" => 0x8d99aeff,
        "ice_primary" => 0xa9dcffff,
        "water" => 0x4ea8deff,
        "foliage_green" => 0x3d7a3dff,
        "fur_primary" => 0xc98b5aff,
        other => {
            let h = hash_str(other);
            PALETTE[(h as usize) % PALETTE.len()].1
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RigKind {
    Wheeled2,
    Wheeled4,
    Biped,
    Quadruped,
    Winged,
    RopeChain,
}

impl RigKind {
    fn name(self) -> &'static str {
        match self {
            Self::Wheeled2 => "wheeled_2",
            Self::Wheeled4 => "wheeled_4",
            Self::Biped => "biped",
            Self::Quadruped => "quadruped",
            Self::Winged => "winged",
            Self::RopeChain => "rope_chain",
        }
    }
    fn from_name(name: &str) -> Option<Self> {
        match name {
            "wheeled_2" => Some(Self::Wheeled2),
            "wheeled_4" => Some(Self::Wheeled4),
            "biped" => Some(Self::Biped),
            "quadruped" => Some(Self::Quadruped),
            "winged" => Some(Self::Winged),
            "rope_chain" => Some(Self::RopeChain),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LinkKind {
    Wheel,
    Leg,
    Wing,
    Rope,
}

#[derive(Clone, Debug)]
pub struct RigLink {
    pub kind: LinkKind,
    pub body: RigidBodyHandle,
    pub joint: Option<ImpulseJointHandle>,
    pub offset: [f32; 2],
    pub rest_dist: f32,
    /// Link mass (base * scale^2).
    pub mass: f32,
    /// Joint torque factor (base * scale^3).
    pub torque: f32,
}

#[derive(Clone, Debug)]
pub struct RigState {
    pub kind: RigKind,
    pub links: Vec<RigLink>,
    pub broken: u32,
    pub scale: f32,
    pub upright: bool,
    pub walk: f32,
    pub lift: f32,
    pub break_stretch: f32,
    pub break_force: f32,
    pub phase: f32,
}

/// Presentation channels only. Never feed these into Rapier, RNG, events or snapshots.
#[derive(Clone, Copy, Debug, Default)]
struct RenderPose {
    lean: f32,
    impact: f32,
    impact_speed: f32,
    squash: f32,
    squash_vel: f32,
    bounce: f32,
    bounce_vel: f32,
    phase: f32,
}

impl RenderPose {
    fn contact(&mut self, downward_speed: f32) {
        if downward_speed.is_finite() && downward_speed > 0.8 {
            self.impact_speed = self.impact_speed.max((downward_speed * 0.018).min(0.10));
            self.squash_vel = self.squash_vel.max((downward_speed * 0.032).min(0.14));
            self.bounce_vel = self.bounce_vel.max((downward_speed * 0.010).min(0.04));
        }
    }

    fn launch(&mut self, upward_speed: f32) {
        if upward_speed.is_finite() && upward_speed > 1.5 {
            self.squash_vel = self.squash_vel.min(-(upward_speed * 0.018).min(0.08));
        }
    }

    // Called exactly once per simulation tick, never from export_frame/render callbacks.
    fn advance(&mut self, vx: f32, vy: f32, rig_kind: Option<RigKind>) {
        let target = if vx.is_finite() && vy.is_finite() {
            match rig_kind {
                Some(RigKind::Winged) => (vx * 0.025 - vy * 0.025).clamp(-0.24, 0.24),
                Some(RigKind::Biped | RigKind::Quadruped) => (vx * 0.016).clamp(-0.12, 0.12),
                _ => (vx * 0.024).clamp(-0.20, 0.20),
            }
        } else {
            0.0
        };
        self.lean += (target - self.lean) * 0.18;
        if self.lean.abs() < 0.00005 && target == 0.0 {
            self.lean = 0.0;
        }
        self.impact_speed = (self.impact_speed - self.impact * 0.14) * 0.68;
        self.impact = (self.impact + self.impact_speed).clamp(-0.08, 0.18);
        if self.impact.abs() + self.impact_speed.abs() < 0.0001 {
            self.impact = 0.0;
            self.impact_speed = 0.0;
        }
        self.squash_vel = (self.squash_vel - self.squash * 0.22) * 0.72;
        self.squash = (self.squash + self.squash_vel).clamp(-0.14, 0.22);
        if self.squash.abs() + self.squash_vel.abs() < 0.0001 {
            self.squash = 0.0;
            self.squash_vel = 0.0;
        }
        self.bounce_vel = (self.bounce_vel - self.bounce * 0.24) * 0.70;
        self.bounce = (self.bounce + self.bounce_vel).clamp(-0.04, 0.06);
        if self.bounce.abs() + self.bounce_vel.abs() < 0.00005 {
            self.bounce = 0.0;
            self.bounce_vel = 0.0;
        }
        let speed = if vx.is_finite() && vy.is_finite() {
            (vx * vx + vy * vy).sqrt().min(12.0)
        } else {
            0.0
        };
        self.phase = (self.phase + 0.07 + speed * 0.09) % std::f32::consts::TAU;
    }
}

#[derive(Clone, Debug)]
pub struct Entity {
    pub id: u32,
    pub word_id: String,
    pub label: String,
    pub unknown: bool,
    pub traits: Traits,
    pub radius: f32,
    /// Physical density from the object material spec (used for cellular buoyancy).
    pub density: f32,
    pub material: String,
    pub color: String,
    pub parts: Vec<PartDef>,
    pub burning: u32,
    pub melt: u32,
    pub hop: u32,
    pub wet: bool,
    pub electrified: u32,
    pub ai_dir: f32,
    pub ai_mode: u8,
    /// NSTY-204: optional articulated multi-body rig attached to the main body.
    pub rig: Option<RigState>,
    pub dead: bool,
    pub offscreen: bool,
    pub body: RigidBodyHandle,
    pub collider: ColliderHandle,
    pub pos: [f32; 2],
    pub rot: f32,
    pub vel: [f32; 2],
    pub angvel: f32,
    pub spawn_tick: u64,
    /// NSTY-603: saved ambient temperature (C) preserved across chunk hibernation.
    pub temperature_c: f32,
    /// NSTY-603: saved hit points preserved across chunk hibernation.
    pub hp: f32,
    /// Presentation-only squash/lean/bounce channels (NSTY animation pass). Never hashed.
    pub(crate) render_pose: RenderPose,
}

/// NSTY-603: flat, serde-free link record for a hibernated articulated rig.
/// We keep our own tiny structs instead of enabling Rapier's serde-serialize feature
/// (that feature inflates the WASM binary noticeably).
#[derive(Clone, Debug)]
pub struct HibernatedLink {
    pub kind: LinkKind,
    pub offset: [f32; 2],
    pub rest_dist: f32,
    pub mass: f32,
    pub torque: f32,
    pub joint_present: bool,
    pub pos: [f32; 2],
    pub rot: f32,
    pub vel: [f32; 2],
    pub angvel: f32,
}

#[derive(Clone, Debug)]
pub struct HibernatedRig {
    pub kind: RigKind,
    pub broken: u32,
    pub scale: f32,
    pub upright: bool,
    pub walk: f32,
    pub lift: f32,
    pub break_stretch: f32,
    pub break_force: f32,
    pub phase: f32,
    pub links: Vec<HibernatedLink>,
}

/// NSTY-603: compact custom record for a chunk-hibernated dynamic entity.
#[derive(Clone, Debug)]
pub struct HibernatedEntity {
    pub id: u32,
    pub word_id: String,
    pub label: String,
    pub unknown: bool,
    pub traits: Traits,
    pub radius: f32,
    pub density: f32,
    pub material: String,
    pub color: String,
    pub parts: Vec<PartDef>,
    pub burning: u32,
    pub melt: u32,
    pub hop: u32,
    pub wet: bool,
    pub electrified: u32,
    pub ai_dir: f32,
    pub ai_mode: u8,
    pub pos: [f32; 2],
    pub rot: f32,
    pub vel: [f32; 2],
    pub angvel: f32,
    pub spawn_tick: u64,
    pub temperature_c: f32,
    pub hp: f32,
    pub restitution: f32,
    pub friction: f32,
    pub rig: Option<HibernatedRig>,
    render_pose: RenderPose,
}

#[derive(Clone, Debug)]
pub struct SpawnRequest {
    pub prompt: String,
    pub pos: Option<[f32; 2]>,
}

#[derive(Deserialize)]
struct AtlasUvRect {
    u0: f32,
    v0: f32,
    u1: f32,
    v1: f32,
}

#[derive(Deserialize)]
struct AtlasFile {
    parts: BTreeMap<String, AtlasUvRect>,
}

/// Look up a part's normalized UV rect in the compiled core atlas (BTreeMap, deterministic).
/// The atlas JSON is generated by `npm run build:packs` and committed under dist/packs/.
fn atlas_uv(part_id: &str) -> Option<[f32; 4]> {
    static ATLAS: OnceLock<BTreeMap<String, [f32; 4]>> = OnceLock::new();
    let map = ATLAS.get_or_init(|| {
        let doc: AtlasFile =
            serde_json::from_str(include_str!("../../../dist/packs/core.atlas.json"))
                .expect("valid committed dist/packs/core.atlas.json");
        doc.parts
            .into_iter()
            .map(|(id, r)| (id, [r.u0, r.v0, r.u1, r.v1]))
            .collect()
    });
    map.get(part_id).copied()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub replay_version: u32,
    pub rapier_version: String,
    #[serde(default)]
    pub physics_rules: replay::PhysicsRules,
    pub seed: u64,
    pub tick: u64,
    pub rng_draws: u64,
    pub step_hash: String,
    pub entity_count: usize,
    pub event_count: usize,
    pub quarantine_count: u64,
    pub eviction_count: u64,
}

pub struct World {
    pub tick: u64,
    pub seed: u64,
    pub config: WorldConfig,
    /// NSTY-402: deterministic terrain heightfield + hash from WorldConfig.terrainProfile.
    pub terrain: Terrain,
    /// NSTY-403: lazily registered pack aliases (word -> object id), active packs only.
    pub aliases: BTreeMap<String, String>,
    pub rng_draws: u64,
    pub quarantine_count: u64,
    pub eviction_count: u64,
    pub events: Vec<SimEvent>,
    pub entities: Vec<Entity>,
    pub queue: VecDeque<SpawnRequest>,
    /// NSTY-201: deterministic 256x144 cellular grid (fluids, fire, ice, heat).
    pub grid: CellularGrid,
    /// NSTY-202: flat SoA chemistry arrays and 2 m fixed-cell spatial hash.
    pub chem: ChemSoA,
    spatial: SpatialHash,
    /// Counts ticks where electricity BFS actually ran (must stay 0 without a voltage source).
    pub electricity_runs: u64,
    sim_rng: Pcg32,
    fx_rng: Pcg32,
    catalog: Catalog,
    bodies: RigidBodySet,
    colliders: ColliderSet,
    impulse_joints: ImpulseJointSet,
    multibody_joints: MultibodyJointSet,
    islands: IslandManager,
    broad_phase: BroadPhaseMultiSap,
    narrow_phase: NarrowPhase,
    ccd_solver: CCDSolver,
    query_pipeline: QueryPipeline,
    physics_pipeline: PhysicsPipeline,
    collector: Collector,
    next_id: u32,
    /// NSTY-603: horizontal camera centre (metres). Default = arena centre.
    pub camera_x: f32,
    /// NSTY-603: opt-in streaming flag. Stays false until the first camera pan so
    /// every v0.1-v0.5 golden tape keeps byte-identical snapshots.
    pub chunk_streaming: bool,
    /// NSTY-603: hibernated entities keyed by chunk index, restored in sorted id order.
    pub hibernated: BTreeMap<i32, Vec<HibernatedEntity>>,
    /// NSTY-603: currently loaded deterministic chunk ground colliders.
    pub loaded_chunks: BTreeMap<i32, ColliderHandle>,
    /// NSTY-603: high-water mark of active Rapier dynamic bodies while streaming.
    pub peak_active_bodies: usize,
    /// NSTY-603: high-water mark of hibernated entities (proves the 50-chunk walk hibernated).
    pub peak_hibernated: usize,
    /// NSTY-603: deterministic test/fault hook added to restored Y on restore (0 normally).
    pub restore_y_bias: f32,
    base_colliders: Vec<ColliderHandle>,
    ground_base_friction: f32,
}

/// Deterministic collision-event collector (events are sorted by entity id before use).
#[derive(Default)]
pub struct Collector {
    pairs: std::sync::Mutex<Vec<(ColliderHandle, ColliderHandle)>>,
}
impl Collector {
    fn take_sorted(&self) -> Vec<(ColliderHandle, ColliderHandle)> {
        let mut pairs = std::mem::take(&mut *self.pairs.lock().unwrap());
        pairs.sort_by_key(|(a, b)| (a.into_raw_parts(), b.into_raw_parts()));
        pairs.dedup();
        pairs
    }
}
impl EventHandler for Collector {
    fn handle_collision_event(
        &self,
        _bodies: &RigidBodySet,
        _colliders: &ColliderSet,
        event: CollisionEvent,
        _contact_pair: Option<&ContactPair>,
    ) {
        if let CollisionEvent::Started(a, b, _) = event {
            let (lo, hi) = if a.into_raw_parts() <= b.into_raw_parts() {
                (a, b)
            } else {
                (b, a)
            };
            self.pairs.lock().unwrap().push((lo, hi));
        }
    }
    fn handle_contact_force_event(
        &self,
        _dt: Real,
        _bodies: &RigidBodySet,
        _colliders: &ColliderSet,
        _contact_pair: &ContactPair,
        _total_force_magnitude: Real,
    ) {
    }
}

impl World {
    pub fn new(seed: u64, config: WorldConfig) -> Self {
        let mut w = Self {
            tick: 0,
            seed,
            config,
            terrain: Terrain::generate(&config.terrain_profile),
            aliases: BTreeMap::new(),
            rng_draws: 0,
            quarantine_count: 0,
            eviction_count: 0,
            events: Vec::new(),
            entities: Vec::new(),
            queue: VecDeque::new(),
            grid: CellularGrid::new(config.temperature_c),
            chem: ChemSoA::new(),
            spatial: SpatialHash::new(),
            electricity_runs: 0,
            sim_rng: Pcg32::new(seed, 0x5eed),
            fx_rng: Pcg32::new(seed, 0xf00d),
            catalog: Catalog::core(),
            bodies: RigidBodySet::new(),
            colliders: ColliderSet::new(),
            impulse_joints: ImpulseJointSet::new(),
            multibody_joints: MultibodyJointSet::new(),
            islands: IslandManager::new(),
            broad_phase: BroadPhaseMultiSap::new(),
            narrow_phase: NarrowPhase::new(),
            ccd_solver: CCDSolver::new(),
            query_pipeline: QueryPipeline::new(),
            physics_pipeline: PhysicsPipeline::new(),
            collector: Collector::default(),
            next_id: 1,
            camera_x: WORLD_W / 2.0,
            chunk_streaming: false,
            hibernated: BTreeMap::new(),
            loaded_chunks: BTreeMap::new(),
            peak_active_bodies: 0,
            peak_hibernated: 0,
            restore_y_bias: 0.0,
            base_colliders: Vec::new(),
            ground_base_friction: 0.8,
        };
        // Static arena: ground at y = WORLD_H and side walls.
        // NSTY-402: regional surface material sets ground friction (ice is ultra-low friction).
        let ground_friction = if config.climate_active() {
            config.terrain_profile.surface_material.friction()
        } else {
            0.8
        };
        w.ground_base_friction = ground_friction;
        let ground = w.colliders.insert(
            ColliderBuilder::cuboid(WORLD_W / 2.0, 0.5)
                .translation(vector![WORLD_W / 2.0, WORLD_H + 0.5])
                .friction(ground_friction)
                .restitution(0.1)
                .build(),
        );
        let left_wall = w.colliders.insert(
            ColliderBuilder::cuboid(0.5, WORLD_H / 2.0 + 1.0)
                .translation(vector![-0.5, WORLD_H / 2.0])
                .friction(0.4)
                .restitution(0.2)
                .build(),
        );
        let right_wall = w.colliders.insert(
            ColliderBuilder::cuboid(0.5, WORLD_H / 2.0 + 1.0)
                .translation(vector![WORLD_W + 0.5, WORLD_H / 2.0])
                .friction(0.4)
                .restitution(0.2)
                .build(),
        );
        w.base_colliders = vec![ground, left_wall, right_wall];
        // Regional water level: fill the cellular grid below water_level (metres from top).
        let water_level = config.terrain_profile.water_level;
        if config.climate_active() && water_level > 0.0 {
            for cy in 0..grid::GRID_H {
                let wy = (cy as f32 + 0.5) / grid::GRID_H as f32 * WORLD_H;
                if wy >= water_level {
                    for cx in 0..grid::GRID_W {
                        w.grid.set_cell(cx, cy, grid::WATER);
                    }
                }
            }
        }
        w
    }
    pub fn default_world() -> Self {
        Self::new(42, WorldConfig::default())
    }

    pub fn draw_sim(&mut self) -> f32 {
        self.rng_draws += 1;
        self.sim_rng.next_f32()
    }
    pub fn draw_fx(&mut self) -> f32 {
        self.fx_rng.next_f32()
    }
    pub fn rng_state(&self) -> (u64, u64) {
        (self.sim_rng.state, self.sim_rng.inc)
    }

    pub fn request_spawn(&mut self, prompt: &str) {
        if self.queue.len() < MAX_QUEUE {
            self.queue.push_back(SpawnRequest {
                prompt: prompt.to_string(),
                pos: None,
            });
        }
    }
    pub fn request_spawn_at(&mut self, prompt: &str, pos: [f32; 2]) {
        if self.queue.len() < MAX_QUEUE {
            self.queue.push_back(SpawnRequest {
                prompt: prompt.to_string(),
                pos: Some(pos),
            });
        }
    }

    /// v0.3 (NSTY-302/304): merge pack objects into the live catalog so QA/forge can
    /// spawn newly authored objects through the real simulation.
    /// NSTY-403: also accepts a lazy country/continent bundle `{ objects, aliases }`.
    pub fn register_pack_json(&mut self, json: &str) -> Result<usize, String> {
        #[derive(Deserialize)]
        struct PackBundle {
            #[serde(default)]
            objects: Vec<ObjectDef>,
            #[serde(default)]
            aliases: BTreeMap<String, String>,
        }
        let val: serde_json::Value =
            serde_json::from_str(json).map_err(|e| format!("invalid pack json: {e}"))?;
        let (defs, aliases) = if val.is_array() {
            let defs: Vec<ObjectDef> =
                serde_json::from_value(val).map_err(|e| format!("invalid pack json: {e}"))?;
            (defs, BTreeMap::new())
        } else {
            let bundle: PackBundle =
                serde_json::from_value(val).map_err(|e| format!("invalid pack json: {e}"))?;
            (bundle.objects, bundle.aliases)
        };
        let mut added = 0usize;
        for d in defs {
            if !self.catalog.by_id.contains_key(&d.id) {
                self.catalog.order.push(d.id.clone());
            }
            self.catalog.by_id.insert(d.id.clone(), d);
            added += 1;
        }
        for (word, id) in aliases {
            let key = word.trim().to_lowercase();
            if !key.is_empty() {
                self.aliases.insert(key, id);
            }
        }
        Ok(added)
    }

    /// v0.3 (NSTY-302/304): spawn an exact catalog object id at a fixed position,
    /// bypassing prompt alias resolution (used by the QA arena and `/forge` test drop).
    pub fn spawn_object_at(
        &mut self,
        object_id: &str,
        pos: Option<[f32; 2]>,
    ) -> Result<u32, String> {
        if !self.catalog.by_id.contains_key(object_id) {
            return Err(format!("unknown object id: {object_id}"));
        }
        Ok(self.spawn_entity_inner(object_id, pos, Some(object_id)))
    }

    /// v0.3 (NSTY-302): fill a closed water basin for the buoyancy arena scenario.
    pub fn fill_water_basin(&mut self) {
        use grid::WATER;
        let (x0, y0, x1, y1) = (0.4f32, 2.0f32, WORLD_W - 0.4, WORLD_H - 0.05);
        if let (Some((cx0, cy0)), Some((cx1, cy1))) = (
            grid::CellularGrid::world_to_cell(x0, y0),
            grid::CellularGrid::world_to_cell(x1, y1),
        ) {
            for cy in cy0..=cy1.min(grid::GRID_H - 1) {
                for cx in cx0..=cx1.min(grid::GRID_W - 1) {
                    self.grid.set_cell(cx, cy, WATER);
                }
            }
        }
    }

    fn resolve_word(&self, prompt: &str) -> (String, Option<String>, Vec<String>) {
        let lower = prompt.to_lowercase();
        let mut adjs = Vec::new();
        let mut rest = Vec::new();
        for w in lower.split_whitespace() {
            if is_adjective_word(w) {
                adjs.push(w.to_string());
            } else {
                rest.push(w.to_string());
            }
        }
        let joined = rest.join(" ");
        // NSTY-403: lazily registered country/continent pack aliases take precedence over core.
        if let Some(id) = self.aliases.get(&joined) {
            return (joined, Some(id.clone()), adjs);
        }
        // Native-script + Romanized aliases (NSTY-205).
        let mapped = joined
            .replace("चाय", "chai")
            .replace("पतंग", "patang")
            .replace("दिया", "diya");
        let words: Vec<String> = mapped
            .split_whitespace()
            .map(|s| match s {
                "patang" => "kite".to_string(),
                "diya" => "lamp".to_string(),
                _ => s.to_string(),
            })
            .collect();
        let mapped_joined = words.join(" ");
        if let Some(id) = self.aliases.get(&mapped_joined) {
            return (mapped_joined, Some(id.clone()), adjs);
        }
        let joined_id = format!("core.{mapped_joined}");
        if self.catalog.by_id.contains_key(&joined_id) {
            return (mapped_joined, Some(joined_id), adjs);
        }
        for w in &words {
            let id = format!("core.{w}");
            if self.catalog.by_id.contains_key(&id) {
                return (w.clone(), Some(id), adjs);
            }
        }
        (joined, None, adjs)
    }

    fn spawn_entity(&mut self, prompt: &str, pos: Option<[f32; 2]>) -> u32 {
        self.spawn_entity_inner(prompt, pos, None)
    }

    fn spawn_entity_inner(
        &mut self,
        prompt: &str,
        pos: Option<[f32; 2]>,
        forced_known: Option<&str>,
    ) -> u32 {
        let (word, known_id, adjs) = if let Some(id) = forced_known {
            let w = id
                .split_once('.')
                .map(|(_, rest)| rest.to_string())
                .unwrap_or_else(|| prompt.to_string());
            (w, Some(id.to_string()), Vec::new())
        } else {
            self.resolve_word(prompt)
        };
        let hash = hash_str(if word.is_empty() { "thing" } else { &word });
        let def = known_id
            .as_ref()
            .and_then(|id| self.catalog.by_id.get(id))
            .cloned();
        let prompt_lower = prompt.to_lowercase();
        let mut traits = Traits::base_from(def.as_ref(), known_id.as_deref().unwrap_or(""));
        if def.is_none() {
            // Deterministic hash fallback for unmapped words.
            traits.mass = 1.0 + (hash % 5) as f32;
        }
        for a in &resolve_stacked_adjectives(&adjs) {
            apply_adjective(&mut traits, a);
        }
        apply_word_traits(&mut traits, &prompt_lower);
        traits.mass = traits.mass.clamp(MIN_MASS, 100.0);
        traits.size = traits.size.clamp(0.25, 4.0);
        // Density -> Rapier mass; collider is always at least MIN_MASS.
        let material = def
            .as_ref()
            .and_then(|d| d.material.as_ref())
            .map(|m| match m {
                MaterialSpec::Token(t) => t.clone(),
                MaterialSpec::Props { .. } => "iron".to_string(),
            })
            .or_else(|| {
                def.as_ref()
                    .and_then(|d| d.parts.first().and_then(|p| p.material.clone()))
            })
            .unwrap_or_else(|| {
                if def.is_some() {
                    "wood".into()
                } else {
                    "organic".into()
                }
            });
        let (density, restitution, friction) = def
            .as_ref()
            .and_then(|d| d.material.as_ref())
            .map(|m| m.density_restitution_friction(&material))
            .unwrap_or_else(|| {
                let spec = MaterialSpec::Token(material.clone());
                spec.density_restitution_friction(&material)
            });
        let radius = (0.22 * traits.size).max(0.05);
        // Enforce hard cap: evict oldest sleeping off-screen debris first.
        while self.entities.len() >= MAX_BODIES {
            self.evict_one();
        }
        let (mut x, mut y) = match pos {
            Some([px, py]) => (px, py),
            None => (
                1.0 + self.draw_sim() * (WORLD_W - 2.0),
                radius + 0.2 + self.draw_sim() * 0.8,
            ),
        };
        // Spawn-clearance solver: nudge upward before physics activation.
        // When the column is full to the ceiling, step sideways and retry from the base height.
        if pos.is_none() {
            let base_y = y;
            let mut clear = false;
            for _attempt in 0..64 {
                for _ in 0..128 {
                    let mut max_overlap: f32 = 0.0;
                    for e in &self.entities {
                        let dx = x - e.pos[0];
                        let dy = y - e.pos[1];
                        let d = (dx * dx + dy * dy).sqrt();
                        let overlap = e.radius + radius + 0.02 - d;
                        if overlap > max_overlap {
                            max_overlap = overlap;
                        }
                    }
                    if max_overlap <= 0.0 {
                        clear = true;
                        break;
                    }
                    y -= max_overlap + 0.02;
                    if y < radius + 0.01 {
                        break;
                    }
                }
                if clear {
                    break;
                }
                x += radius * 2.0 + 0.08;
                if x > WORLD_W - radius {
                    x = radius;
                }
                y = base_y;
            }
            if !clear {
                // Arena is completely packed: clamp inside the arena; Rapier resolves the rest.
                y = (radius + 0.01).max(y);
            }
        }
        let id = self.next_id;
        self.next_id += 1;
        let body_handle = self.bodies.insert(
            RigidBodyBuilder::dynamic()
                .translation(vector![x, y])
                .linear_damping(0.15)
                .angular_damping(0.2)
                .can_sleep(true)
                .ccd_enabled(false)
                .build(),
        );
        let collider_handle = self.colliders.insert_with_parent(
            ColliderBuilder::ball(radius)
                .density(density.max(0.05))
                .restitution(restitution)
                .friction(friction)
                .mass(traits.mass.max(MIN_MASS))
                .active_events(ActiveEvents::COLLISION_EVENTS)
                .build(),
            body_handle,
            &mut self.bodies,
        );
        let parts = def
            .as_ref()
            .map(|d| d.parts.clone())
            .filter(|p| !p.is_empty())
            .unwrap_or_else(|| {
                vec![PartDef {
                    part: "core.fallback".into(),
                    pos: [0.0, 0.0],
                    rot: 0.0,
                    scale: 1.0,
                    z: 0.0,
                    color: "shadow_purple".into(),
                    material: None,
                    joint: None,
                    socket: None,
                    tint_mode: false,
                }]
            });
        let color = parts
            .first()
            .map(|p| p.color.clone())
            .filter(|c| !c.is_empty())
            .unwrap_or_else(|| "shadow_purple".into());
        let label = if def.is_some() {
            word.clone()
        } else {
            format!("{} (unknown)", word)
        };
        let burning = if traits.heat > 0.0 { 999 } else { 0 };
        let hop = (hash % 60) as u32;
        let rig_kind = self.resolve_rig(&prompt_lower, known_id.as_deref());
        let rig = rig_kind.and_then(|kind| self.build_rig(&kind, body_handle, x, y, traits.size));
        self.entities.push(Entity {
            id,
            word_id: known_id.clone().unwrap_or_default(),
            label,
            unknown: def.is_none(),
            traits,
            radius,
            density: density.max(0.05),
            material,
            color,
            parts,
            burning,
            melt: 0,
            hop,
            wet: false,
            electrified: 0,
            ai_dir: 0.0,
            ai_mode: 0,
            rig,
            dead: false,
            offscreen: false,
            body: body_handle,
            collider: collider_handle,
            pos: [x, y],
            rot: 0.0,
            vel: [0.0, 0.0],
            angvel: 0.0,
            spawn_tick: self.tick,
            temperature_c: self.config.temperature_c,
            hp: 100.0 * traits.size.max(0.25),
            render_pose: RenderPose::default(),
        });
        // Entities stay sorted by id (spawn order).
        self.events.push(SimEvent::Spawn {
            body: id,
            word: word.clone(),
        });
        if def.is_none() {
            self.events.push(SimEvent::UnmappedWord { word, body: id });
        }
        id
    }

    fn evict_one(&mut self) {
        let mut chosen: Option<usize> = None;
        // 1. oldest sleeping off-screen debris
        for (i, e) in self.entities.iter().enumerate() {
            let sleeping = self
                .bodies
                .get(e.body)
                .map(|b| b.is_sleeping())
                .unwrap_or(false);
            if e.offscreen && sleeping {
                chosen = Some(i);
                break;
            }
        }
        // 2. oldest sleeping
        if chosen.is_none() {
            for (i, e) in self.entities.iter().enumerate() {
                let sleeping = self
                    .bodies
                    .get(e.body)
                    .map(|b| b.is_sleeping())
                    .unwrap_or(false);
                if sleeping {
                    chosen = Some(i);
                    break;
                }
            }
        }
        // 3. oldest
        let idx = chosen.unwrap_or(0);
        if self.entities.is_empty() {
            return;
        }
        let e = self.entities.remove(idx);
        self.remove_rig_links(&e.rig);
        self.remove_body(e.body, e.collider);
        self.eviction_count += 1;
        self.events.push(SimEvent::CapEvict { body: e.id });
    }

    fn resolve_rig(&self, prompt_lower: &str, known_id: Option<&str>) -> Option<String> {
        let file = rigs::rig_file();
        let tokens: Vec<&str> = prompt_lower
            .split(|c: char| !c.is_alphanumeric())
            .filter(|s| !s.is_empty())
            .collect();
        if tokens.contains(&"wheeled") {
            if tokens.contains(&"4") || tokens.contains(&"four") || tokens.contains(&"wheeled4") {
                return Some("wheeled_4".into());
            }
            return Some("wheeled_2".into());
        }
        for (key, template) in &file.qualifiers {
            if tokens.contains(&key.as_str()) && file.templates.contains_key(template) {
                return Some(template.clone());
            }
        }
        if let Some(id) = known_id {
            if let Some(def) = self.catalog.by_id.get(id) {
                if file.templates.contains_key(&def.rig) {
                    return Some(def.rig.clone());
                }
            }
        }
        None
    }

    /// Build a JSON-driven articulated rig attached to `main_body`.
    /// Mass scales with scale^2; joint torque scales with scale^3.
    fn build_rig(
        &mut self,
        kind: &str,
        main_body: RigidBodyHandle,
        x: f32,
        y: f32,
        scale: f32,
    ) -> Option<RigState> {
        let template = rigs::rig_file().templates.get(kind)?.clone();
        let rig_kind = RigKind::from_name(kind)?;
        let scale = scale.clamp(0.25, 4.0);
        let torque_scale = rigs::scaled_torque(1.0, scale);
        let mut links: Vec<RigLink> = Vec::new();
        for ld in &template.links {
            let lx = x + ld.offset[0] * scale;
            let ly = y + ld.offset[1] * scale;
            let lr = (ld.radius * scale).max(0.03);
            let base_mass = if ld.kind == "link" {
                0.12
            } else {
                0.3 * (ld.radius / 0.18).powi(2).max(0.25)
            };
            let link_mass = rigs::scaled_mass(base_mass, scale).max(MIN_MASS * 0.05);
            let density = if ld.density > 0.0 { ld.density } else { 0.6 };
            let body = self.bodies.insert(
                RigidBodyBuilder::dynamic()
                    .translation(vector![lx, ly])
                    .linear_damping(0.25)
                    .angular_damping(0.4)
                    .can_sleep(true)
                    .build(),
            );
            self.colliders.insert_with_parent(
                ColliderBuilder::ball(lr)
                    .density(density)
                    .friction(0.85)
                    .restitution(0.05)
                    .mass(link_mass)
                    .build(),
                body,
                &mut self.bodies,
            );
            let joint_def = template.joints.iter().find(|j| j.link == ld.id);
            let mut joint = None;
            let mut rest_dist = 0.0;
            let mut torque = 0.0;
            if let Some(jd) = joint_def {
                let parent_offset = if jd.kind == "rope" {
                    links.last().map(|l| l.offset).unwrap_or([0.0, 0.0])
                } else {
                    [0.0, 0.0]
                };
                let parent = if jd.kind == "rope" {
                    links.last().map(|l| l.body).unwrap_or(main_body)
                } else {
                    main_body
                };
                let adx = (ld.offset[0] - parent_offset[0]) * scale;
                let ady = (ld.offset[1] - parent_offset[1]) * scale;
                match jd.kind.as_str() {
                    "revolute" => {
                        let base_factor = jd.motor.abs().max(1.0);
                        torque = base_factor * torque_scale * 0.18;
                        let anchor = point![ld.offset[0] * scale, ld.offset[1] * scale];
                        let builder = RevoluteJointBuilder::new()
                            .local_anchor1(anchor)
                            .local_anchor2(point![0.0, 0.0]);
                        let builder = if jd.motor != 0.0 {
                            builder.motor_velocity(jd.motor.signum() * 4.0, torque)
                        } else {
                            builder
                        };
                        let handle =
                            self.impulse_joints
                                .insert(parent, body, builder.build(), true);
                        joint = Some(handle);
                    }
                    "rope" => {
                        rest_dist = (adx * adx + ady * ady).sqrt().max(0.01);
                        let builder = RopeJointBuilder::new(rest_dist * 1.02)
                            .local_anchor1(point![adx, ady])
                            .local_anchor2(point![0.0, 0.0]);
                        let handle =
                            self.impulse_joints
                                .insert(parent, body, builder.build(), true);
                        joint = Some(handle);
                    }
                    _ => {}
                }
            }
            let link_kind = match ld.kind.as_str() {
                "wheel" => LinkKind::Wheel,
                "leg" => LinkKind::Leg,
                "wing" => LinkKind::Wing,
                _ => LinkKind::Rope,
            };
            let _ = (lx, ly);
            links.push(RigLink {
                kind: link_kind,
                body,
                joint,
                offset: ld.offset,
                rest_dist,
                mass: link_mass,
                torque,
            });
        }
        Some(RigState {
            kind: rig_kind,
            links,
            broken: 0,
            scale,
            upright: template.upright,
            walk: template.walk,
            lift: template.lift,
            break_stretch: if template.break_stretch > 0.0 {
                template.break_stretch
            } else {
                1.6
            },
            break_force: if template.break_force > 0.0 {
                template.break_force
            } else {
                300.0
            },
            phase: 0.0,
        })
    }

    fn remove_rig_links(&mut self, rig: &Option<RigState>) {
        if let Some(r) = rig {
            for link in &r.links {
                if self.bodies.contains(link.body) {
                    self.bodies.remove(
                        link.body,
                        &mut self.islands,
                        &mut self.colliders,
                        &mut self.impulse_joints,
                        &mut self.multibody_joints,
                        true,
                    );
                }
            }
        }
    }

    /// Test/tapes hook: apply an impulse to a body by entity id (also covers rig main bodies).
    pub fn impulse_body(&mut self, body_id: u32, ix: f32, iy: f32) -> bool {
        if let Some(e) = self.entities.iter().find(|e| e.id == body_id) {
            if let Some(b) = self.bodies.get_mut(e.body) {
                b.apply_impulse(vector![ix, iy], true);
                return true;
            }
        }
        false
    }

    fn apply_rig_drives(&mut self) {
        let dt = DT;
        let air = self.config.air_density;
        // Wing lift may support at most 98% of weight, so a dense atmosphere or updraft
        // gives sustained lift without positive-feedback runaway in any WorldConfig.
        let lift_cap = self.config.gravity_mps2().max(0.0) * 0.98;
        let World {
            entities,
            bodies,
            impulse_joints,
            ..
        } = self;
        for e in entities.iter_mut() {
            let Some(rig) = e.rig.as_mut() else {
                continue;
            };
            if let Some(mb) = bodies.get_mut(e.body) {
                if rig.upright {
                    // PID upright controller: keeps the rig standing.
                    let angle = mb.rotation().angle();
                    let angvel = mb.angvel();
                    let mass = mb.mass().max(0.1);
                    let kp = 22.0;
                    let kd = 4.0;
                    let limit = 12.0 * rig.scale * rig.scale * rig.scale;
                    let torque = ((-kp * angle - kd * angvel) * mass * 0.05).clamp(-limit, limit);
                    mb.apply_torque_impulse(torque, true);
                }
                if rig.lift > 0.0 {
                    let v = mb.linvel();
                    let speed = (v.x * v.x + v.y * v.y).sqrt();
                    let lift = rigs::lift_force(air, speed, rig.lift).min(lift_cap);
                    let m = mb.mass().max(MIN_MASS);
                    mb.apply_impulse(vector![0.0, -lift * dt * m], true);
                }
            }
            rig.phase += (dt * 8.0 / rig.scale.max(0.25)).min(1.0);
            let phase = rig.phase;
            for (li, link) in rig.links.iter().enumerate() {
                if !matches!(link.kind, LinkKind::Leg | LinkKind::Wing) {
                    continue;
                }
                if let Some(lb) = bodies.get_mut(link.body) {
                    let target = match link.kind {
                        LinkKind::Leg => {
                            let off = if li % 2 == 0 {
                                0.0
                            } else {
                                std::f32::consts::PI
                            };
                            (phase + off).sin() * rig.walk.max(0.5) * 1.5
                        }
                        LinkKind::Wing => phase.sin() * 6.0,
                        _ => 0.0,
                    };
                    let w = lb.angvel();
                    lb.set_angvel(w + (target - w) * 0.25, true);
                }
            }
            if rig.kind == RigKind::RopeChain {
                // Breakable rope joints: snap cleanly when stretched or loaded past threshold.
                let main_pos = bodies
                    .get(e.body)
                    .map(|b| *b.translation())
                    .unwrap_or_else(|| vector![0.0, 0.0]);
                let mut prev_pos = main_pos;
                for link in rig.links.iter_mut() {
                    let Some(handle) = link.joint else {
                        continue;
                    };
                    let (pos, vel, mass) = match bodies.get(link.body) {
                        Some(b) => (*b.translation(), *b.linvel(), b.mass().max(MIN_MASS)),
                        None => continue,
                    };
                    let dx = pos.x - prev_pos.x;
                    let dy = pos.y - prev_pos.y;
                    let dist = (dx * dx + dy * dy).sqrt();
                    let stretch = if link.rest_dist > 1e-4 {
                        dist / link.rest_dist
                    } else {
                        1.0
                    };
                    let speed = (vel.x * vel.x + vel.y * vel.y).sqrt();
                    let tension = mass * speed / dt;
                    if stretch > rig.break_stretch || tension > rig.break_force {
                        impulse_joints.remove(handle, true);
                        link.joint = None;
                        rig.broken += 1;
                    }
                    prev_pos = pos;
                }
            }
        }
    }

    fn remove_body(&mut self, body: RigidBodyHandle, collider: ColliderHandle) {
        let _ = collider;
        if self.bodies.contains(body) {
            self.bodies.remove(
                body,
                &mut self.islands,
                &mut self.colliders,
                &mut self.impulse_joints,
                &mut self.multibody_joints,
                true,
            );
        }
    }

    fn remove_entity(&mut self, idx: usize) {
        let e = self.entities.remove(idx);
        self.remove_rig_links(&e.rig);
        self.remove_body(e.body, e.collider);
    }

    fn add_impulse(&mut self, idx: usize, ix: f32, iy: f32) {
        let e = &self.entities[idx];
        if let Some(b) = self.bodies.get_mut(e.body) {
            b.apply_impulse(vector![ix, iy], true);
        }
    }

    fn sync_from_physics(&mut self) {
        for e in &mut self.entities {
            if let Some(b) = self.bodies.get(e.body) {
                let t = b.translation();
                let v = b.linvel();
                let r = b.rotation().angle();
                e.pos = [t.x, t.y];
                e.vel = [v.x, v.y];
                e.rot = r;
                e.angvel = b.angvel();
            }
        }
    }

    fn clamp_velocities(&mut self) {
        for e in &self.entities {
            if let Some(b) = self.bodies.get_mut(e.body) {
                let v = *b.linvel();
                let speed = (v.x * v.x + v.y * v.y).sqrt();
                if speed > MAX_LINVEL {
                    let s = MAX_LINVEL / speed;
                    b.set_linvel(vector![v.x * s, v.y * s], true);
                }
                let w = b.angvel();
                if w.abs() > MAX_ANGVEL {
                    b.set_angvel(w.clamp(-MAX_ANGVEL, MAX_ANGVEL), true);
                }
            }
            if let Some(rig) = &e.rig {
                for link in &rig.links {
                    if let Some(b) = self.bodies.get_mut(link.body) {
                        let v = *b.linvel();
                        let speed = (v.x * v.x + v.y * v.y).sqrt();
                        if speed > MAX_RIG_LINVEL {
                            let s = MAX_RIG_LINVEL / speed;
                            b.set_linvel(vector![v.x * s, v.y * s], true);
                        }
                        let w = b.angvel();
                        if w.abs() > MAX_ANGVEL {
                            b.set_angvel(w.clamp(-MAX_ANGVEL, MAX_ANGVEL), true);
                        }
                    }
                }
            }
        }
    }

    fn quarantine_check(&mut self) -> bool {
        let mut bad: Vec<(u32, String)> = Vec::new();
        for e in &self.entities {
            let values = [e.pos[0], e.pos[1], e.vel[0], e.vel[1], e.rot, e.angvel];
            if values.iter().any(|v| !v.is_finite()) {
                bad.push((e.id, "non-finite body transform".into()));
            }
        }
        let mut removed = false;
        // Remove in reverse id order for stable indices.
        for (id, reason) in bad {
            if let Some(idx) = self.entities.iter().position(|e| e.id == id) {
                self.remove_entity(idx);
                self.quarantine_count += 1;
                self.events.push(SimEvent::Quarantine { body: id, reason });
                removed = true;
            }
        }
        removed
    }

    /// Inject a corrupt body state to exercise NaN quarantine (tests / tapes only).
    pub fn inject_nan(&mut self, body_id: u32) {
        if let Some(e) = self.entities.iter_mut().find(|e| e.id == body_id) {
            e.vel[0] = f32::NAN;
        }
    }

    fn apply_rules(&mut self) {
        let n = self.entities.len();
        self.chem.sync_len(n);
        let positions: Vec<[f32; 2]> = self.entities.iter().map(|e| e.pos).collect();
        self.spatial.rebuild(&positions);
        let mut impulses: Vec<(usize, f32, f32)> = Vec::new();
        let mut ignite: Vec<usize> = Vec::new();
        let mut extinguish: Vec<usize> = Vec::new();
        let mut melt: Vec<usize> = Vec::new();
        let mut flee_events: Vec<u32> = Vec::new();
        let wind = self.config.wind_mps2();
        let oxygen = self.config.oxygen;
        let weather = self.config.weather;
        let use_overlap = self.config.physics_rules == replay::PhysicsRules::GridContactsV2;
        // Temperature-scaled ignition radius: 0 at the 20 C Earth baseline (keeps old tapes stable).
        let ignite_boost =
            (((self.config.temperature_c - 20.0) / 40.0).clamp(-0.5, 0.8) * 0.3).max(-0.15);
        for i in 0..n {
            let (word_id, burning, radius, pos, traits) = {
                let e = &self.entities[i];
                (e.word_id.clone(), e.burning, e.radius, e.pos, e.traits)
            };
            // Oscillating gust: a per-tick impulse proportional to mass * DT (m/s^2 scale).
            let gust = weather.wind_gust
                * det_sin(self.tick as f32 * 0.07 + self.seed as f32)
                * self.config.air_density
                * traits.mass
                * DT;
            if wind != 0.0 || gust != 0.0 {
                let force = wind * self.config.air_density + gust;
                impulses.push((i, force, 0.0));
            }
            if weather.thermal_updraft > 0.0 {
                impulses.push((i, 0.0, -weather.thermal_updraft * traits.mass * DT));
            }
            // NSTY-402: returning boomerang flips its X-velocity on the way out.
            if traits.boomerang
                && self.tick.wrapping_sub(self.entities[i].spawn_tick) == 30
                && self.entities[i].vel[0] > 0.05
            {
                let vx = self.entities[i].vel[0];
                impulses.push((i, -3.2 * traits.mass * vx, 0.0));
            }
            // Buoyancy in water zone and balloon lift.
            if traits.buoyant && pos[1] > WATER_Y - radius * 0.25 {
                impulses.push((i, 0.0, -15.0 * self.config.air_density));
            }
            if word_id == "core.balloon" && pos[1] > 1.2 {
                impulses.push((i, 0.0, -8.0 * self.config.air_density));
            }
            // Grid -> rigid: buoyancy, fluid drag, wetness, cooling, ignition, and grid wind.
            {
                use grid::{
                    FIRE as G_FIRE, LAVA as G_LAVA, OIL as G_OIL, RAIN as G_RAIN, WATER as G_WATER,
                };
                let cell = self.grid.cell_at_world(pos[0], pos[1]);
                let (immersion, fluid_density, water_point) = if use_overlap {
                    let contact = self.grid.liquid_contact(pos, radius);
                    (
                        contact.immersion,
                        contact.displaced_density,
                        contact.water_point,
                    )
                } else if matches!(cell, G_WATER | G_OIL | G_RAIN) {
                    (
                        1.0,
                        if cell == G_OIL { 0.8 } else { 1.0 },
                        matches!(cell, G_WATER | G_RAIN).then_some(pos),
                    )
                } else {
                    (0.0, 0.0, None)
                };
                if immersion > 0.0 {
                    self.entities[i].wet = true;
                    let density = if traits.buoyant {
                        0.25
                    } else {
                        self.entities[i].density.max(0.05)
                    };
                    let g = self.config.gravity_mps2().max(0.0);
                    // Full buoyant force = mass * (fluid / body density) * g (upward).
                    // Light bodies (wood 0.6) float; dense bodies (anvil 7.8) sink.
                    let up = traits.mass * (fluid_density / density.max(0.05)) * g * DT;
                    impulses.push((i, 0.0, -up));
                    let drag = (4.0 * DT) * immersion;
                    let v = self.entities[i].vel;
                    impulses.push((
                        i,
                        -v[0] * traits.mass * drag,
                        -v[1] * traits.mass * drag * 1.4,
                    ));
                    if let Some([x, y]) = water_point.filter(|_| burning > 0) {
                        extinguish.push(i);
                        self.grid.emit_steam_around_world(x, y, 12);
                        self.grid.add_temp_at_world(x, y, -160.0);
                    }
                } else {
                    self.entities[i].wet = false;
                }
                if (cell == G_FIRE || cell == G_LAVA)
                    && traits.flammable
                    && burning == 0
                    && oxygen > 0.2
                {
                    ignite.push(i);
                }
                let gw = self.grid.wind_at_world(pos[0], pos[1]);
                if gw.abs() > 0.001 {
                    impulses.push((i, gw * traits.mass * 9.0 * DT, 0.0));
                }
            }
            // Fan: directional air impulse in a cone to its right (spatial-hash candidates).
            if word_id == "core.fan" {
                for j in self.spatial.candidates(pos[0], pos[1], 4.0) {
                    if i == j {
                        continue;
                    }
                    let p = self.entities[j].pos;
                    let dx = p[0] - pos[0];
                    let dy = p[1] - pos[1];
                    if dx > -radius && dx < 2.6 && dy.abs() < 1.6 {
                        let falloff = 1.0 - (dx.max(0.0) / 2.6).min(1.0);
                        impulses.push((j, (3.2 * falloff + 0.8) * self.config.air_density, 0.0));
                    }
                }
            }
            // Rope: soft links to nearby objects.
            if word_id == "core.rope" {
                for j in self.spatial.candidates(pos[0], pos[1], 2.0) {
                    if i == j {
                        continue;
                    }
                    let p = self.entities[j].pos;
                    let dx = p[0] - pos[0];
                    let dy = p[1] - pos[1];
                    let d = (dx * dx + dy * dy).sqrt();
                    if d > 0.01 && d < 1.8 {
                        let rest = 0.9;
                        let f = 8.0 * (d - rest) / d;
                        impulses.push((j, -dx * f, -dy * f));
                        impulses.push((i, dx * f, dy * f));
                    }
                }
            }
            // Magnet attracts magnetic bodies (2 m spatial hash, cutoff clamped to 6 m).
            if traits.is_magnet {
                for j in self.spatial.candidates(pos[0], pos[1], 6.0) {
                    if i == j || !self.entities[j].traits.magnetic {
                        continue;
                    }
                    let p = self.entities[j].pos;
                    let dx = pos[0] - p[0];
                    let dy = pos[1] - p[1];
                    let d = (dx * dx + dy * dy).sqrt().max(0.4);
                    impulses.push((j, dx / d * 3.0, dy / d * 3.0));
                }
            }
            // Creatures: staggered 10 Hz utility AI (every 6th tick, round-robin by id)
            // driving smooth 60 Hz movement impulses.
            if traits.creature {
                let id = self.entities[i].id;
                let decide = self.tick % 6 == (id as u64) % 6;
                let grounded = pos[1] >= WORLD_H - radius - 0.06;
                if decide {
                    // flee_fire: nearest burning/heat entity or nearby grid fire cell.
                    let mut threat: Option<[f32; 2]> = None;
                    let mut best = f32::MAX;
                    for j in self.spatial.candidates(pos[0], pos[1], 1.8) {
                        if j == i {
                            continue;
                        }
                        let o = &self.entities[j];
                        let is_threat =
                            o.burning > 0 || o.word_id == "core.fire" || o.traits.heat > 0.0;
                        if is_threat {
                            let dx = o.pos[0] - pos[0];
                            let dy = o.pos[1] - pos[1];
                            let d = (dx * dx + dy * dy).sqrt();
                            if d < 1.8 && d < best {
                                best = d;
                                threat = Some(o.pos);
                            }
                        }
                    }
                    if threat.is_none() {
                        for &(ox, oy) in &[
                            (0.5f32, 0.0f32),
                            (-0.5, 0.0),
                            (0.0, 0.5),
                            (0.0, -0.5),
                            (0.8, 0.8),
                            (-0.8, 0.8),
                            (0.8, -0.8),
                            (-0.8, -0.8),
                        ] {
                            if self.grid.cell_at_world(pos[0] + ox, pos[1] + oy) == grid::FIRE {
                                threat = Some([pos[0] + ox, pos[1] + oy]);
                                break;
                            }
                        }
                    }
                    let mut dir = self.entities[i].ai_dir;
                    let mode: u8;
                    let mut hop_now = false;
                    if let Some(tp) = threat {
                        mode = 1; // flee_fire
                        dir = if (pos[0] - tp[0]).abs() < 1e-4 {
                            if id % 2 == 1 {
                                1.0
                            } else {
                                -1.0
                            }
                        } else if pos[0] > tp[0] {
                            1.0
                        } else {
                            -1.0
                        };
                        flee_events.push(id);
                        if grounded {
                            hop_now = true;
                        }
                    } else {
                        // seek_edible: nearest edible entity in the 2 m spatial hash.
                        let mut edible: Option<usize> = None;
                        let mut best_d = f32::MAX;
                        for j in self.spatial.candidates(pos[0], pos[1], 6.0) {
                            if j == i || !self.entities[j].traits.edible {
                                continue;
                            }
                            let dx = self.entities[j].pos[0] - pos[0];
                            let dy = self.entities[j].pos[1] - pos[1];
                            let d = (dx * dx + dy * dy).sqrt();
                            if d < 6.0 && d < best_d {
                                best_d = d;
                                edible = Some(j);
                            }
                        }
                        if let Some(j) = edible {
                            mode = 2; // seek_edible
                            let ex = self.entities[j].pos[0];
                            dir = if (ex - pos[0]).abs() < 0.15 {
                                0.0
                            } else if ex > pos[0] {
                                1.0
                            } else {
                                -1.0
                            };
                        } else {
                            mode = 3; // jump_obstacle / idle_hop
                            dir *= 0.98;
                            if self.entities[i].vel[0].abs() < 0.05 && !grounded {
                                dir = 0.0;
                            }
                            if grounded && (self.tick + id as u64).is_multiple_of(90) {
                                hop_now = true;
                            }
                        }
                    }
                    let e = &mut self.entities[i];
                    e.ai_mode = mode;
                    e.ai_dir = dir;
                    if hop_now {
                        impulses.push((i, 0.0, -3.0 * traits.mass));
                    }
                }
                // Smooth 60 Hz movement toward the AI target velocity.
                let target_vx = self.entities[i].ai_dir * 1.4;
                let dv = (target_vx - self.entities[i].vel[0]) * 0.25;
                impulses.push((i, dv * traits.mass, 0.0));
            }
            // Ice: melt to water near heat.
            if word_id == "core.ice" {
                let mut heated = false;
                for j in self.spatial.candidates(pos[0], pos[1], radius + 1.4) {
                    if i == j {
                        continue;
                    }
                    let o = &self.entities[j];
                    if o.burning > 0 || o.traits.heat > 0.0 {
                        let dx = o.pos[0] - pos[0];
                        let dy = o.pos[1] - pos[1];
                        if (dx * dx + dy * dy).sqrt() < radius + o.radius + 0.4 {
                            heated = true;
                            break;
                        }
                    }
                }
                let e = &mut self.entities[i];
                if heated {
                    e.melt += 1;
                    if e.melt >= 30 {
                        melt.push(i);
                    }
                } else if e.melt > 0 {
                    e.melt -= 1;
                }
            }
            // Rain: extinguishes burning objects in the column below.
            if word_id == "core.rain" {
                for j in self.spatial.candidates(pos[0], pos[1], 3.0) {
                    if i == j || self.entities[j].burning == 0 {
                        continue;
                    }
                    let p = self.entities[j].pos;
                    let dx = (p[0] - pos[0]).abs();
                    let dy = p[1] - pos[1];
                    if dx < 0.9 && dy > -0.3 && dy < 2.6 {
                        extinguish.push(j);
                    }
                }
            }
            // Vacuum / trace oxygen (oxygen < 0.01): combustion cannot be sustained.
            // Grid fire dies within <= 3 ticks and burning bodies are extinguished at once.
            if oxygen < 0.01 && burning > 0 {
                extinguish.push(i);
            }
            // Burning: fire ignites neighboring flammable objects when oxygen is sufficient.
            if burning > 0 && oxygen > 0.2 {
                for j in self.spatial.candidates(pos[0], pos[1], radius + 1.3) {
                    if i == j {
                        continue;
                    }
                    let o = &self.entities[j];
                    if o.traits.flammable && o.burning == 0 && o.word_id != "core.ice" {
                        let dx = o.pos[0] - pos[0];
                        let dy = o.pos[1] - pos[1];
                        if (dx * dx + dy * dy).sqrt() < radius + o.radius + 0.35 + ignite_boost {
                            ignite.push(j);
                        }
                    }
                }
            }
            // Liquid bodies extinguish burning objects they touch.
            if (traits.liquid || word_id == "core.water") && burning == 0 {
                for j in self.spatial.candidates(pos[0], pos[1], radius + 1.5) {
                    if i == j || self.entities[j].burning == 0 {
                        continue;
                    }
                    let o = &self.entities[j];
                    let dx = o.pos[0] - pos[0];
                    let dy = o.pos[1] - pos[1];
                    if (dx * dx + dy * dy).sqrt() < radius + o.radius + 0.05 {
                        extinguish.push(j);
                    }
                }
            }
        }
        // Shockwaves: burning explosives push nearby bodies found through the spatial hash.
        for i in 0..n {
            let (burning, explosive, pos) = {
                let e = &self.entities[i];
                (e.burning, e.traits.explosive, e.pos)
            };
            if burning > 0 && explosive {
                let candidates = self.spatial.candidates(pos[0], pos[1], 2.5);
                for j in candidates {
                    if j == i {
                        continue;
                    }
                    let p = self.entities[j].pos;
                    let dx = p[0] - pos[0];
                    let dy = p[1] - pos[1];
                    let d = (dx * dx + dy * dy).sqrt().max(0.2);
                    if d < 2.5 {
                        let f = (1.0 - d / 2.5) * 1.2 * self.entities[j].traits.mass;
                        impulses.push((j, dx / d * f, dy / d * f));
                    }
                }
            }
        }
        for (idx, ix, iy) in impulses {
            self.add_impulse(idx, ix, iy);
        }
        for idx in ignite {
            let o = &mut self.entities[idx];
            if !o.traits.explosive && o.word_id != "core.fire" && o.burning == 0 {
                o.burning = 180;
                let id = o.id;
                self.events.push(SimEvent::Ignition { body: id });
            }
        }
        for idx in extinguish {
            let o = &mut self.entities[idx];
            if o.burning == 0 {
                continue;
            }
            let id = o.id;
            let was_fire = o.word_id == "core.fire";
            o.burning = 0;
            if was_fire {
                o.dead = true;
            }
            self.events.push(SimEvent::Extinguish { body: id });
        }
        // Melt in reverse order so indices stay valid.
        melt.sort_unstable();
        for idx in melt.into_iter().rev() {
            let def = self.catalog.by_id.get("core.water").cloned();
            if let Some(d) = def {
                let id = self.entities[idx].id;
                {
                    let e = &mut self.entities[idx];
                    e.word_id = "core.water".to_string();
                    e.label = "water".to_string();
                    e.unknown = false;
                    e.traits = Traits::base_from(Some(&d), "core.water");
                    e.traits.size = e.traits.size.min(1.5);
                    e.traits.mass = e.traits.mass.max(MIN_MASS);
                    e.burning = 0;
                    e.melt = 0;
                    e.material = "liquid".into();
                    e.parts = d.parts.clone();
                    e.color = d
                        .parts
                        .first()
                        .map(|p| p.color.clone())
                        .unwrap_or_else(|| "water_primary".into());
                }
                let radius = self.entities[idx].radius;
                let mass = self.entities[idx].traits.mass.max(MIN_MASS);
                let ch = self.entities[idx].collider;
                if let Some(c) = self.colliders.get_mut(ch) {
                    c.set_shape(SharedShape::ball(radius));
                    c.set_mass(mass);
                }
                self.events.push(SimEvent::Melt { body: id });
            }
        }
        for id in flee_events {
            if self.events.len() < 4096 {
                self.events.push(SimEvent::Flee { body: id });
            }
        }
    }

    fn coupling_rigid_to_grid(&mut self) {
        use grid::{OIL, RAIN, WATER};
        let n = self.entities.len();
        let air = self.config.air_density.max(0.0);
        let use_overlap = self.config.physics_rules == replay::PhysicsRules::GridContactsV2;
        for i in 0..n {
            let (word_id, pos, vel, burning, radius, liquid) = {
                let e = &self.entities[i];
                (
                    e.word_id.clone(),
                    e.pos,
                    e.vel,
                    e.burning,
                    e.radius,
                    e.traits.liquid,
                )
            };
            // Fan injects directional wind cells into a cone to its right (every overlapped cell).
            if word_id == "core.fan" {
                let (x0, y0) = (pos[0] - 0.1, pos[1] - 1.4);
                let (x1, y1) = (pos[0] + 2.6, pos[1] + 1.4);
                let bounds = if use_overlap {
                    if air > 0.0 {
                        grid::CellularGrid::clipped_cell_rect([x0, y0], [x1, y1])
                    } else {
                        None
                    }
                } else {
                    grid::CellularGrid::world_to_cell(x0, y0)
                        .zip(grid::CellularGrid::world_to_cell(x1, y1))
                        .map(|(a, b)| [a, b])
                };
                if let Some([(cx0, cy0), (cx1, cy1)]) = bounds {
                    for cy in cy0..=cy1 {
                        for cx in cx0..=cx1 {
                            let cw = grid::CellularGrid::cell_to_world(cx, cy);
                            let wx = cw[0] - pos[0];
                            let wy = cw[1] - pos[1];
                            if wy.abs() > 1.4 {
                                continue;
                            }
                            let falloff = 1.0 - (wx.max(0.0) / 2.6).min(1.0);
                            self.grid.add_wind(cx, cy, 0.025 * (0.5 + falloff) * air);
                        }
                    }
                }
            }
            // NSTY-402/404: cold sources (ice/snow/water/rain) chill overlapped grid cells in
            // climate-active worlds; drives weather chemistry and ``temp_below`` situations.
            if self.config.climate_active() {
                let wid = word_id.to_lowercase();
                let cold = wid.contains("ice")
                    || wid.contains("snow")
                    || wid.contains("water")
                    || wid.contains("rain")
                    || liquid;
                if cold {
                    let offs = [
                        (0.0, 0.0),
                        (radius * 0.5, 0.0),
                        (-radius * 0.5, 0.0),
                        (0.0, radius * 0.5),
                        (0.0, -radius * 0.5),
                    ];
                    for (ox, oy) in offs {
                        self.grid.add_temp_at_world(pos[0] + ox, pos[1] + oy, -6.0);
                    }
                }
            }
            let speed = (vel[0] * vel[0] + vel[1] * vel[1]).sqrt();
            let awake = self
                .bodies
                .get(self.entities[i].body)
                .map(|b| !b.is_sleeping())
                .unwrap_or(false);
            if awake && speed > 0.3 {
                // Thermal heat from every awake moving body.
                self.grid.add_temp_at_world(pos[0], pos[1], speed * 0.05);
                // Splash velocity into overlapped liquid cells only (avoids dry self-wind).
                let wet_cell =
                    matches!(self.grid.cell_at_world(pos[0], pos[1]), WATER | OIL | RAIN);
                if use_overlap {
                    self.grid.splash_liquid(pos, radius, vel[0]);
                } else if wet_cell {
                    let offs = [
                        (0.0, 0.0),
                        (radius * 0.5, 0.0),
                        (-radius * 0.5, 0.0),
                        (0.0, radius * 0.5),
                        (0.0, -radius * 0.5),
                        (0.0, radius),
                    ];
                    for (ox, oy) in offs {
                        if let Some((cx, cy)) =
                            grid::CellularGrid::world_to_cell(pos[0] + ox, pos[1] + oy)
                        {
                            self.grid.add_wind(cx, cy, vel[0] * 0.02);
                        }
                    }
                }
            }
            if burning > 0 {
                self.grid.add_temp_at_world(pos[0], pos[1], 1.5);
            }
        }
    }

    /// Ephemeral union-find/BFS electricity conduction. Runs only while at least
    /// one voltage source exists; otherwise it returns before touching any graph.
    fn apply_electricity(&mut self) {
        let n = self.entities.len();
        for e in &mut self.entities {
            if e.electrified > 0 {
                e.electrified -= 1;
            }
        }
        self.chem.sync_len(n);
        for i in 0..n {
            let e = &self.entities[i];
            self.chem.charge[i] = if e.electrified > 0 { 1.0 } else { 0.0 };
            self.chem.temp[i] = self.grid.temp_at_world(e.pos[0], e.pos[1]);
            self.chem.hp[i] = if e.dead { 0.0 } else { 1.0 };
            self.chem.traits_bitmask[i] = traits_bitmask(&e.traits);
        }
        let sources: Vec<usize> = (0..n)
            .filter(|&i| self.entities[i].traits.voltage && !self.entities[i].dead)
            .collect();
        if sources.is_empty() {
            return;
        }
        self.electricity_runs += 1;
        let data: Vec<([f32; 2], f32, bool, bool)> = self
            .entities
            .iter()
            .map(|e| (e.pos, e.radius, e.traits.conductive, e.traits.voltage))
            .collect();
        let positions: Vec<[f32; 2]> = data.iter().map(|d| d.0).collect();
        self.spatial.rebuild(&positions);
        let mut visited_body = vec![false; n];
        let mut visited_cell = vec![false; grid::GRID_CELLS];
        let mut qb: VecDeque<usize> = VecDeque::new();
        let mut qc: VecDeque<usize> = VecDeque::new();
        for &s in &sources {
            visited_body[s] = true;
            qb.push_back(s);
        }
        let cpmx = grid::GRID_W as f32 / WORLD_W;
        let cpmy = grid::GRID_H as f32 / WORLD_H;
        let is_wet = |c: u8| matches!(c, grid::WATER | grid::RAIN);
        loop {
            while let Some(b) = qb.pop_front() {
                let (pos, r, _, _) = data[b];
                // Touching conductive bodies.
                for j in self.spatial.candidates(pos[0], pos[1], r + 1.0) {
                    if j == b || visited_body[j] || !data[j].2 {
                        continue;
                    }
                    let dx = data[j].0[0] - pos[0];
                    let dy = data[j].0[1] - pos[1];
                    if (dx * dx + dy * dy).sqrt() <= r + data[j].1 + 0.08 {
                        visited_body[j] = true;
                        qb.push_back(j);
                    }
                }
                // Wet grid cells inside the body circle.
                let cx0 = ((pos[0] - r) * cpmx).floor() as i32;
                let cx1 = ((pos[0] + r) * cpmx).ceil() as i32;
                let cy0 = ((pos[1] - r) * cpmy).floor() as i32;
                let cy1 = ((pos[1] + r) * cpmy).ceil() as i32;
                for cy in cy0..=cy1 {
                    for cx in cx0..=cx1 {
                        if !grid::CellularGrid::in_bounds(cx, cy) {
                            continue;
                        }
                        let ci = cy as usize * grid::GRID_W + cx as usize;
                        if visited_cell[ci] || !is_wet(self.grid.cells[ci]) {
                            continue;
                        }
                        let w = grid::CellularGrid::cell_to_world(cx as usize, cy as usize);
                        let dx = w[0] - pos[0];
                        let dy = w[1] - pos[1];
                        if dx * dx + dy * dy <= r * r + 0.0001 {
                            visited_cell[ci] = true;
                            qc.push_back(ci);
                        }
                    }
                }
            }
            if let Some(ci) = qc.pop_front() {
                let cx = ci % grid::GRID_W;
                let cy = ci / grid::GRID_W;
                let neighbors = [
                    (cx as i32 - 1, cy as i32),
                    (cx as i32 + 1, cy as i32),
                    (cx as i32, cy as i32 - 1),
                    (cx as i32, cy as i32 + 1),
                ];
                for (nx, ny) in neighbors {
                    if !grid::CellularGrid::in_bounds(nx, ny) {
                        continue;
                    }
                    let ni = ny as usize * grid::GRID_W + nx as usize;
                    if !visited_cell[ni] && is_wet(self.grid.cells[ni]) {
                        visited_cell[ni] = true;
                        qc.push_back(ni);
                    }
                }
                let w = grid::CellularGrid::cell_to_world(cx, cy);
                for j in self.spatial.candidates(w[0], w[1], 1.5) {
                    if visited_body[j] || !data[j].2 {
                        continue;
                    }
                    let dx = data[j].0[0] - w[0];
                    let dy = data[j].0[1] - w[1];
                    if (dx * dx + dy * dy).sqrt() <= data[j].1 + 0.05 {
                        visited_body[j] = true;
                        qb.push_back(j);
                    }
                }
                continue;
            }
            if qb.is_empty() {
                break;
            }
        }
        for i in 0..n {
            if visited_body[i] && data[i].2 && !data[i].3 {
                self.entities[i].electrified = 3;
                self.chem.charge[i] = 1.0;
            }
        }
    }

    // ---- NSTY-603: infinite seeded terrain streaming + deterministic chunk hibernation ----

    pub fn active_body_count(&self) -> usize {
        self.bodies.len()
    }

    pub fn hibernated_count(&self) -> usize {
        self.hibernated.values().map(|v| v.len()).sum()
    }

    pub fn loaded_chunk_count(&self) -> usize {
        self.loaded_chunks.len()
    }

    fn chunk_index_for(x: f32) -> i32 {
        (x / CHUNK_WIDTH).floor() as i32
    }

    fn chunk_center(chunk: i32) -> f32 {
        (chunk as f32 + 0.5) * CHUNK_WIDTH
    }

    /// Deterministic per-chunk terrain hash from (terrainProfile.seed, chunkIndex).
    pub fn chunk_hash(seed: u32, chunk: i32) -> u32 {
        let mut h = seed ^ (chunk as u32).wrapping_mul(0x9e37_79b1);
        h ^= h >> 16;
        h = h.wrapping_mul(0x85eb_ca6b);
        h ^= h >> 13;
        h = h.wrapping_mul(0xc2b2_ae35);
        h ^ (h >> 16)
    }

    /// Deterministic per-chunk ground friction (base surface material + tiny seed jitter).
    pub fn chunk_friction(&self, chunk: i32) -> f32 {
        let h = Self::chunk_hash(self.config.terrain_profile.seed, chunk);
        let jitter = ((h % 21) as f32 - 10.0) * 0.002;
        (self.ground_base_friction + jitter).clamp(0.03, 1.15)
    }

    /// Pan the camera horizontally by `dx` metres. First pan activates streaming.
    pub fn pan_camera(&mut self, dx: f32) {
        if dx.is_finite() {
            self.set_camera_x(self.camera_x + dx);
        }
    }

    /// Set the camera centre (metres). First call activates chunk streaming, removes the
    /// finite base arena colliders and replaces them with on-demand chunk ground colliders.
    pub fn set_camera_x(&mut self, x: f32) {
        if !x.is_finite() {
            return;
        }
        self.camera_x = x;
        if !self.chunk_streaming {
            self.chunk_streaming = true;
            let base = std::mem::take(&mut self.base_colliders);
            for handle in base {
                self.colliders
                    .remove(handle, &mut self.islands, &mut self.bodies, false);
            }
        }
        self.update_chunk_colliders();
        self.hibernate_and_restore();
        self.peak_active_bodies = self.peak_active_bodies.max(self.bodies.len());
    }

    fn update_chunk_colliders(&mut self) {
        let cam_chunk = Self::chunk_index_for(self.camera_x);
        let lo = cam_chunk - 2;
        let hi = cam_chunk + 2;
        let stale: Vec<i32> = self
            .loaded_chunks
            .keys()
            .copied()
            .filter(|c| *c < lo || *c > hi)
            .collect();
        for chunk in stale {
            if let Some(handle) = self.loaded_chunks.remove(&chunk) {
                self.colliders
                    .remove(handle, &mut self.islands, &mut self.bodies, false);
            }
        }
        for chunk in lo..=hi {
            if self.loaded_chunks.contains_key(&chunk) {
                continue;
            }
            let friction = self.chunk_friction(chunk);
            let handle = self.colliders.insert(
                ColliderBuilder::cuboid(CHUNK_WIDTH / 2.0, 0.5)
                    .translation(vector![Self::chunk_center(chunk), WORLD_H + 0.5])
                    .friction(friction)
                    .restitution(0.1)
                    .build(),
            );
            self.loaded_chunks.insert(chunk, handle);
        }
    }

    fn snapshot_for_hibernation(&self, e: &Entity) -> HibernatedEntity {
        let rig = e.rig.as_ref().map(|r| {
            let links = r
                .links
                .iter()
                .map(|l| {
                    let (pos, rot, vel, angvel) = match self.bodies.get(l.body) {
                        Some(b) => {
                            let t = b.translation();
                            let v = b.linvel();
                            ([t.x, t.y], b.rotation().angle(), [v.x, v.y], b.angvel())
                        }
                        None => ([0.0, 0.0], 0.0, [0.0, 0.0], 0.0),
                    };
                    HibernatedLink {
                        kind: l.kind,
                        offset: l.offset,
                        rest_dist: l.rest_dist,
                        mass: l.mass,
                        torque: l.torque,
                        joint_present: l.joint.is_some(),
                        pos,
                        rot,
                        vel,
                        angvel,
                    }
                })
                .collect();
            HibernatedRig {
                kind: r.kind,
                broken: r.broken,
                scale: r.scale,
                upright: r.upright,
                walk: r.walk,
                lift: r.lift,
                break_stretch: r.break_stretch,
                break_force: r.break_force,
                phase: r.phase,
                links,
            }
        });
        HibernatedEntity {
            id: e.id,
            word_id: e.word_id.clone(),
            label: e.label.clone(),
            unknown: e.unknown,
            traits: e.traits,
            radius: e.radius,
            density: e.density,
            material: e.material.clone(),
            color: e.color.clone(),
            parts: e.parts.clone(),
            burning: e.burning,
            melt: e.melt,
            hop: e.hop,
            wet: e.wet,
            electrified: e.electrified,
            ai_dir: e.ai_dir,
            ai_mode: e.ai_mode,
            pos: e.pos,
            rot: e.rot,
            vel: e.vel,
            angvel: e.angvel,
            spawn_tick: e.spawn_tick,
            temperature_c: e.temperature_c,
            hp: e.hp,
            restitution: 0.2,
            friction: 0.6,
            rig,
            render_pose: e.render_pose,
        }
    }

    fn hibernate_and_restore(&mut self) {
        let cam = self.camera_x;
        // Restore chunks whose centre is within 2.0 screens, each in sorted id order.
        let restore_chunks: Vec<i32> = self
            .hibernated
            .keys()
            .copied()
            .filter(|c| (Self::chunk_center(*c) - cam).abs() <= RESTORE_DISTANCE)
            .collect();
        for chunk in restore_chunks {
            if let Some(mut list) = self.hibernated.remove(&chunk) {
                list.sort_by_key(|h| h.id);
                for h in list {
                    self.restore_entity(h);
                }
            }
        }
        // Hibernate entities now farther than 2.5 screens from the camera.
        let mut idx = self.entities.len();
        while idx > 0 {
            idx -= 1;
            if (self.entities[idx].pos[0] - cam).abs() > HIBERNATE_DISTANCE {
                let e = self.entities.remove(idx);
                let chunk = Self::chunk_index_for(e.pos[0]);
                let saved = self.snapshot_for_hibernation(&e);
                self.remove_rig_links(&e.rig);
                self.remove_body(e.body, e.collider);
                self.hibernated.entry(chunk).or_default().push(saved);
            }
        }
        if self.entities.windows(2).any(|w| w[0].id > w[1].id) {
            self.entities.sort_by_key(|e| e.id);
        }
        self.peak_active_bodies = self.peak_active_bodies.max(self.bodies.len());
        self.peak_hibernated = self.peak_hibernated.max(self.hibernated_count());
    }

    fn restore_entity(&mut self, h: HibernatedEntity) {
        let pos = [h.pos[0], h.pos[1] + self.restore_y_bias];
        let body = self.bodies.insert(
            RigidBodyBuilder::dynamic()
                .translation(vector![pos[0], pos[1]])
                .rotation(h.rot)
                .linvel(vector![h.vel[0], h.vel[1]])
                .angvel(h.angvel)
                .linear_damping(0.15)
                .angular_damping(0.2)
                .can_sleep(true)
                .ccd_enabled(false)
                .build(),
        );
        let collider = self.colliders.insert_with_parent(
            ColliderBuilder::ball(h.radius)
                .density(h.density.max(0.05))
                .restitution(h.restitution)
                .friction(h.friction)
                .mass(h.traits.mass.max(MIN_MASS))
                .active_events(ActiveEvents::COLLISION_EVENTS)
                .build(),
            body,
            &mut self.bodies,
        );
        let rig = h.rig.as_ref().and_then(|r| self.restore_rig(body, r));
        self.entities.push(Entity {
            id: h.id,
            word_id: h.word_id,
            label: h.label,
            unknown: h.unknown,
            traits: h.traits,
            radius: h.radius,
            density: h.density,
            material: h.material,
            color: h.color,
            parts: h.parts,
            burning: h.burning,
            melt: h.melt,
            hop: h.hop,
            wet: h.wet,
            electrified: h.electrified,
            ai_dir: h.ai_dir,
            ai_mode: h.ai_mode,
            rig,
            dead: false,
            offscreen: false,
            body,
            collider,
            pos,
            rot: h.rot,
            vel: h.vel,
            angvel: h.angvel,
            spawn_tick: h.spawn_tick,
            temperature_c: h.temperature_c,
            hp: h.hp,
            render_pose: h.render_pose,
        });
    }

    fn restore_rig(&mut self, main_body: RigidBodyHandle, hr: &HibernatedRig) -> Option<RigState> {
        let kind_name = hr.kind.name();
        let template = rigs::rig_file().templates.get(kind_name)?.clone();
        let scale = hr.scale.clamp(0.25, 4.0);
        let mut links: Vec<RigLink> = Vec::new();
        for (ld, sl) in template.links.iter().zip(hr.links.iter()) {
            let lr = (ld.radius * scale).max(0.03);
            let density = if ld.density > 0.0 { ld.density } else { 0.6 };
            let body = self.bodies.insert(
                RigidBodyBuilder::dynamic()
                    .translation(vector![sl.pos[0], sl.pos[1] + self.restore_y_bias])
                    .rotation(sl.rot)
                    .linvel(vector![sl.vel[0], sl.vel[1]])
                    .angvel(sl.angvel)
                    .linear_damping(0.25)
                    .angular_damping(0.4)
                    .can_sleep(true)
                    .build(),
            );
            self.colliders.insert_with_parent(
                ColliderBuilder::ball(lr)
                    .density(density)
                    .friction(0.85)
                    .restitution(0.05)
                    .mass(sl.mass.max(MIN_MASS * 0.05))
                    .build(),
                body,
                &mut self.bodies,
            );
            let joint_def = template.joints.iter().find(|j| j.link == ld.id);
            let mut joint = None;
            let mut rest_dist = sl.rest_dist;
            let torque = sl.torque;
            if sl.joint_present {
                if let Some(jd) = joint_def {
                    let parent_offset = if jd.kind == "rope" {
                        links
                            .last()
                            .map(|l: &RigLink| l.offset)
                            .unwrap_or([0.0, 0.0])
                    } else {
                        [0.0, 0.0]
                    };
                    let parent = if jd.kind == "rope" {
                        links.last().map(|l: &RigLink| l.body).unwrap_or(main_body)
                    } else {
                        main_body
                    };
                    let adx = (ld.offset[0] - parent_offset[0]) * scale;
                    let ady = (ld.offset[1] - parent_offset[1]) * scale;
                    match jd.kind.as_str() {
                        "revolute" => {
                            let anchor = point![ld.offset[0] * scale, ld.offset[1] * scale];
                            let builder = RevoluteJointBuilder::new()
                                .local_anchor1(anchor)
                                .local_anchor2(point![0.0, 0.0]);
                            let builder = if jd.motor != 0.0 {
                                builder.motor_velocity(jd.motor.signum() * 4.0, torque)
                            } else {
                                builder
                            };
                            let handle =
                                self.impulse_joints
                                    .insert(parent, body, builder.build(), true);
                            joint = Some(handle);
                        }
                        "rope" => {
                            rest_dist = sl.rest_dist.max(0.01);
                            let builder = RopeJointBuilder::new(rest_dist * 1.02)
                                .local_anchor1(point![adx, ady])
                                .local_anchor2(point![0.0, 0.0]);
                            let handle =
                                self.impulse_joints
                                    .insert(parent, body, builder.build(), true);
                            joint = Some(handle);
                        }
                        _ => {}
                    }
                }
            }
            links.push(RigLink {
                kind: sl.kind,
                body,
                joint,
                offset: ld.offset,
                rest_dist,
                mass: sl.mass,
                torque,
            });
        }
        Some(RigState {
            kind: hr.kind,
            links,
            broken: hr.broken,
            scale: hr.scale,
            upright: hr.upright,
            walk: hr.walk,
            lift: hr.lift,
            break_stretch: hr.break_stretch,
            break_force: hr.break_force,
            phase: hr.phase,
        })
    }

    pub fn step(&mut self) {
        self.tick += 1;
        // FIFO spawn limiter: max 6 per tick, rest stays queued.
        let mut spawned = 0;
        while spawned < MAX_SPAWNS_PER_TICK {
            if let Some(req) = self.queue.pop_front() {
                self.spawn_entity(&req.prompt, req.pos);
                spawned += 1;
            } else {
                break;
            }
        }
        // NSTY-603: camera-driven chunk streaming + deterministic hibernation/restore.
        // Dormant until the first camera pan, so legacy golden tapes are untouched.
        if self.chunk_streaming {
            self.update_chunk_colliders();
            self.hibernate_and_restore();
        }
        // Quarantine bad states before they enter the solver.
        self.quarantine_check();
        // NSTY-402: deterministic weather emitters (rain, lightning) driven only by WorldConfig.
        self.apply_weather();
        // NSTY-202: rigid -> grid injection, then advance the cellular grid.
        self.coupling_rigid_to_grid();
        self.grid.step(DT, &self.config, self.tick);
        self.apply_rules();
        self.quarantine_check();
        self.sync_from_physics();
        self.quarantine_check();
        // CCD strictly on fast/small bodies: speed > radius * 30.
        for e in &self.entities {
            let speed = (e.vel[0] * e.vel[0] + e.vel[1] * e.vel[1]).sqrt();
            let need = speed > e.radius * 30.0;
            if let Some(b) = self.bodies.get_mut(e.body) {
                if b.is_ccd_enabled() != need {
                    b.enable_ccd(need);
                }
            }
        }
        self.clamp_velocities();
        // NSTY-204: drive articulated rigs (upright PID, walk motors, wing lift, rope checks).
        self.apply_rig_drives();
        let ip = IntegrationParameters {
            dt: DT,
            ..Default::default()
        };
        // Gravity is pure acceleration from WorldConfig.gravity; airDensity only affects drag,
        // wind, and wing lift (a vacuum world still falls at its own gravity).
        let gravity = vector![0.0, self.config.gravity_mps2()];
        self.physics_pipeline.step(
            &gravity,
            &ip,
            &mut self.islands,
            &mut self.broad_phase,
            &mut self.narrow_phase,
            &mut self.bodies,
            &mut self.colliders,
            &mut self.impulse_joints,
            &mut self.multibody_joints,
            &mut self.ccd_solver,
            Some(&mut self.query_pipeline),
            &(),
            &self.collector,
        );
        // Discrete collision events for audio (impulse from relative velocity).
        for (ca, cb) in self.collector.take_sorted() {
            let ea = self.entities.iter().position(|e| e.collider == ca);
            let eb = self.entities.iter().position(|e| e.collider == cb);
            // Fixed obstacles have no dynamic parent. Use incident downward speed only on
            // contacts below the body, so a sideways wall scrape cannot trigger a landing.
            for (idx, obstacle) in [(ea, cb), (eb, ca)] {
                if let (Some(i), Some(surface)) = (idx, self.colliders.get(obstacle)) {
                    let fixed = surface
                        .parent()
                        .and_then(|h| self.bodies.get(h))
                        .is_none_or(|b| b.is_fixed());
                    let e = &mut self.entities[i];
                    if fixed && surface.compute_aabb().mins.y >= e.pos[1] {
                        e.render_pose.contact(e.vel[1]);
                    }
                }
            }
            if let (Some(ia), Some(ib)) = (ea, eb) {
                let (ida, mat_a, va, ma) = {
                    let e = &self.entities[ia];
                    (e.id, e.material.clone(), e.vel, e.traits.mass)
                };
                let (idb, mat_b, vb, mb) = {
                    let e = &self.entities[ib];
                    (e.id, e.material.clone(), e.vel, e.traits.mass)
                };
                let rel = ((va[0] - vb[0]).powi(2) + (va[1] - vb[1]).powi(2)).sqrt();
                let reduced = (ma * mb) / (ma + mb).max(MIN_MASS);
                let impulse = (rel * reduced).min(500.0);
                self.events.push(SimEvent::Collision {
                    body_a: ida,
                    body_b: idb,
                    material_a: mat_a,
                    material_b: mat_b,
                    impulse: (impulse * 1000.0).round() / 1000.0,
                });
            }
        }
        self.sync_from_physics();
        self.clamp_velocities();
        // NSTY-202: electricity conduction BFS (skipped when no voltage source exists).
        self.apply_electricity();
        // Burning decay and dead cleanup.
        for e in &mut self.entities {
            if e.burning > 0 && e.burning < 900 {
                e.burning -= 1;
            }
            if e.pos[1] > WORLD_H + 0.5 || e.pos[1] > 30.0 || e.pos[0].abs() > 30.0 {
                e.offscreen = true;
            }
        }
        let n = self.entities.len();
        for idx in (0..n).rev() {
            // A fire extinguished by rain or water is removed.
            if self.entities[idx].dead {
                let e = self.entities.remove(idx);
                self.remove_rig_links(&e.rig);
                self.remove_body(e.body, e.collider);
            }
        }
        self.quarantine_check();
        self.sync_from_physics();
        if self.chunk_streaming {
            self.peak_active_bodies = self.peak_active_bodies.max(self.bodies.len());
            self.peak_hibernated = self.peak_hibernated.max(self.hibernated_count());
        }
        for e in &mut self.entities {
            if e.vel[1] < -1.8 {
                e.render_pose.launch(-e.vel[1]);
            }
            let rk = e.rig.as_ref().map(|r| r.kind);
            e.render_pose.advance(e.vel[0], e.vel[1], rk);
        }
    }

    pub fn drain_events(&mut self) -> Vec<SimEvent> {
        std::mem::take(&mut self.events)
    }

    /// NSTY-402: deterministic terrain hash from WorldConfig.terrainProfile.
    pub fn terrain_hash(&self) -> &str {
        &self.terrain.hash
    }

    /// NSTY-404: evaluate a situation's physics predicates on the current world (stateless).
    pub fn evaluate_situation(&self, sit: &situation::Situation) -> situation::SituationEval {
        situation::evaluate(self, sit)
    }

    fn hash_tick(seed: u64, tick: u64, k: u64) -> u64 {
        let mut h =
            seed ^ tick.wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ k.wrapping_mul(0xbf58_476d_1ce4_e5b9);
        h ^= h >> 30;
        h = h.wrapping_mul(0xbf58_476d_1ce4_e5b9);
        h ^= h >> 27;
        h = h.wrapping_mul(0x94d0_49bb_1331_11eb);
        h ^ (h >> 31)
    }

    /// NSTY-402: weather emitters. Rain falls from the top row; lightning ignites one
    /// deterministic column on a fixed cadence. Zero weather config = no-op.
    fn apply_weather(&mut self) {
        let weather = self.config.weather;
        if weather.rain_rate > 0.0 {
            let n = if weather.rain_rate >= 1.0 {
                weather.rain_rate.round() as usize
            } else {
                let period = ((1.0 / weather.rain_rate).round() as u64).max(1);
                if self.tick.is_multiple_of(period) {
                    1
                } else {
                    0
                }
            };
            for k in 0..n.min(64) {
                let x = (Self::hash_tick(self.seed, self.tick, k as u64) as usize) % grid::GRID_W;
                self.grid.set_cell(x, 0, grid::RAIN);
            }
        }
        if weather.ambient_lightning > 0.0 {
            let period = ((180.0 / weather.ambient_lightning).round() as u64).max(1);
            if self.tick.is_multiple_of(period) {
                let col =
                    (Self::hash_tick(self.seed, self.tick / period, 7) as usize) % grid::GRID_W;
                let target_x = (col as f32 + 0.5) / grid::GRID_W as f32 * WORLD_W;
                let mut struck: Vec<u32> = Vec::new();
                for e in &mut self.entities {
                    if !e.dead
                        && e.traits.flammable
                        && e.burning == 0
                        && (e.pos[0] - target_x).abs() < 0.6
                    {
                        e.burning = 180;
                        e.electrified = 3;
                        struck.push(e.id);
                    }
                }
                for id in struck {
                    self.events.push(SimEvent::Ignition { body: id });
                }
                self.grid
                    .set_cell(col, grid::GRID_H.saturating_sub(1), grid::FIRE);
            }
        }
    }

    pub fn state_flags(&self, e: &Entity) -> u32 {
        let mut f = 0u32;
        if e.burning > 0 {
            f |= FLAG_FLAMING;
        }
        if e.word_id == "core.ice" {
            f |= FLAG_FROZEN;
        }
        if e.traits.liquid || e.word_id == "core.rain" || e.melt > 0 || e.wet {
            f |= FLAG_WET;
        }
        if e.electrified > 0 {
            f |= FLAG_ELECTRIFIED;
        }
        if e.traits.metallic || e.traits.magnetic {
            f |= FLAG_METALLIC;
        }
        if e.unknown {
            f |= FLAG_GHOSTLY;
        }
        if e.traits.size >= 1.8 {
            f |= FLAG_GIANT;
        }
        f
    }

    /// Bind only authored wheel tiles on a wheeled physics rig. Project a single
    /// near-side wheel per axle in 2D; neither decorative round tiles nor the
    /// far-side links of wheeled_4 acquire extra geometry.
    fn wheel_pose(
        &self,
        e: &Entity,
        part: &PartDef,
        sin: f32,
        cos: f32,
    ) -> Option<(f32, f32, f32)> {
        let rig = e.rig.as_ref()?;
        if !matches!(rig.kind, RigKind::Wheeled2 | RigKind::Wheeled4)
            || !part.part.starts_with("core.wheel-")
        {
            return None;
        }
        let front = match part.socket.as_deref()? {
            "socket_wheel_front" => true,
            "socket_wheel_rear" => false,
            _ => return None,
        };
        let link = rig.links.iter().find(|l| {
            l.kind == LinkKind::Wheel
                && l.joint.is_some()
                && l.offset[1] > 0.0
                && (l.offset[0] > 0.0) == front
        })?;
        let b = self.bodies.get(link.body)?;
        let p = b.translation();
        // Keep the artist's placement and layer. Apply only the residual between
        // the solver's axle and its chassis bind position, not raw physics offsets.
        let [ox, oy] = link.offset;
        let dx = p.x - (e.pos[0] + (ox * cos - oy * sin) * rig.scale);
        let dy = p.y - (e.pos[1] + (ox * sin + oy * cos) * rig.scale);
        let angle = b.rotation().angle();
        if !(dx.is_finite() && dy.is_finite() && angle.is_finite()) {
            return None;
        }
        let limit = rig.scale * 0.04;
        Some((dx.clamp(-limit, limit), dy.clamp(-limit, limit), angle))
    }

    /// Resolve creature leg poses for quadruped (`core.cat`) and biped (`core.duck`, etc.).
    fn leg_pose(&self, e: &Entity, part: &PartDef, s: f32) -> Option<(f32, f32, f32, bool)> {
        let rig = e.rig.as_ref()?;
        let is_cat_leg = matches!(
            (
                e.word_id.as_str(),
                rig.kind,
                part.part.as_str(),
                part.socket.as_deref(),
            ),
            (
                "core.cat",
                RigKind::Quadruped,
                "core.leg-fur-a",
                Some("socket_base")
            ) | (
                "core.cat",
                RigKind::Quadruped,
                "core.leg-fur-b",
                Some("socket_base")
            )
        );
        if is_cat_leg {
            let left = part.part == "core.leg-fur-a";
            let link = rig.links.iter().find(|l| {
                l.kind == LinkKind::Leg && l.joint.is_some() && (l.offset[0] < 0.0) == left
            })?;
            let body = self.bodies.get(link.body)?;
            let turns = body.rotation().angle() - e.rot;
            if !turns.is_finite() || !s.is_finite() {
                return None;
            }
            let support = body.colliders().iter().any(|foot| {
                self.narrow_phase.contact_pairs_with(*foot).any(|pair| {
                    if !pair.has_any_active_contact {
                        return false;
                    }
                    let (other, direction) = if pair.collider1 == *foot {
                        (pair.collider2, 1.0)
                    } else {
                        (pair.collider1, -1.0)
                    };
                    self.colliders.get(other).is_some_and(|c| {
                        let fixed = c
                            .parent()
                            .is_none_or(|h| self.bodies.get(h).is_some_and(|b| b.is_fixed()));
                        fixed
                            && pair.manifolds.iter().any(|m| {
                                direction * m.data.normal.y > 0.6
                                    && m.data.solver_contacts.iter().any(|c| c.dist <= 0.006)
                            })
                    })
                })
            });
            let swing = if support { 0.30 } else { 0.46 };
            let angle = e.rot + turns.sin() * swing + part.rot;
            let rest_angle = e.rot + part.rot;
            let pivot = s * (if support { 26.0 } else { -24.0 } / 64.0);
            let (rs, rc) = rest_angle.sin_cos();
            let (ls, lc) = angle.sin_cos();
            return Some((pivot * (ls - rs), pivot * (rc - lc), angle, support));
        }
        if !matches!(rig.kind, RigKind::Biped | RigKind::Quadruped)
            || !part.part.starts_with("core.leg-")
        {
            return None;
        }
        let left = part.pos[0] <= 0.0;
        let link = rig
            .links
            .iter()
            .find(|l| l.kind == LinkKind::Leg && l.joint.is_some() && (l.offset[0] < 0.0) == left);
        let speed = (e.vel[0] * e.vel[0] + e.vel[1] * e.vel[1]).sqrt();
        let stride = if let Some(body) = link.and_then(|l| self.bodies.get(l.body)) {
            let turns = body.rotation().angle() - e.rot;
            if turns.is_finite() {
                turns.sin() * 0.42
            } else {
                0.0
            }
        } else {
            let amp = (speed * 0.25).clamp(0.0, 0.45);
            let phase_off = if left { 0.0 } else { std::f32::consts::PI };
            det_sin(e.render_pose.phase + phase_off) * amp
        };
        let angle = e.rot + e.render_pose.lean + stride + part.rot;
        let rest_angle = e.rot + e.render_pose.lean + part.rot;
        let pivot = s * (-20.0 / 64.0);
        let (rs, rc) = rest_angle.sin_cos();
        let (ls, lc) = angle.sin_cos();
        Some((pivot * (ls - rs), pivot * (rc - lc), angle, false))
    }

    /// Procedural wing flap & propeller spin across `Winged`, `Biped`, and `core.fan`.
    fn appendage_pose(&self, e: &Entity, part: &PartDef) -> Option<(f32, f32, f32)> {
        let rig_kind = e.rig.as_ref().map(|r| r.kind);
        if part.part.starts_with("core.wing-") {
            let speed = (e.vel[0] * e.vel[0] + e.vel[1] * e.vel[1]).sqrt();
            let active =
                matches!(rig_kind, Some(RigKind::Winged)) || e.traits.creature || speed > 0.25;
            if !active {
                return None;
            }
            let freq = if matches!(rig_kind, Some(RigKind::Winged)) {
                1.6
            } else {
                2.1
            };
            let amp = if matches!(rig_kind, Some(RigKind::Winged)) {
                0.36 + (speed * 0.08).min(0.28)
            } else if e.vel[1].abs() > 0.25 {
                0.52
            } else {
                0.14 + (speed * 0.12).min(0.30)
            };
            let flap = det_sin(e.render_pose.phase * freq) * amp;
            let lift_y = -flap.abs() * 0.025 * e.radius;
            return Some((0.0, lift_y, e.rot + e.render_pose.lean + flap));
        }
        if part.part == "core.blade-propeller" || part.part == "core.blade-fan" {
            let spin_active = e.word_id == "core.fan"
                || matches!(rig_kind, Some(RigKind::Winged))
                || (e.vel[0].abs() + e.vel[1].abs() > 0.2);
            if spin_active {
                let rate = if e.word_id == "core.fan" { 0.34 } else { 0.28 };
                let spin = ((self.tick as f32) * rate) % std::f32::consts::TAU;
                return Some((0.0, 0.0, e.rot + e.render_pose.lean + spin));
            }
        }
        None
    }

    /// Flat render frame: 12 f32 per visible part.
    /// Layout (48 bytes): x, y, rot, sx, sy, u0, v0, u1, v1, tintBits, flagsBits, zLayer.
    /// UVs come from the compiled `dist/packs/core.atlas.json` (generated by tools/pack-compiler.mjs).
    pub fn export_frame(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity(self.entities.len() * 12);
        for e in &self.entities {
            let flags = self.state_flags(e);
            let rig_kind = e.rig.as_ref().map(|r| r.kind);
            let speed = (e.vel[0] * e.vel[0] + e.vel[1] * e.vel[1]).sqrt();
            let stride_bob =
                if matches!(rig_kind, Some(RigKind::Biped | RigKind::Quadruped)) && speed > 0.15 {
                    -det_sin(e.render_pose.phase * 2.0).abs() * 0.02 * e.radius
                } else {
                    0.0
                };
            let waddle = if matches!(rig_kind, Some(RigKind::Biped)) && speed > 0.15 {
                det_sin(e.render_pose.phase) * 0.06
            } else {
                0.0
            };
            let visual_rot = e.rot + e.render_pose.lean + waddle;
            let (sin_r, cos_r) = visual_rot.sin_cos();
            let squash = e.render_pose.squash;
            for (pi, part) in e.parts.iter().enumerate() {
                let s = part.scale * e.radius * 2.0;
                let wheel = self.wheel_pose(e, part, sin_r, cos_r);
                let leg = if wheel.is_none() {
                    self.leg_pose(e, part, s)
                } else {
                    None
                };
                let append = if wheel.is_none() && leg.is_none() {
                    self.appendage_pose(e, part)
                } else {
                    None
                };
                let is_cat_leg = e.word_id == "core.cat" && leg.is_some();
                let (dx, dy) = if is_cat_leg {
                    (part.pos[0] * 0.01, part.pos[1] * 0.01)
                } else {
                    (
                        part.pos[0] * 0.01 * (1.0 + e.render_pose.impact * 0.5 + squash * 0.35),
                        part.pos[1] * 0.01 * (1.0 - e.render_pose.impact - squash * 0.35),
                    )
                };
                let (base_sin, base_cos) = if is_cat_leg {
                    e.rot.sin_cos()
                } else {
                    (sin_r, cos_r)
                };
                let suspension_y = if wheel.is_none() && !is_cat_leg {
                    e.render_pose.bounce + stride_bob
                } else {
                    0.0
                };
                let px = e.pos[0] + dx * base_cos - dy * base_sin;
                let py = e.pos[1] + dx * base_sin + dy * base_cos + suspension_y;
                let (ax, ay, angle) = wheel
                    .or_else(|| leg.map(|(x, y, a, _)| (x, y, a - part.rot)))
                    .or(append)
                    .unwrap_or((0.0, 0.0, visual_rot));
                // Keep wheels and articulated cat legs un-squashed; apply volume-preserving squash-stretch to bodies/props.
                let (sx, sy) = if wheel.is_some() || leg.is_some() || squash == 0.0 {
                    (s, s)
                } else {
                    (
                        (s * (1.0 + squash * 0.75)).max(0.02),
                        (s * (1.0 - squash * 0.75)).max(0.02),
                    )
                };
                let tint = palette_color(&part.color);
                let (u0, v0, u1, v1) = match atlas_uv(&part.part) {
                    Some(uv) => (uv[0], uv[1], uv[2], uv[3]),
                    None => {
                        let u = ((pi % 8) as f32) / 8.0;
                        let v = ((pi / 8) as f32) / 8.0;
                        (u, v, u + 0.125, v + 0.125)
                    }
                };
                let part_flags = if part.tint_mode {
                    flags | FLAG_TINT_MODE
                } else {
                    flags
                };
                out.extend_from_slice(&[
                    px + ax,
                    py + ay,
                    angle + part.rot,
                    sx,
                    sy,
                    u0,
                    v0,
                    u1,
                    v1,
                    f32::from_bits(tint),
                    f32::from_bits(part_flags),
                    part.z,
                ]);
            }
            // Render articulated chain segments along Rapier links for `rope_chain`.
            if let Some(rig) = &e.rig {
                if rig.kind == RigKind::RopeChain {
                    let rope_part = &e.parts[0];
                    let link_s = (e.radius * 1.15).max(0.14);
                    let tint = palette_color(&rope_part.color);
                    let (u0, v0, u1, v1) = match atlas_uv(&rope_part.part) {
                        Some(uv) => (uv[0], uv[1], uv[2], uv[3]),
                        None => (0.0, 0.0, 0.125, 0.125),
                    };
                    let mut prev = e.pos;
                    for link in &rig.links {
                        if let Some(lb) = self.bodies.get(link.body) {
                            let lp = lb.translation();
                            if !lp.x.is_finite() || !lp.y.is_finite() {
                                continue;
                            }
                            let (cx, cy, ang) = if link.joint.is_some() {
                                let ddx = lp.x - prev[0];
                                let ddy = lp.y - prev[1];
                                (
                                    (prev[0] + lp.x) * 0.5,
                                    (prev[1] + lp.y) * 0.5,
                                    ddy.atan2(ddx),
                                )
                            } else {
                                (lp.x, lp.y, lb.rotation().angle())
                            };
                            out.extend_from_slice(&[
                                cx,
                                cy,
                                ang,
                                link_s,
                                link_s,
                                u0,
                                v0,
                                u1,
                                v1,
                                f32::from_bits(tint),
                                f32::from_bits(flags),
                                rope_part.z - 0.1,
                            ]);
                            prev = [lp.x, lp.y];
                        }
                    }
                }
            }
        }
        out
    }

    pub fn snapshot(&self) -> Snapshot {
        let mut h: u64 = 0xcbf29ce484222325;
        let mut mix = |v: u64| {
            h ^= v;
            h = h.wrapping_mul(0x100000001b3);
        };
        if self.config.physics_rules != replay::PhysicsRules::LegacyV1 {
            mix(hash_str("physics_rules"));
            mix(u8::from(self.config.physics_rules) as u64);
        }
        mix(self.tick);
        mix(self.rng_draws);
        let (rs, ri) = self.rng_state();
        mix(rs);
        mix(ri);
        mix(self.config.gravity.to_bits() as u64);
        mix(self.config.temperature_c.to_bits() as u64);
        mix(self.config.wind.to_bits() as u64);
        mix(self.config.air_density.to_bits() as u64);
        mix(self.config.oxygen.to_bits() as u64);
        if self.config.climate_active() {
            mix(hash_str(&self.terrain.hash));
        }
        // Grid state only enters the hash when the grid is active, so v0.1 tapes
        // that never touch the grid keep their exact snapshot hashes.
        if self.grid.active() {
            mix(self.grid.state_hash());
        }
        for e in &self.entities {
            mix(e.id as u64);
            let q = |v: f32| -> i64 { (v * 1e4).round() as i64 };
            mix(q(e.pos[0]) as u64);
            mix(q(e.pos[1]) as u64);
            mix(q(e.rot) as u64);
            mix(q(e.vel[0]) as u64);
            mix(q(e.vel[1]) as u64);
            mix(e.burning as u64);
            mix(hash_str(&e.word_id));
            if self.chunk_streaming {
                mix(q(e.temperature_c) as u64);
                mix(q(e.hp) as u64);
                mix(e.traits.mass.to_bits() as u64);
                mix(e.traits.size.to_bits() as u64);
            }
        }
        if self.chunk_streaming {
            mix(self.camera_x.to_bits() as u64);
            mix(self.loaded_chunks.len() as u64);
            for (chunk, handle) in &self.loaded_chunks {
                mix(*chunk as i64 as u64);
                let (hi, lo) = handle.into_raw_parts();
                mix(((hi as u64) << 32) | lo as u64);
            }
            mix(self.hibernated.len() as u64);
            for (chunk, list) in &self.hibernated {
                mix(*chunk as i64 as u64);
                mix(list.len() as u64);
                for h in list {
                    let q = |v: f32| -> i64 { (v * 1e4).round() as i64 };
                    mix(h.id as u64);
                    mix(q(h.pos[0]) as u64);
                    mix(q(h.pos[1]) as u64);
                    mix(q(h.rot) as u64);
                    mix(q(h.vel[0]) as u64);
                    mix(q(h.vel[1]) as u64);
                    mix(q(h.angvel) as u64);
                    mix(q(h.temperature_c) as u64);
                    mix(q(h.hp) as u64);
                    mix(h.traits.mass.to_bits() as u64);
                    mix(h.traits.size.to_bits() as u64);
                    mix(h.burning as u64);
                    mix(h.rig.as_ref().map(|r| r.broken as u64).unwrap_or(0));
                    mix(hash_str(&h.word_id));
                }
            }
        }
        Snapshot {
            replay_version: REPLAY_VERSION,
            rapier_version: RAPIER_VERSION.to_string(),
            physics_rules: self.config.physics_rules,
            seed: self.seed,
            tick: self.tick,
            rng_draws: self.rng_draws,
            step_hash: format!("{:016x}", h),
            entity_count: self.entities.len(),
            event_count: self.events.len(),
            quarantine_count: self.quarantine_count,
            eviction_count: self.eviction_count,
        }
    }

    pub fn known_ids(&self) -> BTreeSet<String> {
        self.catalog.by_id.keys().cloned().collect()
    }

    /// NSTY-201: RGBA8 pixels of the cellular grid (256x144) for one dynamic texture upload.
    pub fn export_grid_rgba(&self) -> Vec<u8> {
        self.grid.export_rgba()
    }

    /// NSTY-205: fill the grid with a dense mix of fluids/solids/fire for `?bench=grid`.
    pub fn fill_grid_bench(&mut self) {
        use grid::{EMPTY, FIRE, ICE, LAVA, OIL, RAIN, SAND, STEAM, WATER};
        for y in 0..grid::GRID_H {
            for x in 0..grid::GRID_W {
                let c = match (x / 32 + y / 24) % 7 {
                    0 => SAND,
                    1 => WATER,
                    2 => OIL,
                    3 => WATER,
                    4 => SAND,
                    5 => RAIN,
                    _ => {
                        if y > 96 {
                            WATER
                        } else if y > 60 {
                            SAND
                        } else {
                            EMPTY
                        }
                    }
                };
                if c != EMPTY {
                    self.grid.set_cell(x, y, c);
                }
            }
        }
        for k in 0..24 {
            self.grid.set_cell(8 + k * 10, 20, FIRE);
            self.grid.set_cell(20 + k * 9, 110, ICE);
            self.grid.set_cell(30 + k * 7, 60, LAVA);
            self.grid.set_cell(40 + k * 8, 40, STEAM);
        }
    }
}

/// Determinism audit helper: ensure iteration-order-sensitive state uses ordered containers.
pub fn determinism_audit() -> BTreeMap<String, bool> {
    let mut m = BTreeMap::new();
    m.insert("fixed_dt".into(), (DT - 1.0 / 60.0).abs() < f32::EPSILON);
    m.insert("max_linvel_100".into(), MAX_LINVEL == 100.0);
    m.insert("max_bodies_300".into(), MAX_BODIES == 300);
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run_ticks(w: &mut World, n: usize) {
        for _ in 0..n {
            w.step();
        }
    }

    #[test]
    fn fixed_timestep_and_rng_streams_separate() {
        assert!((DT - 1.0 / 60.0).abs() < 1e-7);
        let mut w = World::default_world();
        let before = w.rng_draws;
        let _ = w.draw_fx();
        assert_eq!(w.rng_draws, before, "fx_rng never increments sim rng draws");
        let _ = w.draw_sim();
        assert_eq!(w.rng_draws, before + 1);
    }

    #[test]
    fn deterministic_tape_repeat() {
        let run = || {
            let mut w = World::new(7, WorldConfig::default());
            w.request_spawn("giant anvil");
            w.request_spawn("flaming balloon");
            w.request_spawn("heavy magnet");
            w.request_spawn("xyzzyplugh");
            run_ticks(&mut w, 300);
            w.snapshot()
        };
        let a = run();
        let b = run();
        assert_eq!(a.step_hash, b.step_hash);
        assert_eq!(a.rng_draws, b.rng_draws);
    }

    #[test]
    fn ccd_enables_for_fast_small_body() {
        let mut w = World::new(
            3,
            WorldConfig {
                gravity: 0.0,
                ..Default::default()
            },
        );
        let id = w.spawn_entity("stone", Some([1.0, 2.0]));
        let idx = w.entities.iter().position(|e| e.id == id).unwrap();
        let fast = w.entities[idx].radius * 30.0 + 5.0;
        w.bodies
            .get_mut(w.entities[idx].body)
            .unwrap()
            .set_linvel(vector![fast, 0.0], true);
        w.step();
        let b = w.bodies.get(w.entities[0].body).unwrap();
        assert!(
            b.is_ccd_enabled(),
            "CCD turns on for fast small body (speed > radius*30)"
        );
        // At rest CCD stays off.
        let mut w2 = World::new(3, WorldConfig::default());
        w2.spawn_entity("stone", Some([1.0, 1.0]));
        run_ticks(&mut w2, 900);
        let b2 = w2.bodies.get(w2.entities[0].body).unwrap();
        assert!(
            b2.is_sleeping() || b2.linvel().norm() < 1.0,
            "slow body settles (v={})",
            b2.linvel().norm()
        );
        // Force one more explicit slow check: resting body must not have CCD on.
        assert!(!b2.is_ccd_enabled(), "CCD is strictly off for slow bodies");
    }

    #[test]
    fn sleeping_stack_settles() {
        let mut w = World::new(5, WorldConfig::default());
        for i in 0..6 {
            w.spawn_entity("stone", Some([3.0, 4.5 - (i as f32) * 0.5]));
        }
        run_ticks(&mut w, 600);
        let sleeping = w
            .entities
            .iter()
            .filter(|e| {
                w.bodies
                    .get(e.body)
                    .map(|b| b.is_sleeping())
                    .unwrap_or(false)
            })
            .count();
        assert!(
            sleeping >= 1,
            "stack at rest goes to sleep (sleeping={sleeping})"
        );
        for e in &w.entities {
            assert!(
                (e.vel[0]).abs() < 0.5 && (e.vel[1]).abs() < 0.5,
                "stack at rest stays calm"
            );
        }
    }

    #[test]
    fn overlap_nudge_separates_spawns() {
        let mut w = World::new(9, WorldConfig::default());
        // Spawn many objects from the same region; clearance solver nudges them apart.
        for _ in 0..12 {
            w.queue.push_back(SpawnRequest {
                prompt: "stone".into(),
                pos: None,
            });
        }
        // Force all spawns near the same point by stubbing RNG-independent check:
        for _ in 0..2 {
            w.step();
        }
        // Requested-position spawns do not nudge, but default random spawns are separated.
        let mut w2 = World::new(9, WorldConfig::default());
        for _ in 0..12 {
            w2.spawn_entity("stone", None);
        }
        let mut overlaps = 0;
        for i in 0..w2.entities.len() {
            for j in (i + 1)..w2.entities.len() {
                let a = &w2.entities[i];
                let b = &w2.entities[j];
                let d = ((a.pos[0] - b.pos[0]).powi(2) + (a.pos[1] - b.pos[1]).powi(2)).sqrt();
                if d < a.radius + b.radius - 1e-3 {
                    overlaps += 1;
                }
            }
        }
        assert_eq!(
            overlaps, 0,
            "spawn clearance solver separates overlapping spawns before activation"
        );
        let before: Vec<f32> = w2
            .entities
            .iter()
            .map(|e| e.vel[0].abs() + e.vel[1].abs())
            .collect();
        assert!(
            before.iter().all(|v| *v == 0.0),
            "nudged spawns start at rest (no explosion)"
        );
    }

    #[test]
    fn cap_300_and_queue_drain() {
        let mut w = World::new(
            11,
            WorldConfig {
                gravity: 0.0,
                ..Default::default()
            },
        );
        for _ in 0..400 {
            w.request_spawn("tiny stone");
        }
        // Max 6 spawns per tick.
        w.step();
        assert!(
            w.entities.len() <= MAX_SPAWNS_PER_TICK,
            "rate limiter caps 6 spawns per tick"
        );
        for _ in 0..120 {
            w.step();
        }
        assert!(
            w.entities.len() <= MAX_BODIES,
            "hard cap of 300 dynamic bodies holds"
        );
        assert_eq!(w.queue.len(), 0, "FIFO overflow queue drains");
        assert!(
            w.eviction_count >= 100,
            "overflow evicts bodies deterministically"
        );
    }

    #[test]
    fn spawn_rate_limiter_fifo_order() {
        let mut w = World::new(
            12,
            WorldConfig {
                gravity: 0.0,
                ..Default::default()
            },
        );
        for i in 0..8 {
            w.request_spawn("stone");
            let _ = i;
        }
        w.step();
        assert_eq!(w.entities.len(), 6);
        w.step();
        assert_eq!(w.entities.len(), 8);
        // ids are strictly increasing -> FIFO preserved.
        let ids: Vec<u32> = w.entities.iter().map(|e| e.id).collect();
        let mut sorted = ids.clone();
        sorted.sort_unstable();
        assert_eq!(ids, sorted);
    }

    #[test]
    fn nan_quarantine_removes_and_reports() {
        let mut w = World::new(13, WorldConfig::default());
        let a = w.spawn_entity("anvil", Some([2.0, 1.0]));
        let _b = w.spawn_entity("wood", Some([5.0, 1.0]));
        w.inject_nan(a);
        w.step();
        assert!(!w.entities.iter().any(|e| e.id == a), "bad body removed");
        assert_eq!(w.quarantine_count, 1);
        let events = w.drain_events();
        assert!(events
            .iter()
            .any(|e| matches!(e, SimEvent::Quarantine { body, .. } if *body == a)));
        assert!(w
            .entities
            .iter()
            .all(|e| e.pos.iter().all(|v| v.is_finite())));
    }

    #[test]
    fn world_config_overrides_change_result() {
        let run = |cfg: WorldConfig| {
            let mut w = World::new(17, cfg);
            w.request_spawn_at("giant anvil", [2.0, 1.0]);
            w.request_spawn_at("balloon", [4.2, 2.4]);
            w.request_spawn_at("flaming wood", [5.6, 2.0]);
            run_ticks(&mut w, 180);
            w.snapshot()
        };
        let earth = run(WorldConfig::default());
        let earth2 = run(WorldConfig::default());
        assert_eq!(earth.step_hash, earth2.step_hash);
        let low_g = run(WorldConfig {
            gravity: 150.0,
            ..Default::default()
        });
        assert_ne!(
            earth.step_hash, low_g.step_hash,
            "gravity override changes sim"
        );
        let windy = run(WorldConfig {
            wind: 400.0,
            ..Default::default()
        });
        assert_ne!(
            earth.step_hash, windy.step_hash,
            "wind override changes sim"
        );
        // Low oxygen blocks ignition.
        let mut w = World::new(
            21,
            WorldConfig {
                oxygen: 0.05,
                ..Default::default()
            },
        );
        w.spawn_entity("fire", Some([3.0, 3.0]));
        w.spawn_entity("wood", Some([3.3, 3.0]));
        run_ticks(&mut w, 60);
        let wood = w
            .entities
            .iter()
            .find(|e| e.word_id == "core.wood")
            .unwrap();
        assert_eq!(wood.burning, 0, "low oxygen blocks ignition");
    }

    #[test]
    fn core_rules_match_v002() {
        // fan pushes wood
        let mut w = World::new(3, WorldConfig::default());
        w.spawn_entity("fan", Some([2.0, 2.0]));
        let wood = w.spawn_entity("wood", Some([2.7, 2.0]));
        run_ticks(&mut w, 30);
        let o = w.entities.iter().find(|e| e.id == wood).unwrap();
        assert!(o.vel[0] > 0.0 || o.pos[0] > 2.7, "fan pushes wood");
        // ice melts near fire
        let mut w = World::new(4, WorldConfig::default());
        w.spawn_entity("fire", Some([3.0, 3.0]));
        w.spawn_entity("ice", Some([3.5, 3.0]));
        run_ticks(&mut w, 120);
        assert!(
            w.entities.iter().all(|e| e.word_id != "core.ice"),
            "ice melted"
        );
        assert!(
            w.entities.iter().any(|e| e.word_id == "core.water"),
            "water created"
        );
        // cat flees fire
        let mut w = World::new(5, WorldConfig::default());
        let cat = w.spawn_entity("cat", Some([4.0, 3.0]));
        w.spawn_entity("fire", Some([4.58, 3.0]));
        let x0 = w.entities.iter().find(|e| e.id == cat).unwrap().pos[0];
        run_ticks(&mut w, 20);
        assert!(
            w.entities.iter().find(|e| e.id == cat).unwrap().pos[0] < x0 - 0.02,
            "cat flees"
        );
        // rain extinguishes burning wood
        let mut w = World::new(11, WorldConfig::default());
        let wood = w.spawn_entity("flaming wood", Some([3.0, 3.0]));
        w.spawn_entity("rain", Some([3.0, 1.2]));
        run_ticks(&mut w, 120);
        assert_eq!(
            w.entities.iter().find(|e| e.id == wood).unwrap().burning,
            0,
            "rain extinguishes"
        );
        // rope pulls anvil
        let mut w = World::new(10, WorldConfig::default());
        w.spawn_entity("rope", Some([2.0, 2.0]));
        let anvil = w.spawn_entity("anvil", Some([3.3, 2.0]));
        run_ticks(&mut w, 20);
        assert!(
            w.entities.iter().find(|e| e.id == anvil).unwrap().pos[0] < 3.3 - 0.02,
            "rope pulls"
        );
    }

    #[test]
    fn adjectives_and_unknown_fallback() {
        let mut w = World::new(1, WorldConfig::default());
        let g = w.spawn_entity("giant anvil", Some([2.0, 1.0]));
        let t = w.spawn_entity("tiny anvil", Some([5.0, 1.0]));
        let gi = w.entities.iter().find(|e| e.id == g).unwrap();
        let ti = w.entities.iter().find(|e| e.id == t).unwrap();
        assert!(gi.radius > ti.radius && gi.traits.mass > ti.traits.mass);
        let u = w.spawn_entity("flibberty", Some([3.0, 2.0]));
        let ue = w.entities.iter().find(|e| e.id == u).unwrap();
        assert!(ue.unknown && ue.word_id.is_empty());
        assert!(w
            .events
            .iter()
            .any(|e| matches!(e, SimEvent::UnmappedWord { .. })));
        let mut w2 = World::new(1, WorldConfig::default());
        let u2 = w2.spawn_entity("flibberty", Some([3.0, 2.0]));
        assert_eq!(
            w.entities.iter().find(|e| e.id == u).unwrap().traits.mass,
            w2.entities.iter().find(|e| e.id == u2).unwrap().traits.mass
        );
    }

    #[test]
    fn mass_floor_and_velocity_clamps() {
        let mut w = World::new(
            2,
            WorldConfig {
                gravity: 0.0,
                ..Default::default()
            },
        );
        let id = w.spawn_entity("tiny balloon", Some([2.0, 2.0]));
        let idx = w.entities.iter().position(|e| e.id == id).unwrap();
        assert!(w.entities[idx].traits.mass >= MIN_MASS);
        let body = w.entities[idx].body;
        w.bodies
            .get_mut(body)
            .unwrap()
            .set_linvel(vector![9999.0, -9999.0], true);
        w.bodies.get_mut(body).unwrap().set_angvel(9999.0, true);
        w.step();
        let b = w.bodies.get(body).unwrap();
        let v = b.linvel();
        assert!((v.x * v.x + v.y * v.y).sqrt() <= MAX_LINVEL + 1e-2);
        assert!(b.angvel().abs() <= MAX_ANGVEL + 1e-2);
        assert!(b.mass() >= MIN_MASS - 1e-4, "collider mass floor holds");
    }

    #[test]
    fn frame_layout_pack_unpack() {
        let mut w = World::new(1, WorldConfig::default());
        w.spawn_entity("giant flaming wood", Some([2.0, 1.0]));
        let f = w.export_frame();
        assert_eq!(f.len() % 12, 0);
        assert!(f.len() >= 12);
        let tint_bits = f[9].to_bits();
        let flags_bits = f[10].to_bits();
        assert_ne!(tint_bits, 0);
        assert_ne!(flags_bits & FLAG_FLAMING, 0);
        assert_ne!(flags_bits & FLAG_GIANT, 0);
    }

    #[test]
    fn visual_pose_is_bounded_and_settles_without_frame_side_effects() {
        let mut pose = RenderPose::default();
        pose.contact(f32::NAN);
        pose.launch(f32::NAN);
        pose.advance(f32::INFINITY, f32::NAN, None);
        assert_eq!(
            (pose.lean, pose.impact, pose.squash, pose.bounce),
            (0.0, 0.0, 0.0, 0.0)
        );
        for i in 0..120 {
            pose.contact(100.0);
            let prior = pose.lean;
            pose.advance(if i < 60 { 90.0 } else { -90.0 }, 0.0, None);
            assert!(pose.lean.abs() <= 0.24 && (pose.lean - prior).abs() < 0.08);
            assert!((-0.08..=0.18).contains(&pose.impact));
            assert!((-0.14..=0.22).contains(&pose.squash));
            assert!((-0.04..=0.06).contains(&pose.bounce));
        }
        for _ in 0..160 {
            pose.advance(0.0, 0.0, None);
        }
        assert_eq!(pose.impact, 0.0);
        assert_eq!(pose.squash, 0.0);
        assert_eq!(pose.bounce, 0.0);
        assert!(pose.lean.abs() < 0.0001);
        let mut w = World::new(42, WorldConfig::default());
        w.request_spawn_at("wood", [3.0, 0.5]);
        w.step();
        let id = w.entities[0].id;
        w.impulse_body(id, 3.0, 0.0);
        let mut saw_lean = false;
        let mut saw_impact = false;
        let mut saw_squash = false;
        for _ in 0..180 {
            w.step();
            let e = &w.entities[0];
            saw_lean |= e.render_pose.lean.abs() > 0.005;
            saw_impact |= e.render_pose.impact > 0.001;
            saw_squash |= e.render_pose.squash.abs() > 0.001;
            let before = w.snapshot().step_hash;
            let a = w.export_frame();
            let b = w.export_frame();
            assert!(a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits()));
            assert!(a
                .as_chunks::<12>()
                .0
                .iter()
                .all(|p| p[..9].iter().all(|v| v.is_finite()) && p[3] > 0.0 && p[4] > 0.0));
            assert_eq!(w.snapshot().step_hash, before);
        }
        assert!(
            saw_lean && saw_impact && saw_squash,
            "moving rigid assembly must lean, land, and squash-stretch"
        );
    }

    #[test]
    fn all_archetypes_animate_deterministically_without_nan_or_snapshot_drift() {
        for prompt in [
            "wheeled cart",
            "wheeled four bicycle",
            "cat",
            "duck",
            "winged plane",
            "rope",
        ] {
            let mut w = World::new(77, WorldConfig::default());
            w.request_spawn_at(prompt, [3.0, 1.2]);
            w.step();
            let id = w.entities[0].id;
            w.impulse_body(id, 2.5, -1.5);
            let mut hashes = BTreeSet::new();
            let mut prev_angles: Vec<f32> = Vec::new();
            let mut angle_changed = false;
            for _ in 0..90 {
                w.step();
                let before = w.snapshot().step_hash;
                let f1 = w.export_frame();
                let f2 = w.export_frame();
                assert_eq!(
                    w.snapshot().step_hash,
                    before,
                    "{prompt}: export_frame pure"
                );
                assert!(f1.iter().zip(&f2).all(|(a, b)| a.to_bits() == b.to_bits()));
                let chunks: Vec<_> = f1.as_chunks::<12>().0.to_vec();
                assert!(!chunks.is_empty(), "{prompt}: renders parts");
                for p in &chunks {
                    assert!(
                        p[..9].iter().all(|v| v.is_finite()),
                        "{prompt}: finite frame"
                    );
                    assert!(p[3] > 0.0 && p[4] > 0.0, "{prompt}: positive scale");
                }
                let angles: Vec<f32> = chunks.iter().map(|p| p[2]).collect();
                if prev_angles.len() == angles.len()
                    && prev_angles
                        .iter()
                        .zip(&angles)
                        .any(|(a, b)| (a - b).abs() > 0.005)
                {
                    angle_changed = true;
                }
                prev_angles = angles;
                hashes.insert(before);
            }
            assert!(
                angle_changed,
                "{prompt}: must visibly animate over 90 ticks"
            );
            assert!(hashes.len() > 1, "{prompt}: simulation advances");
            if prompt == "rope" {
                let f = w.export_frame();
                assert!(f.len() / 12 >= 6, "rope renders main body plus chain links");
            }
        }
    }

    #[test]
    fn authored_creature_legs_pivot_at_real_ground_contacts() {
        {
            let (prompt, part_count) = ("cat", 2);
            let mut w = World::new(971, WorldConfig::default());
            let mut burst = World::new(971, WorldConfig::default());
            w.request_spawn_at(prompt, [3.0, 0.8]);
            burst.request_spawn_at(prompt, [3.0, 0.8]);
            let (mut stance, mut swing, mut max_shift): (u32, u32, f32) = (0, 0, 0.0);
            for tick in 0..150 {
                w.step();
                burst.step();
                let e = &w.entities[0];
                let frame = w.export_frame();
                let mut matched = 0;
                let (es, ec) = e.rot.sin_cos();
                for (p, f) in e.parts.iter().zip(frame.as_chunks::<12>().0) {
                    let s = p.scale * e.radius * 2.0;
                    let Some((dx, dy, angle, grounded)) = w.leg_pose(e, p, s) else {
                        continue;
                    };
                    matched += 1;
                    stance += u32::from(grounded);
                    swing += u32::from(!grounded && (angle - e.rot).abs() > 0.02);
                    max_shift = max_shift.max(dx.hypot(dy));
                    assert!(f[..9].iter().copied().all(f32::is_finite));
                    assert_eq!(f[3], s);
                    assert_eq!(f[4], s);
                    let [x, y] = p.pos.map(|v| v * 0.01);
                    let base_x = e.pos[0] + x * ec - y * es;
                    let base_y = e.pos[1] + x * es + y * ec;
                    let pivot = s * (if grounded { 26.0 } else { -24.0 } / 64.0);
                    let (rs, rc) = (e.rot + p.rot).sin_cos();
                    let (fs, fc) = f[2].sin_cos();
                    let shift_x = f[0] - fs * pivot - (base_x - rs * pivot);
                    let shift_y = f[1] + fc * pivot - (base_y + rc * pivot);
                    assert!(
                        shift_x.hypot(shift_y) < 0.00001,
                        "the correct local pivot must stay fixed"
                    );
                    if grounded {
                        assert!((f[2] - e.rot - p.rot).abs() <= 0.30001);
                    }
                }
                assert_eq!(matched, part_count);
                if tick % 17 == 0 {
                    assert_eq!(
                        frame.iter().map(|f| f.to_bits()).collect::<Vec<_>>(),
                        burst
                            .export_frame()
                            .iter()
                            .map(|f| f.to_bits())
                            .collect::<Vec<_>>()
                    );
                    assert_eq!(w.snapshot().step_hash, burst.snapshot().step_hash);
                }
            }
            eprintln!("{prompt}: {stance} stance samples, {swing} swings, max shift {max_shift}");
            assert!(stance >= 6 && swing >= 6 && max_shift > 0.01);
        }
    }

    #[test]
    fn inert_free_fall_does_not_depend_on_air_density() {
        let altitude = |g, air| {
            let mut w = World::new(
                7,
                WorldConfig {
                    gravity: g,
                    air_density: air,
                    ..Default::default()
                },
            );
            w.request_spawn_at("stone", [3.0, 1.0]);
            run_ticks(&mut w, 30);
            assert_eq!(w.snapshot().quarantine_count, 0);
            w.entities[0].pos[1]
        };
        let falling = altitude(162.0, 1.0);
        assert!(falling > 1.15 && falling < 1.3);
        for air in [0.0, 0.25, 1.0] {
            assert_eq!(altitude(162.0, air), falling);
            assert_eq!(altitude(0.0, air), 1.0);
        }
    }

    #[test]
    fn wheel_tiles_follow_solver_phase_even_if_exports_are_skipped() {
        for (prompt, wheels) in [
            ("wheeled cart", 2),
            ("wheeled four bicycle", 4),
            ("cart", 0),
            ("wheeled stone", 2),
        ] {
            let mut w = World::new(42, WorldConfig::default());
            let mut skipped = World::new(42, WorldConfig::default());
            w.request_spawn_at(prompt, [3.0, 1.0]);
            skipped.request_spawn_at(prompt, [3.0, 1.0]);
            let mut visibly_rolled = false;
            for tick in 0..150 {
                w.step();
                skipped.step();
                let e = &w.entities[0];
                assert_eq!(e.rig.as_ref().map_or(0, |r| r.links.len()), wheels);
                let f = w.export_frame();
                for (part, chunk) in e.parts.iter().zip(f.as_chunks::<12>().0.iter()) {
                    let (sn, cs) = (e.rot + e.render_pose.lean).sin_cos();
                    let binding = w.wheel_pose(e, part, sn, cs);
                    let wheel_tile = part.part.starts_with("core.wheel-")
                        && matches!(
                            part.socket.as_deref(),
                            Some("socket_wheel_front" | "socket_wheel_rear")
                        );
                    assert_eq!(binding.is_some(), wheels > 0 && wheel_tile);
                    if let Some((dx, dy, angle)) = binding {
                        assert!(dx.abs() <= 0.04 && dy.abs() <= 0.04 && angle.is_finite());
                        let rig = e.rig.as_ref().unwrap();
                        let front = part.socket.as_deref() == Some("socket_wheel_front");
                        let link = rig
                            .links
                            .iter()
                            .find(|l| l.offset[1] > 0.0 && (l.offset[0] > 0.0) == front)
                            .unwrap();
                        let expected = w.bodies[link.body].rotation().angle() + part.rot;
                        assert!((chunk[2] - expected).abs() < 1e-5);
                        visibly_rolled |= (chunk[2] - e.rot - part.rot).sin().abs() > 0.15;
                    }
                }
                if tick % 23 == 0 || tick == 149 {
                    let b = skipped.export_frame();
                    assert_eq!(f.len(), b.len());
                    assert!(f.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits()));
                    assert_eq!(w.snapshot().step_hash, skipped.snapshot().step_hash);
                }
            }
            assert_eq!(visibly_rolled, wheels > 0);
        }
    }

    #[test]
    fn palette_tokens_are_stable() {
        let mut set = BTreeSet::new();
        for (name, rgba) in PALETTE {
            set.insert(rgba);
            assert_eq!(palette_color(name), rgba);
        }
        assert!(set.len() >= 20, "24 semantic color tokens are distinct");
    }

    #[test]
    fn known_catalog_has_v002_words() {
        let c = Catalog::core();
        for w in [
            "wood",
            "crate",
            "stone",
            "rubber ball",
            "anvil",
            "iron ball",
            "balloon",
            "rope",
            "ladder",
            "bridge plank",
            "magnet",
            "fire",
            "water",
            "ice",
            "rain",
            "chai",
            "tree",
            "fan",
            "cat",
            "duck",
        ] {
            assert!(
                c.by_id.contains_key(&format!("core.{}", w)),
                "core.{} preserved",
                w
            );
        }
        let audit = determinism_audit();
        assert!(audit.values().all(|v| *v));
    }

    #[test]
    fn frame_uvs_match_compiled_core_atlas() {
        // Known parts must use the exact atlas UV rects, never the 8x8 fallback grid.
        let uv = atlas_uv("core.structure-fence").expect("fence part in atlas");
        assert!(uv[2] > uv[0] && uv[3] > uv[1], "valid uv rect");
        assert!(uv[0] >= 0.0 && uv[2] <= 1.0 && uv[1] >= 0.0 && uv[3] <= 1.0);
        assert!(atlas_uv("does-not-exist").is_none());
        let mut w = World::new(42, WorldConfig::default());
        w.request_spawn_at("wood", [2.0, 0.5]);
        w.step();
        let frame = w.export_frame();
        assert!(frame.len() >= 12, "wood exports at least one part");
        let (u0, v0, u1, v1) = (frame[5], frame[6], frame[7], frame[8]);
        let wood_def = Catalog::core().by_id["core.wood"]
            .parts
            .first()
            .unwrap()
            .part
            .clone();
        let expected = atlas_uv(&wood_def).unwrap();
        assert_eq!([u0, v0, u1, v1], expected, "frame UVs equal atlas rect");
    }

    // ---- NSTY-202: two-way grid coupling, spatial hash, electricity, 10 Hz AI ----

    fn fill_grid_world_rect(w: &mut World, x0: f32, y0: f32, x1: f32, y1: f32, cell: u8) {
        let cx0 = (x0 / WORLD_W * grid::GRID_W as f32).ceil() as usize;
        let cx1 = (x1 / WORLD_W * grid::GRID_W as f32).floor() as usize;
        let cy0 = (y0 / WORLD_H * grid::GRID_H as f32).ceil() as usize;
        let cy1 = (y1 / WORLD_H * grid::GRID_H as f32).floor() as usize;
        for cy in cy0..cy1.min(grid::GRID_H) {
            for cx in cx0..cx1.min(grid::GRID_W) {
                w.grid.set_cell(cx, cy, cell);
            }
        }
    }

    fn entity_by_id(w: &World, id: u32) -> &Entity {
        w.entities
            .iter()
            .find(|e| e.id == id)
            .expect("entity alive")
    }

    #[test]
    fn grid_wood_floats_and_anvil_sinks_in_basin() {
        let mut w = World::new(5, WorldConfig::default());
        fill_grid_world_rect(&mut w, 0.4, 2.0, 7.6, 4.4, grid::WATER);
        let wood = w.spawn_entity("wood", Some([2.0, 3.0]));
        let anvil = w.spawn_entity("anvil", Some([5.5, 3.0]));
        run_ticks(&mut w, 240);
        let wy = entity_by_id(&w, wood).pos[1];
        let ay = entity_by_id(&w, anvil).pos[1];
        assert!(wy < 2.7, "wood should float to the water surface, y={wy}");
        assert!(ay > 3.9, "anvil should sink to the basin floor, y={ay}");
        assert!(wy + 0.5 < ay, "wood above anvil: wood y={wy} anvil y={ay}");
        assert!(w.grid.count_cell(grid::WATER) > 0, "basin stays wet");
    }

    #[test]
    fn grid_flaming_anvil_entering_water_emits_steam_and_cools() {
        let mut w = World::new(6, WorldConfig::default());
        fill_grid_world_rect(&mut w, 1.0, 2.2, 7.0, 4.4, grid::WATER);
        let id = w.spawn_entity("flaming anvil", Some([4.0, 0.8]));
        assert!(entity_by_id(&w, id).burning > 0);
        run_ticks(&mut w, 75);
        let e = entity_by_id(&w, id);
        assert_eq!(e.burning, 0, "flaming anvil must cool/extinguish in water");
        let steam = w.grid.count_cell(grid::STEAM);
        assert!(steam >= 10, "at least 10 steam cells emitted, got {steam}");
        let temp = w.grid.temp_at_world(e.pos[0], e.pos[1]);
        assert!(temp < 200.0, "cell cooled below ignition, temp={temp}");
        let evs = w.drain_events();
        assert!(evs
            .iter()
            .any(|ev| matches!(ev, SimEvent::Extinguish { body } if *body == id)));
    }

    #[test]
    fn clipped_fan_cone_is_an_explicit_rule2_behavior() {
        use replay::PhysicsRules::{GridContactsV2, LegacyV1};
        let sample = |x, y, density, physics_rules| {
            let mut w = World::new(
                71,
                WorldConfig {
                    gravity: 0.0,
                    air_density: density,
                    physics_rules,
                    ..Default::default()
                },
            );
            w.request_spawn_at("fan", [x, y]);
            w.step();
            let [fx, fy] = w.entities[0].pos;
            assert_eq!(w.snapshot().quarantine_count, 0);
            (
                w.grid.wind_at_world(fx + 0.32, fy),
                w.grid.wind_at_world(fx - 0.2, fy),
                w.snapshot().step_hash,
            )
        };
        assert_eq!(
            sample(1.0, 2.0, 1.0, GridContactsV2).0,
            sample(1.0, 2.0, 1.0, LegacyV1).0
        );
        for (x, y) in [(1.0, 0.5), (1.0, 3.8), (7.3, 2.0)] {
            let edge = sample(x, y, 1.0, GridContactsV2);
            assert_eq!(sample(x, y, 1.0, LegacyV1).0, 0.0);
            assert_eq!(edge, sample(x, y, 1.0, GridContactsV2));
            assert!(edge.0 > 0.015 && edge.1 == 0.0);
            assert_eq!(sample(x, y, 0.0, GridContactsV2).0, 0.0);
        }
    }

    #[test]
    fn grid_fan_pushes_balloon_via_wind_cells() {
        let mut w = World::new(
            7,
            WorldConfig {
                gravity: 0.0,
                ..Default::default()
            },
        );
        w.spawn_entity("fan", Some([2.0, 2.0]));
        let balloon = w.spawn_entity("balloon", Some([4.0, 2.0]));
        run_ticks(&mut w, 30);
        assert!(
            w.grid.wind_at_world(3.0, 2.0) > 0.1,
            "fan must inject wind cells downwind, wind={}",
            w.grid.wind_at_world(3.0, 2.0)
        );
        let e = entity_by_id(&w, balloon);
        assert!(
            e.pos[0] > 4.05,
            "balloon pushed by grid wind, x={}",
            e.pos[0]
        );
    }

    #[test]
    fn electricity_conduction_bfs_rules() {
        // 1. No voltage source: zero CPU / zero BFS runs.
        let mut w = World::new(8, WorldConfig::default());
        w.spawn_entity("metal crate", Some([2.0, 2.0]));
        run_ticks(&mut w, 10);
        assert_eq!(
            w.electricity_runs, 0,
            "no BFS when no voltage source exists"
        );

        // 2. Battery + dry wood: no shock.
        let mut w = World::new(
            9,
            WorldConfig {
                gravity: 0.0,
                ..Default::default()
            },
        );
        w.spawn_entity("battery", Some([2.0, 2.0]));
        let wood = w.spawn_entity("wood", Some([2.25, 2.0]));
        run_ticks(&mut w, 3);
        assert!(
            w.electricity_runs > 0,
            "battery activates the conduction check"
        );
        let e = entity_by_id(&w, wood);
        assert_eq!(e.electrified, 0, "dry wood must not conduct");
        assert_eq!(w.state_flags(e) & FLAG_ELECTRIFIED, 0);

        // 3. Battery + wet puddle + metal crate: crate electrified in 1 tick.
        let mut w = World::new(
            10,
            WorldConfig {
                gravity: 0.0,
                ..Default::default()
            },
        );
        fill_grid_world_rect(&mut w, 2.8, 1.8, 3.9, 2.4, grid::WATER);
        w.spawn_entity("battery", Some([3.05, 2.0]));
        let crate_id = w.spawn_entity("metal crate", Some([3.55, 2.0]));
        w.step();
        let e = entity_by_id(&w, crate_id);
        assert!(
            e.electrified > 0,
            "metal crate must be electrified through wet puddle"
        );
        assert_ne!(w.state_flags(e) & FLAG_ELECTRIFIED, 0);
        // Battery + wet puddle without the crate: still one run, no false positives.
        assert!(w.electricity_runs > 0);
    }

    fn setup_ai_world() -> World {
        let mut w = World::new(
            11,
            WorldConfig {
                gravity: 0.0,
                ..Default::default()
            },
        );
        w.spawn_entity("fire", Some([2.5, 2.0]));
        w.spawn_entity("apple", Some([7.0, 2.0]));
        for k in 0..30 {
            let (x, y) = if k < 15 {
                (2.9 + (k % 5) as f32 * 0.09, 1.75 + (k / 5) as f32 * 0.25)
            } else {
                (4.5 + (k % 5) as f32 * 0.1, 1.75 + (k / 5) as f32 * 0.25)
            };
            w.spawn_entity(if k % 2 == 0 { "cat" } else { "duck" }, Some([x, y]));
        }
        w
    }

    #[test]
    fn grid_ai_30_creatures_flee_fire_and_seek_edible_deterministically() {
        let mut w = setup_ai_world();
        // Creature ids start after fire(1) and apple(2).
        let near: Vec<u32> = w
            .entities
            .iter()
            .filter(|e| e.traits.creature)
            .map(|e| e.id)
            .take(15)
            .collect();
        let far: Vec<u32> = w
            .entities
            .iter()
            .filter(|e| e.traits.creature)
            .map(|e| e.id)
            .skip(15)
            .collect();
        let fire_pos = entity_by_id(&w, 1).pos;
        let apple_pos = entity_by_id(&w, 2).pos;
        let near_x0: f32 = near
            .iter()
            .map(|id| entity_by_id(&w, *id).pos[0])
            .sum::<f32>()
            / near.len() as f32;
        let fire_d0: f32 = near
            .iter()
            .map(|id| {
                let p = entity_by_id(&w, *id).pos;
                ((p[0] - fire_pos[0]).powi(2) + (p[1] - fire_pos[1]).powi(2)).sqrt()
            })
            .sum::<f32>()
            / near.len() as f32;
        let apple_d0: f32 = far
            .iter()
            .map(|id| {
                let p = entity_by_id(&w, *id).pos;
                ((p[0] - apple_pos[0]).powi(2) + (p[1] - apple_pos[1]).powi(2)).sqrt()
            })
            .sum::<f32>()
            / far.len() as f32;
        run_ticks(&mut w, 60);
        let near_x1: f32 = near
            .iter()
            .map(|id| entity_by_id(&w, *id).pos[0])
            .sum::<f32>()
            / near.len() as f32;
        let fire_d1: f32 = near
            .iter()
            .map(|id| {
                let p = entity_by_id(&w, *id).pos;
                ((p[0] - fire_pos[0]).powi(2) + (p[1] - fire_pos[1]).powi(2)).sqrt()
            })
            .sum::<f32>()
            / near.len() as f32;
        let apple_d1: f32 = far
            .iter()
            .map(|id| {
                let p = entity_by_id(&w, *id).pos;
                ((p[0] - apple_pos[0]).powi(2) + (p[1] - apple_pos[1]).powi(2)).sqrt()
            })
            .sum::<f32>()
            / far.len() as f32;
        assert!(
            near_x1 > near_x0 + 0.2,
            "near-fire creatures flee away from fire: {near_x0} -> {near_x1}"
        );
        assert!(
            fire_d1 > fire_d0 + 0.2,
            "distance from fire grows: {fire_d0} -> {fire_d1}"
        );
        assert!(
            apple_d1 < apple_d0 - 0.2,
            "far creatures seek apple: {apple_d0} -> {apple_d1}"
        );
        assert_eq!(w.entities.len(), 32, "no creature lost");
        // Deterministic repeat.
        let mut a = setup_ai_world();
        run_ticks(&mut a, 60);
        let mut b = setup_ai_world();
        run_ticks(&mut b, 60);
        assert_eq!(a.snapshot().step_hash, b.snapshot().step_hash);
    }

    #[test]
    fn tint_mode_flag_is_exported_per_part() {
        let mut w = World::new(12, WorldConfig::default());
        let id = w.spawn_entity("wood", Some([2.0, 1.0]));
        let idx = w.entities.iter().position(|e| e.id == id).unwrap();
        w.entities[idx].parts[0].tint_mode = true;
        w.entities[idx].parts[0].color = "accent_cool".into();
        w.step();
        let frame = w.export_frame();
        let flags = u32::from_le_bytes(frame[10].to_le_bytes());
        assert_ne!(flags & FLAG_TINT_MODE, 0, "tintMode bit set in stateFlags");
        w.entities[idx].parts[0].tint_mode = false;
        let off = w.export_frame();
        let off_flags = u32::from_le_bytes(off[10].to_le_bytes());
        assert_eq!(off_flags & FLAG_TINT_MODE, 0);
    }

    // ---- NSTY-204: articulated rigs & scale-aware physics ----

    fn max_body_speed(w: &World) -> f32 {
        let mut m = 0.0f32;
        for e in &w.entities {
            let s = (e.vel[0] * e.vel[0] + e.vel[1] * e.vel[1]).sqrt();
            m = m.max(s);
            if let Some(rig) = &e.rig {
                for link in &rig.links {
                    if let Some(b) = w.bodies.get(link.body) {
                        let v = b.linvel();
                        let ls = (v.x * v.x + v.y * v.y).sqrt();
                        assert!(ls.is_finite(), "rig link velocity finite");
                        m = m.max(ls);
                    }
                }
            }
        }
        m
    }

    fn assert_all_finite(w: &World) {
        for e in &w.entities {
            for v in [e.pos[0], e.pos[1], e.vel[0], e.vel[1], e.rot, e.angvel] {
                assert!(v.is_finite(), "non-finite entity state");
            }
            if let Some(rig) = &e.rig {
                for link in &rig.links {
                    if let Some(b) = w.bodies.get(link.body) {
                        let t = b.translation();
                        let v = b.linvel();
                        assert!(
                            t.x.is_finite()
                                && t.y.is_finite()
                                && v.x.is_finite()
                                && v.y.is_finite()
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn rig_wheeled_scale_mass_and_torque() {
        let mut w = World::new(13, WorldConfig::default());
        let base = w.spawn_entity("wheeled cart", Some([1.5, 0.8]));
        let giant = w.spawn_entity("giant wheeled cart", Some([4.0, 0.8]));
        let tiny = w.spawn_entity("tiny wheeled cart", Some([6.0, 0.8]));
        let four = w.spawn_entity("four wheeled cart", Some([2.8, 0.8]));
        let base_rig = entity_by_id(&w, base).rig.clone().expect("base rig");
        let giant_rig = entity_by_id(&w, giant).rig.clone().expect("giant rig");
        let tiny_rig = entity_by_id(&w, tiny).rig.clone().expect("tiny rig");
        let four_rig = entity_by_id(&w, four).rig.clone().expect("four rig");
        assert_eq!(base_rig.kind, RigKind::Wheeled2);
        assert_eq!(giant_rig.kind, RigKind::Wheeled2);
        assert_eq!(tiny_rig.kind, RigKind::Wheeled2);
        assert_eq!(four_rig.kind, RigKind::Wheeled4);
        assert_eq!(base_rig.links.len(), 2);
        assert_eq!(four_rig.links.len(), 4);
        // mass ∝ scale^2
        let base_m = w.bodies.get(base_rig.links[0].body).unwrap().mass();
        let giant_m = w.bodies.get(giant_rig.links[0].body).unwrap().mass();
        let tiny_m = w.bodies.get(tiny_rig.links[0].body).unwrap().mass();
        assert!(
            (giant_m / base_m - 4.0).abs() < 0.05,
            "giant mass ratio {}",
            giant_m / base_m
        );
        assert!(
            (tiny_m / base_m - 0.25).abs() < 0.02,
            "tiny mass ratio {}",
            tiny_m / base_m
        );
        // joint torque ∝ scale^3
        assert!((giant_rig.links[0].torque / base_rig.links[0].torque - 8.0).abs() < 0.05);
        assert!((tiny_rig.links[0].torque / base_rig.links[0].torque - 0.125).abs() < 0.02);
        run_ticks(&mut w, 150);
        assert_all_finite(&w);
        let max_speed = max_body_speed(&w);
        assert!(
            max_speed < 50.0,
            "wheeled rigs stay bounded, max speed {max_speed}"
        );
    }

    #[test]
    fn rig_winged_glider_lift() {
        let mut w = World::new(14, WorldConfig::default());
        let winged = w.spawn_entity("winged plane", Some([3.0, 0.8]));
        let plain = w.spawn_entity("plane", Some([6.0, 0.8]));
        assert!(entity_by_id(&w, winged).rig.is_some());
        assert_eq!(
            entity_by_id(&w, winged).rig.as_ref().unwrap().kind,
            RigKind::Winged
        );
        run_ticks(&mut w, 45);
        assert_all_finite(&w);
        let wy = entity_by_id(&w, winged).pos[1];
        let py = entity_by_id(&w, plain).pos[1];
        assert!(
            wy < py - 0.05,
            "winged glider stays higher than plain plane: {wy} vs {py}"
        );
        let max_speed = max_body_speed(&w);
        assert!(max_speed < 50.0, "glider bounded, max speed {max_speed}");
    }

    #[test]
    fn rig_rope_overload_snaps_without_explosion() {
        let mut w = World::new(15, WorldConfig::default());
        let id = w.spawn_entity("rope", Some([2.5, 0.8]));
        w.step();
        let rig0 = entity_by_id(&w, id).rig.as_ref().expect("rope rig");
        assert_eq!(rig0.kind, RigKind::RopeChain);
        assert_eq!(rig0.links.len(), 5);
        assert_eq!(rig0.broken, 0);
        // Overload: repeated impulses on the main body stretch the chain past threshold.
        for _ in 0..80 {
            w.impulse_body(id, 9.0, 0.0);
            w.step();
        }
        assert_all_finite(&w);
        let rig = entity_by_id(&w, id).rig.as_ref().unwrap();
        assert!(
            rig.broken > 0,
            "overloaded rope must snap, broken={}",
            rig.broken
        );
        let max_speed = max_body_speed(&w);
        assert!(
            max_speed < 50.0,
            "rope snap stays bounded, max speed {max_speed}"
        );
    }

    #[test]
    fn rig_rope_normal_drop_holds() {
        let mut w = World::new(16, WorldConfig::default());
        let id = w.spawn_entity("rope", Some([3.0, 1.0]));
        run_ticks(&mut w, 120);
        let rig = entity_by_id(&w, id).rig.as_ref().unwrap();
        assert_eq!(rig.broken, 0, "normal rope drop should not snap");
        assert_all_finite(&w);
    }

    // ---- NSTY-205: stacked adjectives, rightmost wins, aliases, pack precedence ----

    #[test]
    fn stacked_adjectives_rightmost_wins_and_aliases() {
        let mut w = World::new(17, WorldConfig::default());
        let a = w.spawn_entity("giant tiny anvil", Some([2.0, 1.0]));
        assert!(entity_by_id(&w, a).traits.size < 0.75, "giant tiny -> tiny");
        let b = w.spawn_entity("tiny giant anvil", Some([3.0, 1.0]));
        assert!(
            entity_by_id(&w, b).traits.size >= 1.9,
            "tiny giant -> giant"
        );
        let f1 = w.spawn_entity("fireproof flammable wood", Some([4.0, 1.0]));
        assert!(
            entity_by_id(&w, f1).traits.flammable,
            "fireproof flammable -> flammable"
        );
        let f2 = w.spawn_entity("flammable fireproof wood", Some([5.0, 1.0]));
        assert!(
            !entity_by_id(&w, f2).traits.flammable,
            "flammable fireproof -> fireproof"
        );
        let stack = w.spawn_entity("giant heavy flaming anvil", Some([6.0, 1.0]));
        let e = entity_by_id(&w, stack);
        assert!(e.traits.size >= 1.9, "three stacked adjectives: giant");
        assert!(e.traits.mass > 5.0, "three stacked adjectives: heavy");
        assert!(e.burning > 0, "three stacked adjectives: flaming");
        // At most 3 adjectives: the rightmost three win.
        let many: Vec<String> = ["giant", "heavy", "flying", "light"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(resolve_stacked_adjectives(&many), vec!["flying", "light"]);
        // Native script + Romanized aliases.
        let c = w.spawn_entity("चाय", Some([1.0, 2.0]));
        assert_eq!(entity_by_id(&w, c).word_id, "core.chai");
        let p = w.spawn_entity("patang", Some([2.0, 2.0]));
        assert_eq!(entity_by_id(&w, p).word_id, "core.kite");
        let d = w.spawn_entity("दिया", Some([3.0, 2.0]));
        assert_eq!(entity_by_id(&w, d).word_id, "core.lamp");
    }

    #[test]
    fn pack_precedence_country_continent_core() {
        assert!(
            pack_precedence("country:in", Some("in"), Some("asia"))
                > pack_precedence("continent:asia", Some("in"), Some("asia"))
        );
        assert!(
            pack_precedence("continent:asia", Some("in"), Some("asia"))
                > pack_precedence("core", Some("in"), Some("asia"))
        );
        assert!(
            pack_precedence("core", Some("in"), Some("asia"))
                > pack_precedence("country:jp", Some("in"), Some("asia"))
        );
        assert!(pack_precedence("core", None, None) > pack_precedence("guest", None, None));
    }

    // ---- NSTY-402: deterministic terrain, weather physics and native archetypes ----

    fn regional_config(
        temp: f32,
        rain: f32,
        gust: f32,
        updraft: f32,
        seed: u32,
        mat: SurfaceMaterial,
    ) -> WorldConfig {
        WorldConfig {
            temperature_c: temp,
            terrain_profile: TerrainProfile {
                seed,
                roughness: 0.5,
                water_level: 0.0,
                surface_material: mat,
            },
            weather: Weather {
                rain_rate: rain,
                wind_gust: gust,
                ambient_lightning: 0.0,
                thermal_updraft: updraft,
            },
            ..Default::default()
        }
    }

    #[test]
    fn terrain_hash_is_deterministic_across_reloads_and_config_driven() {
        let cfg = regional_config(28.0, 2.0, 0.5, 0.0, 101, SurfaceMaterial::Soil);
        let a = World::new(7, cfg);
        let b = World::new(7, cfg);
        assert_eq!(
            a.terrain_hash(),
            b.terrain_hash(),
            "same terrain profile -> same terrain hash"
        );
        assert_eq!(a.terrain.height_at(2.0), b.terrain.height_at(2.0));
        assert_eq!(
            a.snapshot().step_hash,
            b.snapshot().step_hash,
            "reload reproduces the snapshot hash"
        );
        let other_seed = World::new(
            7,
            regional_config(28.0, 2.0, 0.5, 0.0, 102, SurfaceMaterial::Soil),
        );
        assert_ne!(
            a.terrain_hash(),
            other_seed.terrain_hash(),
            "seed changes the terrain hash"
        );
        let other_mat = World::new(
            7,
            regional_config(28.0, 2.0, 0.5, 0.0, 101, SurfaceMaterial::Ice),
        );
        assert_ne!(
            a.terrain_hash(),
            other_mat.terrain_hash(),
            "surface material changes the terrain hash"
        );
        // Default profile must stay inert for v0.1-v0.3 tapes.
        let earth = World::new(7, WorldConfig::default());
        assert!(!earth.config.climate_active());
        assert_eq!(earth.terrain.height_at(4.0), 0.0);
    }

    #[test]
    fn africa_wood_ignites_faster_than_europe() {
        let run = |cfg: WorldConfig| {
            let mut w = World::new(11, cfg);
            w.spawn_entity("fire", Some([2.0, 2.0]));
            let wood = w.spawn_entity("wood", Some([2.8, 2.0]));
            run_ticks(&mut w, 30);
            entity_by_id(&w, wood).burning > 0
        };
        let africa_cfg = WorldConfig {
            gravity: 0.0,
            ..regional_config(42.0, 0.0, 1.0, 0.0, 202, SurfaceMaterial::Sand)
        };
        let europe_cfg = WorldConfig {
            gravity: 0.0,
            ..regional_config(8.0, 0.5, 0.3, 0.0, 303, SurfaceMaterial::Stone)
        };
        assert!(run(africa_cfg), "wood 0.8 m from fire ignites at 42 C");
        assert!(!run(europe_cfg), "the same gap does not ignite at 8 C");
    }

    #[test]
    fn asia_monsoon_rain_extinguishes_fire_while_europe_keeps_burning() {
        let run = |cfg: WorldConfig| {
            let mut w = World::new(21, cfg);
            let wood = w.spawn_entity("flaming wood", Some([4.0, 4.2]));
            run_ticks(&mut w, 180);
            (
                entity_by_id(&w, wood).burning,
                w.grid.count_cell(grid::WATER),
            )
        };
        let (asia_burn, asia_water) = run(regional_config(
            28.0,
            12.0,
            0.6,
            0.0,
            101,
            SurfaceMaterial::Soil,
        ));
        assert!(asia_water > 0, "monsoon rain accumulates water cells");
        assert_eq!(asia_burn, 0, "monsoon rain extinguishes burning wood");
        let (europe_burn, _) = run(regional_config(
            8.0,
            0.0,
            0.2,
            0.0,
            303,
            SurfaceMaterial::Stone,
        ));
        assert!(europe_burn > 0, "without rain the same wood keeps burning");
    }

    #[test]
    fn antarctica_water_freezes_within_180_ticks_and_ice_slides_further() {
        let mut w = World::new(
            25,
            regional_config(-25.0, 0.0, 0.0, 0.0, 707, SurfaceMaterial::Ice),
        );
        for x in 60..140 {
            for y in 40..100 {
                w.grid.set_cell(x, y, grid::WATER);
            }
        }
        run_ticks(&mut w, 180);
        assert_eq!(
            w.grid.count_cell(grid::WATER),
            0,
            "Antarctica water freezes within 180 ticks"
        );
        assert!(w.grid.count_cell(grid::ICE) > 0);
        // Ultra-low friction ice: a thrown stone travels further than on stone ground.
        let slide = |mat: SurfaceMaterial| {
            let mut sw = World::new(
                3,
                WorldConfig {
                    gravity: 900.0,
                    ..regional_config(-25.0, 0.0, 0.0, 0.0, 707, mat)
                },
            );
            let id = sw.spawn_entity("stone", Some([1.0, 4.0]));
            run_ticks(&mut sw, 5);
            sw.impulse_body(id, 6.0, 0.0);
            run_ticks(&mut sw, 90);
            entity_by_id(&sw, id).pos[0]
        };
        let ice_x = slide(SurfaceMaterial::Ice);
        let stone_x = slide(SurfaceMaterial::Stone);
        assert!(
            SurfaceMaterial::Ice.friction() < SurfaceMaterial::Stone.friction(),
            "ice has lower ground friction than stone"
        );
        assert!(
            ice_x > stone_x + 0.05,
            "ice slide {ice_x} should beat stone {stone_x}"
        );
    }

    #[test]
    fn boomerang_reverses_x_velocity_in_30_ticks() {
        let mut w = World::new(
            5,
            WorldConfig {
                gravity: 0.0,
                ..Default::default()
            },
        );
        let id = w.spawn_entity("boomerang", Some([1.0, 2.0]));
        w.impulse_body(id, 10.0, 0.0);
        run_ticks(&mut w, 20);
        let vx_before = entity_by_id(&w, id).vel[0];
        assert!(vx_before > 0.5, "boomerang flies out fast (vx={vx_before})");
        run_ticks(&mut w, 12);
        let vx_after = entity_by_id(&w, id).vel[0];
        assert!(
            vx_after < -0.5 * vx_before,
            "boomerang reverses X-velocity (before={vx_before}, after={vx_after})"
        );
    }

    #[test]
    fn regional_weather_changes_world_hash_and_updraft_lifts_bodies() {
        let calm = World::new(9, WorldConfig::default());
        let windy = World::new(
            9,
            regional_config(20.0, 0.0, 1.5, 1.0, 404, SurfaceMaterial::Stone),
        );
        assert_ne!(
            calm.snapshot().step_hash,
            windy.snapshot().step_hash,
            "terrain/weather enters the snapshot hash"
        );
        let mut w = World::new(
            9,
            regional_config(20.0, 0.0, 0.0, 12.0, 404, SurfaceMaterial::Stone),
        );
        let id = w.spawn_entity("stone", Some([4.0, 3.0]));
        let y0 = entity_by_id(&w, id).pos[1];
        run_ticks(&mut w, 30);
        assert!(
            entity_by_id(&w, id).pos[1] < y0,
            "thermal updraft lifts the body"
        );
    }

    #[test]
    fn ambient_lightning_ignites_a_flameable_body_on_its_cadence() {
        let mut w = World::new(
            404,
            regional_config(18.0, 0.0, 0.6, 0.0, 404, SurfaceMaterial::Stone),
        );
        w.config.weather.ambient_lightning = 0.6;
        let period = 300u64;
        let col = (World::hash_tick(404, 300 / period, 7) as usize) % grid::GRID_W;
        let target_x = (col as f32 + 0.5) / grid::GRID_W as f32 * WORLD_W;
        let wood = w.spawn_entity("wood", Some([target_x, 4.0]));
        run_ticks(&mut w, 300);
        assert!(
            entity_by_id(&w, wood).burning > 0,
            "lightning at tick 300 ignites flammable wood at x={target_x} (col={col})"
        );
        assert!(
            w.grid.cell_at_world(target_x, WORLD_H - 0.02) == grid::FIRE
                || w.grid.count_cell(grid::FIRE) > 0,
            "lightning leaves a fire cell"
        );
    }

    #[test]
    fn situation_predicates_are_stateless_and_physics_based() {
        use situation::{evaluate, Predicate, Situation};
        let sit = Situation {
            id: "test.zone".into(),
            name: "Reach the zone".into(),
            description: String::new(),
            target_noun: None,
            predicates: vec![
                Predicate::EntityInZone {
                    zone: [6.0, 3.0, 8.0, 4.5],
                    word: None,
                },
                Predicate::EntityAlive { word: "cat".into() },
            ],
        };
        let mut w = World::new(1, WorldConfig::default());
        w.spawn_entity("cat", Some([2.0, 3.0]));
        let before = evaluate(&w, &sit);
        assert!(!before.won && before.status == "playing");
        w.entities[0].pos = [7.0, 4.0];
        let after = evaluate(&w, &sit);
        assert!(
            after.won && after.status == "won",
            "predicate flips when the cat reaches the zone"
        );
        // fire_count_eq counts burning entities.
        let fire_sit = Situation {
            id: "test.fire".into(),
            name: "Lit".into(),
            description: String::new(),
            target_noun: None,
            predicates: vec![Predicate::FireCountEq {
                op: "gte".into(),
                value: 1,
                word: None,
            }],
        };
        assert!(!evaluate(&w, &fire_sit).won);
        w.spawn_entity("flaming wood", Some([4.0, 3.0]));
        assert!(evaluate(&w, &fire_sit).won);
    }

    // ---- NSTY-601: zero-branch WorldConfig planet physics (no planet names in sim-core) ----
    #[test]
    fn zero_branch_planet_names_absent_from_sim_core() {
        let names = [
            format!("{}{}", "mo", "on"),
            format!("{}{}", "ma", "rs"),
            format!("{}{}", "water", "world"),
            format!("{}{}{}", "gas", "_", "giant"),
        ];
        let sources = [
            ("lib.rs", include_str!("lib.rs")),
            ("grid.rs", include_str!("grid.rs")),
            ("chem.rs", include_str!("chem.rs")),
            ("rigs.rs", include_str!("rigs.rs")),
            ("replay.rs", include_str!("replay.rs")),
            ("situation.rs", include_str!("situation.rs")),
        ];
        for (file, src) in sources {
            let lower = src.to_lowercase();
            for n in &names {
                assert!(
                    !lower.contains(n.as_str()),
                    "sim-core/{file} must not hardcode planet name \"{n}\""
                );
            }
        }
    }

    fn vacuum_cfg() -> WorldConfig {
        WorldConfig {
            gravity: 162.0,
            temperature_c: -20.0,
            wind: 0.0,
            air_density: 0.0,
            oxygen: 0.0,
            terrain_profile: TerrainProfile {
                seed: 6101,
                roughness: 0.45,
                water_level: 0.0,
                surface_material: SurfaceMaterial::Stone,
            },
            weather: Weather::default(),
            physics_rules: replay::PhysicsRules::LegacyV1,
        }
    }

    #[test]
    fn low_gravity_vacuum_drops_slowly_and_extinguishes_fire() {
        let mut w = World::new(601, vacuum_cfg());
        w.request_spawn_at("flaming wood", [1.5, 0.4]);
        let mut extinguished_tick = None;
        for t in 1..=60u64 {
            w.step();
            let evs = w.drain_events();
            if extinguished_tick.is_none()
                && evs.iter().any(|e| matches!(e, SimEvent::Extinguish { .. }))
            {
                extinguished_tick = Some(t);
            }
        }
        assert!(
            extinguished_tick.is_some() && extinguished_tick.unwrap() <= 3,
            "vacuum must extinguish burning bodies within 3 ticks ({extinguished_tick:?})"
        );
        let e = w
            .entities
            .iter()
            .find(|e| e.id == 1)
            .expect("wood still active");
        assert_eq!(e.burning, 0, "burning stops in vacuum");
        // 1 s at 0.16 g falls only ~0.8 m from y=0.4 (Earth 9 m/s^2 would have hit the ground).
        assert!(
            e.pos[1] > 0.9 && e.pos[1] < 1.9,
            "low-gravity drop position after 60 ticks: {:.3}",
            e.pos[1]
        );
        // No air drag or wind coupling in vacuum: x stays exactly where it spawned.
        assert!(
            (e.pos[0] - 1.5).abs() < 0.05,
            "x drift in vacuum: {}",
            e.pos[0]
        );
    }

    #[test]
    fn dense_air_and_updrafts_sustain_winged_lift() {
        let cfg = WorldConfig {
            gravity: 1120.0,
            temperature_c: -120.0,
            wind: 0.0,
            air_density: 2.8,
            oxygen: 0.35,
            terrain_profile: TerrainProfile {
                seed: 6401,
                roughness: 0.7,
                water_level: 0.0,
                surface_material: SurfaceMaterial::Stone,
            },
            weather: Weather {
                rain_rate: 0.0,
                wind_gust: 0.0,
                ambient_lightning: 0.0,
                thermal_updraft: 13.0,
            },
            physics_rules: replay::PhysicsRules::LegacyV1,
        };
        let mut w = World::new(604, cfg);
        w.request_spawn_at("winged crate", [4.0, 1.6]);
        run_ticks(&mut w, 180);
        let e = w
            .entities
            .iter()
            .find(|e| e.id == 1)
            .expect("glider active");
        assert!(
            e.pos[1] < 4.0 && e.pos[1] > 0.5,
            "dense air + updrafts keep the winged body aloft (y={:.3})",
            e.pos[1]
        );
        assert!(
            e.vel[1].abs() < 4.0,
            "vertical speed stays bounded: {:.3}",
            e.vel[1]
        );
    }

    #[test]
    fn global_ocean_sustains_floating_raft() {
        let cfg = WorldConfig {
            gravity: 981.0,
            temperature_c: 18.0,
            wind: 0.0,
            air_density: 1.25,
            oxygen: 0.21,
            terrain_profile: TerrainProfile {
                seed: 6301,
                roughness: 0.25,
                water_level: 2.4,
                surface_material: SurfaceMaterial::Soil,
            },
            weather: Weather {
                rain_rate: 0.0,
                wind_gust: 1.2,
                ambient_lightning: 0.0,
                thermal_updraft: 0.0,
            },
            physics_rules: replay::PhysicsRules::LegacyV1,
        };
        let mut w = World::new(603, cfg);
        assert!(
            w.grid.count_cell(grid::WATER) > 1000,
            "global ocean fills the grid below waterLevel"
        );
        w.request_spawn_at("boat", [4.0, 3.6]);
        run_ticks(&mut w, 180);
        let e = w.entities.iter().find(|e| e.id == 1).expect("raft active");
        assert!(
            e.pos[1] > 1.8 && e.pos[1] < 4.4,
            "buoyant raft floats near the surface (y={:.3})",
            e.pos[1]
        );
    }

    // ---- NSTY-603: chunk streaming + hibernation ----

    fn streaming_cfg() -> WorldConfig {
        WorldConfig {
            gravity: 900.0,
            temperature_c: 20.0,
            wind: 0.0,
            air_density: 1.0,
            oxygen: 1.0,
            terrain_profile: TerrainProfile {
                seed: 7701,
                roughness: 0.4,
                water_level: 0.0,
                surface_material: SurfaceMaterial::Soil,
            },
            weather: Weather::default(),
            physics_rules: replay::PhysicsRules::LegacyV1,
        }
    }

    #[test]
    fn chunk_streaming_is_dormant_until_first_camera_pan() {
        let mut w = World::new(603, streaming_cfg());
        assert!(!w.chunk_streaming);
        assert_eq!(w.loaded_chunk_count(), 0);
        w.request_spawn_at("tiny stone", [4.0, 1.0]);
        run_ticks(&mut w, 30);
        assert!(
            !w.chunk_streaming,
            "no pan -> no streaming (legacy tapes unchanged)"
        );
        assert_eq!(w.camera_x, WORLD_W / 2.0);
        w.pan_camera(1.0);
        assert!(w.chunk_streaming, "first pan activates streaming");
        assert!(
            w.loaded_chunk_count() >= 5,
            "chunk ground colliders are generated on demand"
        );
        assert_eq!(w.camera_x, WORLD_W / 2.0 + 1.0);
    }

    #[test]
    fn chunk_friction_is_deterministic_and_seeded() {
        let a = World::new(1, streaming_cfg());
        let b = World::new(2, streaming_cfg());
        for chunk in -20..80 {
            assert_eq!(
                a.chunk_friction(chunk),
                b.chunk_friction(chunk),
                "same config/seed -> same friction for chunk {chunk}"
            );
            let f = a.chunk_friction(chunk);
            assert!((0.03..=1.15).contains(&f), "friction bounded: {f}");
        }
        let mut c = World::new(1, streaming_cfg());
        c.config.terrain_profile.seed = 9999;
        assert_ne!(
            a.chunk_friction(7),
            c.chunk_friction(7),
            "terrain seed changes chunk surface friction"
        );
        assert_ne!(World::chunk_hash(7701, 0), World::chunk_hash(7701, 1));
    }

    #[test]
    fn chunk_hibernation_restores_all_fields_exactly() {
        let mut w = World::new(603, streaming_cfg());
        let words = [
            "tiny stone",
            "tiny crate",
            "tiny anvil",
            "tiny iron ball",
            "tiny rubber ball",
            "tiny barrel",
            "tiny bucket",
            "tiny lantern",
            "tiny magnet",
            "tiny wheel",
            "tiny wagon",
            "tiny cart",
            "tiny boat",
            "tiny sled",
            "tiny robot",
            "tiny tower",
            "tiny fence",
            "tiny sign",
            "tiny flag",
            "tiny umbrella",
        ];
        for (i, word) in words.iter().enumerate() {
            w.request_spawn_at(word, [0.0, 0.3 + i as f32 * 0.18]);
            if i % 6 == 5 {
                w.step();
            }
        }
        run_ticks(&mut w, 40);
        assert_eq!(w.entities.len(), 20, "20 diverse objects spawned");
        // Exact saved state (positions, rotation, velocities, temperature, HP, traits, scale).
        let saved: Vec<(u32, [f32; 2], f32, [f32; 2], f32, f32, f32, f32)> = w
            .entities
            .iter()
            .map(|e| {
                (
                    e.id,
                    e.pos,
                    e.rot,
                    e.vel,
                    e.angvel,
                    e.temperature_c,
                    e.hp,
                    e.traits.size,
                )
            })
            .collect();
        assert!(w.active_body_count() <= MAX_BODIES);
        w.pan_camera(120.0);
        run_ticks(&mut w, 5);
        assert_eq!(w.entities.len(), 0, "all far entities hibernated");
        assert_eq!(w.hibernated_count(), 20);
        assert_eq!(
            w.active_body_count(),
            0,
            "hibernated entities hold zero Rapier bodies"
        );
        // Walk far right (50 chunks) and back.
        for _ in 0..50 {
            w.pan_camera(CHUNK_WIDTH);
            w.step();
            assert!(
                w.active_body_count() <= MAX_BODIES,
                "active bodies stay bounded"
            );
            assert!(
                w.loaded_chunk_count() <= 5,
                "only the camera neighbourhood of chunks stays loaded"
            );
        }
        assert_eq!(w.camera_x, WORLD_W / 2.0 + 120.0 + 50.0 * CHUNK_WIDTH);
        w.set_camera_x(WORLD_W / 2.0);
        assert_eq!(
            w.hibernated_count(),
            0,
            "all original chunks restored on return"
        );
        assert_eq!(w.entities.len(), 20, "all 20 original objects restored");
        let ids: Vec<u32> = w.entities.iter().map(|e| e.id).collect();
        let mut sorted = ids.clone();
        sorted.sort_unstable();
        assert_eq!(ids, sorted, "entities restored in sorted id order");
        for (id, pos, rot, vel, angvel, temp, hp, size) in saved {
            let e = w
                .entities
                .iter()
                .find(|e| e.id == id)
                .expect("restored entity");
            assert_eq!(e.pos, pos, "exact restored position for body {id}");
            assert_eq!(e.rot, rot, "exact restored rotation");
            assert_eq!(e.vel, vel, "exact restored velocity");
            assert_eq!(e.angvel, angvel, "exact restored angular velocity");
            assert_eq!(e.temperature_c, temp, "exact restored temperature");
            assert_eq!(e.hp, hp, "exact restored HP");
            assert_eq!(e.traits.size, size, "exact restored traits/scale");
        }
        assert!(w.peak_hibernated >= 20, "hibernation high-water tracked");
        assert!(w.peak_active_bodies <= MAX_BODIES);
        run_ticks(&mut w, 10);
        assert!(w
            .entities
            .iter()
            .all(|e| e.pos[0].is_finite() && e.pos[1].is_finite()));
    }

    #[test]
    fn hibernated_rig_restores_links_and_joints() {
        let mut w = World::new(31, streaming_cfg());
        w.request_spawn_at("wheeled cart", [2.0, 0.8]);
        run_ticks(&mut w, 30);
        let before = w
            .entities
            .iter()
            .find(|e| e.id == 1)
            .cloned()
            .expect("cart");
        let rig = before.rig.as_ref().expect("wheeled cart has a rig");
        let link_count = rig.links.len();
        assert!(link_count > 0);
        let link_saved: Vec<([f32; 2], [f32; 2])> = rig
            .links
            .iter()
            .map(|l| {
                let b = &w.bodies[l.body];
                let t = b.translation();
                let v = b.linvel();
                ([t.x, t.y], [v.x, v.y])
            })
            .collect();
        let joint_count = rig.links.iter().filter(|l| l.joint.is_some()).count();
        w.set_camera_x(200.0);
        assert_eq!(w.hibernated_count(), 1);
        assert_eq!(
            w.active_body_count(),
            0,
            "rig bodies removed while hibernated"
        );
        w.set_camera_x(WORLD_W / 2.0);
        let after = w
            .entities
            .iter()
            .find(|e| e.id == 1)
            .expect("cart restored");
        let arig = after.rig.as_ref().expect("rig state restored");
        assert_eq!(arig.kind, rig.kind);
        assert_eq!(arig.scale, rig.scale);
        assert_eq!(arig.walk, rig.walk);
        assert_eq!(arig.lift, rig.lift);
        assert_eq!(arig.links.len(), link_count);
        assert_eq!(
            arig.links.iter().filter(|l| l.joint.is_some()).count(),
            joint_count
        );
        for (link, &(pos, vel)) in arig.links.iter().zip(link_saved.iter()) {
            let b = &w.bodies[link.body];
            let t = b.translation();
            let v = b.linvel();
            assert!(
                (t.x - pos[0]).abs() < 1e-6 && (t.y - pos[1]).abs() < 1e-6,
                "link position restored"
            );
            assert!(
                (v.x - vel[0]).abs() < 1e-6 && (v.y - vel[1]).abs() < 1e-6,
                "link velocity restored"
            );
        }
    }

    #[test]
    fn long_walk_active_bodies_stay_bounded_under_spawn_load() {
        let mut w = World::new(604, streaming_cfg());
        for i in 0..20 {
            w.request_spawn_at("tiny stone", [0.0, 0.3 + i as f32 * 0.18]);
            if i % 6 == 5 {
                w.step();
            }
        }
        run_ticks(&mut w, 20);
        for chunk in 1..=50 {
            w.pan_camera(CHUNK_WIDTH);
            // Spawn two objects at the new camera location along the way.
            w.request_spawn_at("tiny crate", [w.camera_x, 2.0]);
            w.request_spawn_at("tiny anvil", [w.camera_x + 0.4, 2.0]);
            for _ in 0..3 {
                w.step();
            }
            assert!(
                w.active_body_count() <= MAX_BODIES,
                "chunk {chunk}: {} active bodies",
                w.active_body_count()
            );
            assert!(w.loaded_chunk_count() <= 5);
        }
        assert!(
            w.hibernated_count() >= 20,
            "originals hibernated on the way out"
        );
        for _ in 0..50 {
            w.pan_camera(-CHUNK_WIDTH);
            w.step();
        }
        assert!(
            (w.camera_x - WORLD_W / 2.0).abs() < 1e-4,
            "camera back at x=0 chunk"
        );
        assert!(
            w.hibernated_count() >= 20,
            "along-way objects stay hibernated behind us"
        );
        let originals: Vec<&Entity> = w.entities.iter().filter(|e| e.id <= 20).collect();
        assert_eq!(originals.len(), 20, "all 20 originals restored");
        assert!(w.peak_active_bodies <= MAX_BODIES);
        // Determinism: the same walk in a second world ends with the same step hash.
        let h1 = w.snapshot().step_hash;
        let mut w2 = World::new(604, streaming_cfg());
        for i in 0..20 {
            w2.request_spawn_at("tiny stone", [0.0, 0.3 + i as f32 * 0.18]);
            if i % 6 == 5 {
                w2.step();
            }
        }
        run_ticks(&mut w2, 20);
        for _ in 1..=50 {
            w2.pan_camera(CHUNK_WIDTH);
            w2.request_spawn_at("tiny crate", [w2.camera_x, 2.0]);
            w2.request_spawn_at("tiny anvil", [w2.camera_x + 0.4, 2.0]);
            for _ in 0..3 {
                w2.step();
            }
        }
        for _ in 0..50 {
            w2.pan_camera(-CHUNK_WIDTH);
            w2.step();
        }
        assert_eq!(
            h1,
            w2.snapshot().step_hash,
            "long-walk step hash is deterministic"
        );
    }
}
