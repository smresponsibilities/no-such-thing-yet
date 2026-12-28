//! NSTY-502: deterministic replay codec that mirrors `src/replay/codec.ts`.
//!
//! Wire format (varint = unsigned LEB128, string = varint byte length + UTF-8 bytes):
//!   varint(replay_version) [u8(physics_rules) for format 2] string(rapier_version) string(world_id) varint(seed) varint(total_ticks)
//!   varint(input_count) then per input: varint(delta_tick), varint(action: 1=spawn, 2=clear), string(payload)
//!
//! The TypeScript side wraps these bytes in URL-safe base64url for `#r=...` share links.
use serde::{Deserialize, Serialize};

pub const MAX_REPLAY_BYTES: usize = 2048;
pub const MAX_REPLAY_INPUTS: usize = 512;
pub const MAX_REPLAY_STRING_BYTES: usize = 256;
pub const MAX_REPLAY_TICKS: u32 = 10_000_000;
pub const EXPLICIT_RULES_FORMAT: u32 = 2;

/// A simulation choice, independent of the binary envelope or the Rapier dependency.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "u8", into = "u8")]
pub enum PhysicsRules {
    #[default]
    LegacyV1,
    GridContactsV2,
}

impl TryFrom<u8> for PhysicsRules {
    type Error = &'static str;
    fn try_from(value: u8) -> Result<Self, Self::Error> {
        match value {
            1 => Ok(Self::LegacyV1),
            2 => Ok(Self::GridContactsV2),
            _ => Err("unsupported physics rules"),
        }
    }
}

