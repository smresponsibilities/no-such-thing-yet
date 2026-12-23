//! NSTY-204: JSON-driven articulated multi-body rig templates.
//!
//! Templates and qualifier keywords live in `packs/core/rigs.json` (compiled in at
//! build time via `include_str!`). No runtime file I/O, no hash maps.

use serde::Deserialize;
use std::collections::BTreeMap;
use std::sync::OnceLock;

#[derive(Clone, Debug, Deserialize)]
pub struct RigFile {
    #[serde(default)]
    pub qualifiers: BTreeMap<String, String>,
    #[serde(default)]
    pub templates: BTreeMap<String, RigTemplate>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RigTemplate {
    #[serde(default)]
    pub links: Vec<RigLinkDef>,
    #[serde(default)]
    pub joints: Vec<RigJointDef>,
    #[serde(default)]
    pub upright: bool,
    #[serde(default)]
    pub walk: f32,
    #[serde(default)]
    pub lift: f32,
    #[serde(default)]
    pub break_stretch: f32,
    #[serde(default)]
    pub break_force: f32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RigLinkDef {
    pub id: String,
    pub kind: String,
    pub offset: [f32; 2],
    pub radius: f32,
    #[serde(default)]
    pub density: f32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RigJointDef {
    pub link: String,
    pub kind: String,
    pub anchor: [f32; 2],
    #[serde(default)]
    pub motor: f32,
}

pub fn rig_file() -> &'static RigFile {
    static FILE: OnceLock<RigFile> = OnceLock::new();
    FILE.get_or_init(|| {
        serde_json::from_str(include_str!("../../../packs/core/rigs.json"))
            .expect("valid packs/core/rigs.json")
    })
}

/// Wing lift is proportional to `airDensity * speed^2` (times the template coefficient).
pub fn lift_force(air_density: f32, speed: f32, coeff: f32) -> f32 {
    coeff * air_density * speed * speed
}

/// Scale rules for articulated rigs: mass ∝ scale^2, joint torque ∝ scale^3.
pub fn scaled_mass(base_mass: f32, scale: f32) -> f32 {
    base_mass * scale * scale
}

pub fn scaled_torque(base_torque: f32, scale: f32) -> f32 {
    base_torque * scale * scale * scale
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rigs_json_parses_all_required_templates() {
        let f = rig_file();
        for name in [
            "wheeled_2",
            "wheeled_4",
            "biped",
            "quadruped",
            "winged",
            "rope_chain",
        ] {
            let t = f
                .templates
                .get(name)
                .unwrap_or_else(|| panic!("missing {name}"));
            assert!(!t.links.is_empty(), "{name} has links");
            assert!(!t.joints.is_empty(), "{name} has joints");
        }
        assert_eq!(f.templates["wheeled_4"].links.len(), 4);
        assert_eq!(f.templates["rope_chain"].links.len(), 5);
        assert!(f.templates["winged"].lift > 0.0);
        assert!(f.templates["rope_chain"].break_force > 0.0);
    }

    #[test]
    fn lift_is_quadratic_in_speed_and_linear_in_air_density() {
        let a = lift_force(1.0, 2.0, 2.4);
        let b = lift_force(1.0, 1.0, 2.4);
        assert!((a / b - 4.0).abs() < 1e-6);
        let c = lift_force(0.5, 2.0, 2.4);
        assert!((a / c - 2.0).abs() < 1e-6);
    }
}
