//! NSTY-602: Phrase-Seeded Infinite World Forger (Rust mirror of `src/world/forger.ts`).
//! Pure integer hashing + clamping. Same phrase -> same WorldConfig on every platform.
use crate::{SurfaceMaterial, TerrainProfile, Weather, WorldConfig};
use serde::{Deserialize, Serialize};

pub const FORGE_KEYWORDS: [&str; 15] = [
    "frozen", "icy", "volcanic", "burning", "low-g", "heavy", "vacuum", "stormy", "windy",
    "monsoon", "ocean", "swamp", "desert", "canyon", "metallic",
];

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ForgedWorld {
    pub phrase: String,
    pub normalized_phrase: String,
    pub world_id: String,
    pub keywords: Vec<String>,
    pub config: WorldConfig,
    pub sky_token: String,
    pub surface_token: String,
}

fn fnv1a32(text: &[u8]) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    for &b in text {
        h ^= b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    h
}

fn fmix32(x: u32) -> u32 {
    let mut x = x;
    x ^= x >> 16;
    x = x.wrapping_mul(0x85eb_ca6b);
    x ^= x >> 13;
    x = x.wrapping_mul(0xc2b2_ae35);
    x ^= x >> 16;
    x
}

fn stream(h: u32, salt: u32) -> u32 {
    fmix32(h ^ salt)
}

fn has_token(padded: &str, token: &str) -> bool {
    let needle = format!(" {token} ");
    padded.contains(&needle)
}

fn clamp(v: i64, lo: i64, hi: i64) -> i64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// Normalize to lowercase ASCII alphanumerics + single spaces, fallback "earth".
pub fn normalize_phrase(phrase: &str) -> String {
    let mut out = String::new();
    let mut space = false;
    for &b in phrase.as_bytes() {
        let c = if b.is_ascii_uppercase() { b + 32 } else { b };
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            out.push(c as char);
            space = false;
        } else if !space && !out.is_empty() {
            out.push(' ');
            space = true;
        }
    }
    while out.ends_with(' ') {
        out.pop();
    }
    if out.is_empty() {
        "earth".to_string()
    } else {
        out
    }
}

