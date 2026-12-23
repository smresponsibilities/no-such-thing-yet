use sim_core::{
    grid::{CellularGrid, EMPTY, GRID_H, GRID_W, WATER},
    replay::PhysicsRules,
    World, WorldConfig,
};

#[derive(Clone, Copy, Debug)]
enum Fill {
    Dry,
    EdgeOnly,
    Submerged,
}

#[derive(Debug, PartialEq)]
struct Evidence {
    overlap_water: usize,
    center_cell: u8,
    wet: bool,
    vy: f32,
    hash: String,
}

fn measure(fill: Fill, physics_rules: PhysicsRules) -> Evidence {
    let mut w = World::new(
        271_828,
        WorldConfig {
            physics_rules,
            ..Default::default()
        },
    );
    w.request_spawn_at("wood", [4.0, 2.0]);
    w.step();
    assert_eq!(w.entities.len(), 1);
    let initial = &w.entities[0];
    assert_eq!(initial.word_id, "core.wood");
    assert!(initial.rig.is_none());
    assert!(!initial.wet);
    let [x, y] = initial.pos;
    let r = initial.radius;
    let (_, cy) = CellularGrid::world_to_cell(x, y).unwrap();
    let cell_height = 4.5 / GRID_H as f32;
    let radius_rows = (r / cell_height).floor() as usize;
    assert!(
        radius_rows >= 4,
        "fixture needs enough rows across collider"
    );
    // A saturated basin from the selected row to the bottom remains a flat
    // interface under one grid step. Its lateral margins are far from the body.
    let top = match fill {
        Fill::Dry => GRID_H,
        Fill::EdgeOnly => cy + radius_rows / 2,
        Fill::Submerged => cy - radius_rows,
    };
    for row in top..GRID_H {
        for col in GRID_W / 4..GRID_W * 3 / 4 {
            w.grid.set_cell(col, row, WATER);
        }
    }
    w.step();
    let e = &w.entities[0];
    assert!(e.vel[1].is_finite());
    let mut overlap_water = 0;
    for row in 0..GRID_H {
        for col in 0..GRID_W {
            let [sx, sy] = CellularGrid::cell_to_world(col, row);
            // All ordinary entities are spawned with an actual Rapier ball
            // collider of Entity.radius. Sample the pre-step physical pose.
            if (sx - x).powi(2) + (sy - y).powi(2) < r.powi(2) && w.grid.cell(col, row) == WATER {
                overlap_water += 1;
            }
        }
    }
    Evidence {
        overlap_water,
        center_cell: w.grid.cell_at_world(x, y),
        wet: e.wet,
        vy: e.vel[1],
        hash: w.snapshot().step_hash,
    }
}

#[test]
fn nsty_202_edge_only_water_affects_rigid_body_only_with_explicit_rules_2() {
    let old = PhysicsRules::LegacyV1;
    let new = PhysicsRules::GridContactsV2;
    let dry = measure(Fill::Dry, new);
    let edge = measure(Fill::EdgeOnly, new);
    let full = measure(Fill::Submerged, new);
    for (fill, expected) in [
        (Fill::Dry, &dry),
        (Fill::EdgeOnly, &edge),
        (Fill::Submerged, &full),
    ] {
        assert_eq!(
            &measure(fill, new),
            expected,
            "same-seed rerun must be bit-stable"
        );
    }
    let legacy_edge = measure(Fill::EdgeOnly, old);
    assert_eq!(
        legacy_edge.vy, dry.vy,
        "legacy rule still ignores dry-center overlap"
    );
    assert!(!legacy_edge.wet);
    assert_eq!(dry.overlap_water, 0);
    assert!(!dry.wet);
    assert_eq!(edge.center_cell, EMPTY);
    assert!(edge.overlap_water > 0 && edge.overlap_water < full.overlap_water);
    assert_eq!(full.center_cell, WATER);
    assert!(full.wet && edge.wet && full.vy + 0.001 < edge.vy && edge.vy + 0.001 < dry.vy);
    eprintln!("dry={dry:?}\nlegacy edge={legacy_edge:?}\nv2 edge={edge:?}\nv2 full={full:?}");
}