impl From<PhysicsRules> for u8 {
    fn from(rules: PhysicsRules) -> Self {
        match rules {
            PhysicsRules::LegacyV1 => 1,
            PhysicsRules::GridContactsV2 => 2,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayInput {
    pub delta_tick: u32,
    pub action_type: String,
    pub payload: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Replay {
    pub replay_version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub physics_rules: Option<PhysicsRules>,
    pub rapier_version: String,
    pub world_id: String,
    pub seed: u64,
    pub total_ticks: u32,
    pub inputs: Vec<ReplayInput>,
}

fn push_varint(out: &mut Vec<u8>, mut value: u64) {
    while value >= 0x80 {
        out.push(((value & 0x7f) as u8) | 0x80);
        value >>= 7;
    }
    out.push(value as u8);
}

fn push_string(out: &mut Vec<u8>, value: &str) {
    let bytes = value.as_bytes();
    push_varint(out, bytes.len() as u64);
    out.extend_from_slice(bytes);
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn read_varint(&mut self) -> Result<u64, String> {
        let mut value: u64 = 0;
        let mut shift = 0u32;
        for _ in 0..10 {
            if self.pos >= self.bytes.len() {
                return Err("malformed replay: truncated varint".into());
            }
            let b = self.bytes[self.pos];
            self.pos += 1;
            if shift >= 64 || ((b & 0x7f) as u64).checked_shl(shift).is_none() {
                return Err("malformed replay: varint overflow".into());
            }
            value |= ((b & 0x7f) as u64) << shift;
            if b & 0x80 == 0 {
                return Ok(value);
            }
            shift += 7;
        }
        Err("malformed replay: varint too long".into())
    }

    fn read_string(&mut self) -> Result<String, String> {
        let len = self.read_varint()? as usize;
        if len > MAX_REPLAY_STRING_BYTES {
            return Err("malformed replay: string too long".into());
        }
        if self.pos + len > self.bytes.len() {
            return Err("malformed replay: truncated string".into());
        }
        let slice = &self.bytes[self.pos..self.pos + len];
        self.pos += len;
        std::str::from_utf8(slice)
            .map(|s| s.to_string())
            .map_err(|_| "malformed replay: invalid utf-8".into())
    }
}

fn action_code(action_type: &str) -> Result<u64, String> {
    match action_type {
        "spawn" => Ok(1),
        "clear" => Ok(2),
        other => Err(format!("malformed replay: unknown action {other}")),
    }
}

fn action_name(code: u64) -> Result<&'static str, String> {
    match code {
        1 => Ok("spawn"),
        2 => Ok("clear"),
        _ => Err("malformed replay: bad action type".into()),
    }
}

fn valid_world_id(world_id: &str) -> bool {
    if world_id == "core" {
        return true;
    }
    let Some(rest) = world_id.strip_prefix("earth/") else {
        return false;
    };
    let parts: Vec<&str> = rest.split('/').collect();
    let continent_ok =
        |c: &str| !c.is_empty() && c.bytes().all(|b| b.is_ascii_lowercase() || b == b'_');
    match parts.as_slice() {
        [continent] => continent_ok(continent),
        [continent, iso2] => {
            continent_ok(continent)
                && iso2.len() == 2
                && iso2.bytes().all(|b| b.is_ascii_lowercase())
        }
        _ => false,
    }
}

/// Encode a replay to canonical bytes (must match `encodeReplayBytes` in `src/replay/codec.ts`).
pub fn encode_replay(replay: &Replay) -> Result<Vec<u8>, String> {
    if !matches!(
        replay.replay_version,
        0 | crate::REPLAY_VERSION | EXPLICIT_RULES_FORMAT
    ) {
        return Err("unsupported replay format".into());
    }
    if replay.rapier_version.is_empty()
        || replay.world_id.is_empty()
        || !valid_world_id(&replay.world_id)
        || replay.seed > u32::MAX as u64
        || replay.total_ticks > MAX_REPLAY_TICKS
        || replay.inputs.len() > MAX_REPLAY_INPUTS
    {
        return Err("malformed replay: invalid header".into());
    }
    let mut out = Vec::new();
    push_varint(&mut out, replay.replay_version as u64);
    if replay.replay_version == EXPLICIT_RULES_FORMAT {
        out.push(replay.physics_rules.ok_or("missing physics rules")?.into());
    } else if replay
        .physics_rules
        .is_some_and(|v| v != PhysicsRules::LegacyV1)
    {
        return Err("legacy replay format cannot express new physics rules".into());
    }
    push_string(&mut out, &replay.rapier_version);
    push_string(&mut out, &replay.world_id);
    push_varint(&mut out, replay.seed);
    push_varint(&mut out, replay.total_ticks as u64);
    push_varint(&mut out, replay.inputs.len() as u64);
    let mut tick_sum: u64 = 0;
    for input in &replay.inputs {
        if input.delta_tick > MAX_REPLAY_TICKS {
            return Err("malformed replay: bad input tick".into());
        }
        let code = action_code(&input.action_type)?;
        if input.action_type == "spawn"
            && (input.payload.trim().is_empty() || input.payload.chars().count() > 200)
        {
            return Err("malformed replay: bad spawn payload".into());
        }
        if input.action_type == "clear" && !input.payload.is_empty() {
            return Err("malformed replay: clear payload must be empty".into());
        }
        tick_sum += input.delta_tick as u64;
        if tick_sum > replay.total_ticks as u64 {
            return Err("malformed replay: inputs exceed total ticks".into());
        }
        push_varint(&mut out, input.delta_tick as u64);
        push_varint(&mut out, code);
        push_string(&mut out, &input.payload);
    }
    if out.len() > MAX_REPLAY_BYTES {
        return Err("malformed replay: payload too large".into());
    }
    Ok(out)
}

/// Decode + strictly validate canonical replay bytes. Never panics.
pub fn decode_replay(bytes: &[u8]) -> Result<Replay, String> {
    if bytes.is_empty() {
        return Err("malformed replay: empty payload".into());
    }
    if bytes.len() > MAX_REPLAY_BYTES {
        return Err(format!(
            "malformed replay: payload too large ({} bytes)",
            bytes.len()
        ));
    }
    // Known envelope versions have one canonical unsigned LEB128 byte.
    let version = bytes[0] as u32;
    let mut r = Reader { bytes, pos: 1 };
    if !matches!(version, 0 | crate::REPLAY_VERSION | EXPLICIT_RULES_FORMAT) {
        return Err("unsupported replay format".into());
    }
    let physics_rules = if version == EXPLICIT_RULES_FORMAT {
        let raw = *bytes.get(r.pos).ok_or("missing physics rules")?;
        r.pos += 1;
        Some(PhysicsRules::try_from(raw)?)
    } else {
        None
    };
    let rapier_version = r.read_string()?;
    if rapier_version.is_empty() {
        return Err("malformed replay: bad rapier version".into());
    }
    let world_id = r.read_string()?;
    if world_id.is_empty() {
        return Err("malformed replay: bad world id".into());
    }
    if !valid_world_id(&world_id) {
        return Err("malformed replay: unknown world id".into());
    }
    let seed = r.read_varint()?;
    if seed > u32::MAX as u64 {
        return Err("malformed replay: bad seed".into());
    }
    let total_ticks = r.read_varint()?;
    if total_ticks > MAX_REPLAY_TICKS as u64 {
        return Err("malformed replay: bad tick count".into());
    }
    let count = r.read_varint()? as usize;
    if count > MAX_REPLAY_INPUTS {
        return Err("malformed replay: too many inputs".into());
    }
    let mut inputs = Vec::with_capacity(count);
    let mut tick_sum: u64 = 0;
    for _ in 0..count {
        let delta_tick = r.read_varint()?;
        if delta_tick > MAX_REPLAY_TICKS as u64 {
            return Err("malformed replay: bad input tick".into());
        }
        let action = action_name(r.read_varint()?)?;
        let payload = r.read_string()?;
        if action == "spawn" && (payload.trim().is_empty() || payload.chars().count() > 200) {
            return Err("malformed replay: bad spawn payload".into());
        }
        if action == "clear" && !payload.is_empty() {
            return Err("malformed replay: clear payload must be empty".into());
        }
        tick_sum += delta_tick;
        if tick_sum > total_ticks {
            return Err("malformed replay: inputs exceed total ticks".into());
        }
        inputs.push(ReplayInput {
            delta_tick: delta_tick as u32,
            action_type: action.to_string(),
            payload,
        });
    }
    if r.pos != bytes.len() {
        return Err("malformed replay: trailing bytes".into());
    }
    Ok(Replay {
        replay_version: version,
        physics_rules,
        rapier_version,
        world_id,
        seed,
        total_ticks: total_ticks as u32,
        inputs,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn golden() -> Replay {
        Replay {
            replay_version: 1,
            physics_rules: None,
            rapier_version: "0.22".into(),
            world_id: "core".into(),
            seed: 42,
            total_ticks: 120,
            inputs: vec![
                ReplayInput {
                    delta_tick: 0,
                    action_type: "spawn".into(),
                    payload: "wood".into(),
                },
                ReplayInput {
                    delta_tick: 60,
                    action_type: "spawn".into(),
                    payload: "fire".into(),
                },
            ],
        }
    }

    #[test]
    fn golden_vector_matches_typescript() {
        let bytes = encode_replay(&golden()).unwrap();
        let hex: Vec<String> = bytes.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(
            hex.join(""),
            "0104302e323204636f72652a7802000104776f6f643c010466697265"
        );
        assert_eq!(decode_replay(&bytes).unwrap(), golden());
    }

    #[test]
    fn explicit_rules_envelope_preserves_the_legacy_physics_id() {
        let mut next = golden();
        let old = encode_replay(&next).unwrap();
        assert_eq!(
            decode_replay(&old)
                .unwrap()
                .physics_rules
                .unwrap_or_default(),
            PhysicsRules::LegacyV1
        );
        next.replay_version = EXPLICIT_RULES_FORMAT;
        assert!(encode_replay(&next).is_err());
        next.physics_rules = Some(PhysicsRules::LegacyV1);
        let bytes = encode_replay(&next).unwrap();
        assert_eq!(bytes, [&[2, 1], &old[1..]].concat());
        assert_eq!(decode_replay(&bytes).unwrap(), next);
        next.physics_rules = Some(PhysicsRules::GridContactsV2);
        let newer = encode_replay(&next).unwrap();
        assert_eq!(newer, [&[2, 2], &old[1..]].concat());
        assert_eq!(decode_replay(&newer).unwrap(), next);
        next.replay_version = crate::REPLAY_VERSION;
        assert!(
            encode_replay(&next).is_err(),
            "never discard rules 2 in a legacy envelope"
        );
        for bad in [0, 3, 129, 255] {
            let mut malformed = bytes.clone();
            malformed[1] = bad;
            assert!(decode_replay(&malformed).is_err());
        }
        assert!(decode_replay(&[2]).is_err());
    }

    #[test]
    fn spawn_payload_counts_scalars_on_both_envelopes() {
        let mut r = golden();
        r.inputs[0].payload = format!("wood {}🐈🐕", "a".repeat(192));
        assert_eq!(r.inputs[0].payload.chars().count(), 199);
        assert_eq!(r.inputs[0].payload.encode_utf16().count(), 201);
        for (format, rules) in [
            (1, None),
            (2, Some(PhysicsRules::LegacyV1)),
            (2, Some(PhysicsRules::GridContactsV2)),
        ] {
            r.replay_version = format;
            r.physics_rules = rules;
            assert_eq!(decode_replay(&encode_replay(&r).unwrap()).unwrap(), r);
        }
        r.inputs[0].payload.push_str("ab");
        assert!(encode_replay(&r).is_err());
    }

    #[test]
    fn round_trips_unicode_and_many_spawns() {
        let mut replay = golden();
        replay.world_id = "earth/asia/in".into();
        replay.total_ticks = 600;
        let prompts = [
            "wood",
            "stone",
            "crate",
            "anvil",
            "rubber ball",
            "magnet",
            "rope",
            "ice",
            "fire",
            "water",
            "चाय",
            "diya",
            "kite",
            "cat",
            "balloon",
            "giant anvil",
            "flaming balloon",
            "wood crate",
            "cricket bat",
            "samosa",
        ];
        replay.inputs = prompts
            .iter()
            .enumerate()
            .map(|(i, p)| ReplayInput {
                delta_tick: if i == 0 { 5 } else { 30 },
                action_type: "spawn".into(),
                payload: (*p).into(),
            })
            .collect();
        let bytes = encode_replay(&replay).unwrap();
        // 20 spawns must stay well under the 500-char URL budget (~375 raw bytes).
        assert!(
            bytes.len() < 375,
            "20-spawn replay was {} bytes",
            bytes.len()
        );
        assert_eq!(decode_replay(&bytes).unwrap(), replay);
    }

    #[test]
    fn rejects_malformed_payloads() {
        assert!(decode_replay(&[]).is_err());
        assert!(decode_replay(&[0x01]).is_err());
        let mut bytes = encode_replay(&golden()).unwrap();
        bytes.push(0x00);
        assert!(decode_replay(&bytes).is_err());
        assert!(decode_replay(&vec![0x00; MAX_REPLAY_BYTES + 1]).is_err());
        let mut bad_world = golden();
        bad_world.world_id = "../etc".into();
        assert!(encode_replay(&bad_world).is_err());
        let mut bad_action = golden();
        bad_action.inputs[0].action_type = "nuke".into();
        assert!(encode_replay(&bad_action).is_err());
    }
}