pub fn forge_phrase(phrase: &str) -> ForgedWorld {
    let normalized = normalize_phrase(phrase);
    let padded = format!(" {normalized} ");
    let h = fnv1a32(normalized.as_bytes());

    let has = |kw: &str| {
        if kw == "low-g" {
            has_token(&padded, "low g")
        } else {
            has_token(&padded, kw)
        }
    };
    let keywords: Vec<String> = FORGE_KEYWORDS
        .iter()
        .filter(|kw| has(kw))
        .map(|kw| kw.to_string())
        .collect();
    let frozen = has("frozen");
    let icy = has("icy");
    let volcanic = has("volcanic");
    let burning = has("burning");
    let low_g = has("low-g");
    let heavy = has("heavy");
    let vacuum = has("vacuum");
    let stormy = has("stormy");
    let windy = has("windy");
    let monsoon = has("monsoon");
    let ocean = has("ocean");
    let swamp = has("swamp");
    let desert = has("desert");
    let canyon = has("canyon");
    let metallic = has("metallic");

    // Gravity (engine units, 100 = 1 m/s^2).
    let mut gravity = 80 + (stream(h, 0x9e37_79b9) % 600) as i64;
    if low_g {
        gravity /= 4;
    }
    if heavy {
        gravity *= 3;
    }
    if volcanic || burning {
        gravity = gravity * 5 / 4;
    }
    gravity = clamp(gravity, 49, 2450);

    // Temperature (C).
    let t_stream = stream(h, 0x85eb_ca6b);
    let mut temperature_c = -20 + (t_stream % 61) as i64;
    if frozen {
        temperature_c = -100 + (t_stream % 71) as i64;
    } else if icy {
        temperature_c = -50 + (t_stream % 41) as i64;
    }
    if volcanic {
        temperature_c = 60 + (t_stream % 141) as i64;
    }
    if burning {
        temperature_c = 180 + (t_stream % 221) as i64;
    }
    temperature_c = clamp(temperature_c, -100, 400);

    // Oxygen (hundredths, 0..35).
    let o_stream = stream(h, 0xc2b2_ae35);
    let mut o2 = 15 + (o_stream % 12) as i64;
    if vacuum {
        o2 = 0;
    }
    if volcanic {
        o2 = o2 * 6 / 10;
    }
    if burning {
        o2 = o2 * 8 / 10;
    }
    if ocean {
        o2 += 4;
    }
    if swamp {
        o2 += 5;
    }
    if frozen {
        o2 -= 3;
    }
    o2 = clamp(o2, 0, 35);

    // Air density (hundredths, 0..300).
    let a_stream = stream(h, 0x27d4_eb2f);
    let mut air = 70 + (a_stream % 60) as i64;
    if vacuum {
        air = 0;
    }
    if heavy {
        air = air * 3 / 2;
    }
    if stormy {
        air = air * 14 / 10;
    }
    if windy {
        air = air * 12 / 10;
    }
    if ocean {
        air = air * 115 / 100;
    }
    if swamp {
        air = air * 12 / 10;
    }
    if desert {
        air = air * 7 / 10;
    }
    if frozen || icy {
        air = air * 11 / 10;
    }
    if volcanic {
        air = air * 9 / 10;
    }
    air = clamp(air, 0, 300);

    // Wind (engine units: 100 = 1 m/s; 0..1500).
    let w_stream = stream(h, 0x1656_67b1);
    let mut wind_level = (w_stream % 31) as i64;
    if vacuum {
        wind_level = 0;
    } else {
        if stormy {
            wind_level = wind_level.max(90 + (w_stream % 31) as i64);
        }
        if windy {
            wind_level = wind_level.max(60 + (w_stream % 31) as i64);
        }
        if monsoon {
            wind_level = wind_level.max(70 + (w_stream % 31) as i64);
        }
    }
    wind_level = clamp(wind_level, 0, 150);
    let wind = wind_level * 10;

    // Weather.
    let g_stream = stream(h, 0x0123_4567);
    let mut gust_tenths = (g_stream % 51) as i64;
    if vacuum {
        gust_tenths = 0;
    }
    if stormy && !vacuum {
        gust_tenths = gust_tenths.max(60 + (g_stream % 61) as i64);
    }
    if windy && !vacuum {
        gust_tenths = gust_tenths.max(40 + (g_stream % 41) as i64);
    }
    if monsoon && !vacuum {
        gust_tenths = gust_tenths.max(50 + (g_stream % 41) as i64);
    }
    gust_tenths = clamp(gust_tenths, 0, 150);

    let r_stream = stream(h, 0x0765_4321);
    let mut rain_tenths = 0i64;
    if monsoon && !vacuum {
        rain_tenths = 60 + (r_stream % 41) as i64;
    } else if ocean || swamp {
        rain_tenths = 20 + (r_stream % 21) as i64;
    } else if frozen || icy {
        rain_tenths = 10 + (r_stream % 11) as i64;
    } else if !desert && !volcanic && !burning && !vacuum && !canyon {
        rain_tenths = ((r_stream % 2) * 2) as i64;
    }
    rain_tenths = clamp(rain_tenths, 0, 10);

    let l_stream = stream(h, 0x1a2b_3c4d);
    let lightning_hundredths = if stormy && !vacuum {
        60 + (l_stream % 41) as i64
    } else {
        0
    };

    let u_stream = stream(h, 0x5eed_5eed);
    let mut updraft_tenths = 0i64;
    if burning || volcanic {
        updraft_tenths = 40 + (u_stream % 41) as i64;
    } else if stormy && !vacuum {
        updraft_tenths = 20 + (u_stream % 41) as i64;
    }
    updraft_tenths = clamp(updraft_tenths, 0, 150);

    // Terrain profile.
    let seed_val = 1000 + stream(h, 0xd3a2_646c) % 99000;
    let roughness = (10 + stream(h, 0xfd70_46c5) % 71) as f32 / 100.0;
    let water_stream = stream(h, 0xb55a_4f09);
    let mut water_tenths = (water_stream % 6) as i64;
    if ocean {
        water_tenths = 22 + (water_stream % 7) as i64;
    } else if swamp {
        water_tenths = 6 + (water_stream % 5) as i64;
    } else if monsoon {
        water_tenths = water_tenths.max(4 + (water_stream % 4) as i64);
    } else if desert || canyon || volcanic || burning || vacuum {
        water_tenths = 0;
    } else if frozen || icy {
        water_tenths = water_tenths.min(3);
    }
    water_tenths = clamp(water_tenths, 0, 30);

    let material = if vacuum || canyon || volcanic || burning || metallic {
        SurfaceMaterial::Stone
    } else if frozen || icy {
        SurfaceMaterial::Ice
    } else if desert {
        SurfaceMaterial::Sand
    } else if ocean || swamp || monsoon {
        SurfaceMaterial::Soil
    } else {
        match stream(h, 0xc010_0a11) % 3 {
            0 => SurfaceMaterial::Soil,
            1 => SurfaceMaterial::Sand,
            _ => SurfaceMaterial::Stone,
        }
    };

    // Visual palette tokens.
    let sky_choice = stream(h, 0x0a11_ce01) % 3;
    let mut sky_token = ["accent_cool", "snow_white", "metal_light"][sky_choice as usize];
    if volcanic || burning {
        sky_token = "flame_outer";
    } else if stormy {
        sky_token = "shadow_purple";
    } else if frozen || icy {
        sky_token = "snow_white";
    } else if vacuum {
        sky_token = "rubber_dark";
    }

    let surf_choice = stream(h, 0x0501_face) % 3;
    let mut surface_token = ["stone_gray", "organic_tan", "fur_primary"][surf_choice as usize];
    if frozen || icy {
        surface_token = "snow_white";
    } else if ocean || monsoon || swamp {
        surface_token = "water_primary";
    } else if desert {
        surface_token = "organic_tan";
    } else if canyon || volcanic || burning || metallic || vacuum {
        surface_token = "stone_gray";
    }

    let config = WorldConfig {
        gravity: gravity as f32,
        temperature_c: temperature_c as f32,
        wind: wind as f32,
        air_density: air as f32 / 100.0,
        oxygen: o2 as f32 / 100.0,
        terrain_profile: TerrainProfile {
            seed: seed_val,
            roughness,
            water_level: water_tenths as f32 / 10.0,
            surface_material: material,
        },
        weather: Weather {
            rain_rate: rain_tenths as f32 / 10.0,
            wind_gust: gust_tenths as f32 / 10.0,
            ambient_lightning: lightning_hundredths as f32 / 100.0,
            thermal_updraft: updraft_tenths as f32 / 10.0,
        },
        physics_rules: crate::replay::PhysicsRules::default(),
    };
    let world_id = format!("world:forged:{h:08x}");
    ForgedWorld {
        phrase: phrase.to_string(),
        normalized_phrase: normalized,
        world_id,
        keywords,
        config,
        sky_token: sky_token.to_string(),
        surface_token: surface_token.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn phrase_is_deterministic_and_bounded() {
        let a = forge_phrase("frozen metallic swamp");
        let b = forge_phrase("  Frozen   METALLIC swamp! ");
        assert_eq!(a.normalized_phrase, b.normalized_phrase);
        assert_eq!(a.world_id, b.world_id, "normalization + hash deterministic");
        assert_eq!(a.config, b.config);
        assert_eq!(a.keywords, b.keywords);
        assert_eq!(a.sky_token, b.sky_token);
        assert_eq!(a.surface_token, b.surface_token);
        assert!(a.keywords.contains(&"frozen".to_string()));
        assert!(a.keywords.contains(&"metallic".to_string()));
        assert!(a.keywords.contains(&"swamp".to_string()));
        let c = a.config;
        assert!(c.gravity >= 49.0 && c.gravity <= 2450.0);
        assert!(c.temperature_c >= -100.0 && c.temperature_c <= 400.0);
        assert!(c.oxygen >= 0.0 && c.oxygen <= 0.35);
        assert!(c.air_density >= 0.0 && c.air_density <= 3.0);
        assert!(c.wind >= 0.0 && c.wind <= 1500.0);
        assert!(c.terrain_profile.roughness >= 0.0 && c.terrain_profile.roughness <= 0.8);
        assert!(c.terrain_profile.water_level >= 0.0 && c.terrain_profile.water_level <= 3.0);
        assert!(c.terrain_profile.seed >= 1000 && c.terrain_profile.seed <= 99999);
        assert!(c.weather.rain_rate >= 0.0 && c.weather.rain_rate <= 1.0);
        assert!(c.weather.wind_gust >= 0.0 && c.weather.wind_gust <= 15.0);
        assert!(c.weather.ambient_lightning >= 0.0 && c.weather.ambient_lightning <= 1.0);
        assert!(c.weather.thermal_updraft >= 0.0 && c.weather.thermal_updraft <= 15.0);
    }

    #[test]
    fn empty_phrase_falls_back_to_earth() {
        let w = forge_phrase("   !!! ");
        assert_eq!(w.normalized_phrase, "earth");
        assert_eq!(w.world_id, forge_phrase("earth").world_id);
    }

    #[test]
    fn keyword_examples_are_physical() {
        let low = forge_phrase("low-g monsoon canyon");
        assert!(
            low.config.gravity <= 200.0,
            "low-g gravity is light: {}",
            low.config.gravity
        );
        assert!(low.keywords.iter().any(|k| k == "low-g"));
        assert!(low.keywords.iter().any(|k| k == "monsoon"));
        assert!(low.keywords.iter().any(|k| k == "canyon"));
        let vac = forge_phrase("volcanic vacuum desert");
        assert_eq!(vac.config.oxygen, 0.0);
        assert_eq!(vac.config.air_density, 0.0);
        assert_eq!(vac.config.wind, 0.0);
        assert!(vac.config.temperature_c >= 60.0);
        let heavy = forge_phrase("heavy frozen ocean");
        assert!(heavy.config.gravity >= 4.0 * 80.0 / 2.0);
        assert!(heavy.config.temperature_c <= -30.0);
        assert!(heavy.config.terrain_profile.water_level >= 2.2);
        assert_eq!(
            heavy.config.terrain_profile.surface_material,
            SurfaceMaterial::Ice
        );
    }

    #[test]
    fn shared_vectors_match_rust_forger_exactly() {
        let raw = include_str!("../../../cases/forger_vectors.json");
        let doc: Value = serde_json::from_str(raw).expect("forger vectors JSON");
        let vectors = doc["vectors"].as_array().expect("vectors array");
        assert_eq!(vectors.len(), 500, "500 shared golden vectors");
        for v in vectors {
            let phrase = v["phrase"].as_str().unwrap();
            let got = forge_phrase(phrase);
            assert_eq!(
                got.world_id,
                v["worldId"].as_str().unwrap(),
                "worldId for {phrase:?}"
            );
            let want = &v["config"];
            let g = &got.config;
            assert_eq!(
                g.gravity,
                want["gravity"].as_f64().unwrap() as f32,
                "gravity {phrase:?}"
            );
            assert_eq!(
                g.temperature_c,
                want["temperatureC"].as_f64().unwrap() as f32,
                "temp {phrase:?}"
            );
            assert_eq!(
                g.wind,
                want["wind"].as_f64().unwrap() as f32,
                "wind {phrase:?}"
            );
            assert_eq!(
                g.air_density,
                want["airDensity"].as_f64().unwrap() as f32,
                "air {phrase:?}"
            );
            assert_eq!(
                g.oxygen,
                want["oxygen"].as_f64().unwrap() as f32,
                "o2 {phrase:?}"
            );
            let tp = &g.terrain_profile;
            assert_eq!(
                tp.seed,
                want["terrainProfile"]["seed"].as_u64().unwrap() as u32,
                "seed {phrase:?}"
            );
            assert_eq!(
                tp.roughness,
                want["terrainProfile"]["roughness"].as_f64().unwrap() as f32,
                "rough {phrase:?}"
            );
            assert_eq!(
                tp.water_level,
                want["terrainProfile"]["waterLevel"].as_f64().unwrap() as f32,
                "water {phrase:?}"
            );
            assert_eq!(
                tp.surface_material.as_str(),
                want["terrainProfile"]["surfaceMaterial"].as_str().unwrap(),
                "material {phrase:?}"
            );
            let wx = &g.weather;
            assert_eq!(
                wx.rain_rate,
                want["weather"]["rainRate"].as_f64().unwrap() as f32,
                "rain {phrase:?}"
            );
            assert_eq!(
                wx.wind_gust,
                want["weather"]["windGust"].as_f64().unwrap() as f32,
                "gust {phrase:?}"
            );
            assert_eq!(
                wx.ambient_lightning,
                want["weather"]["ambientLightning"].as_f64().unwrap() as f32,
                "light {phrase:?}"
            );
            assert_eq!(
                wx.thermal_updraft,
                want["weather"]["thermalUpdraft"].as_f64().unwrap() as f32,
                "updraft {phrase:?}"
            );
            assert_eq!(
                got.sky_token,
                v["skyToken"].as_str().unwrap(),
                "sky {phrase:?}"
            );
            assert_eq!(
                got.surface_token,
                v["surfaceToken"].as_str().unwrap(),
                "surface {phrase:?}"
            );
            let kw: Vec<String> = v["keywords"]
                .as_array()
                .unwrap()
                .iter()
                .map(|k| k.as_str().unwrap().to_string())
                .collect();
            assert_eq!(got.keywords, kw, "keywords {phrase:?}");
        }
    }

    #[test]
    fn forged_config_terrain_hash_is_stable() {
        use crate::World;
        let cfg = forge_phrase("low-g monsoon canyon").config;
        let a = World::new(7, cfg);
        let b = World::new(7, cfg);
        assert_eq!(a.terrain_hash(), b.terrain_hash());
    }
}
