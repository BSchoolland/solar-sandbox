import { AIR, DIRT, GRASS } from "../../world/blocks";
import { TICK_HZ } from "../../config";
import type {
  ObjectChanges,
  ObjectSimulation,
  ObjectTickResult,
  WorldObject,
  WorldObjectKind,
} from "../../world/objects";
import { hash2 } from "../../util/rng";
import { schedule } from "../../world/tick";
import { addObject, applyObjectChanges, topSolidRowAt, tileAt, type WorldState } from "../../world/world";
import type { BlockChange, OccupancyCheck } from "./growth";
import type { TreeBlock } from "./tree";
import { selectTreeSpecies, TREE_SPECIES, treeSpeciesById } from "./treeSpecies";
import {
  applyTreeBlockChanges,
  attemptTreeGrowth,
  cloneTreeState,
  TREE_GROWTH_TICK_KIND,
  TREE_KIND,
  TREE_RNG_SALT,
  TreeOccupancy,
  type TreeSimulationState,
  type TreeState,
} from "./trees";

// Worldgen knobs for the tree kind: growth attempts every tree gets before the
// world is first seen, and how many columns apart anchors sit.
export const TREE = {
  worldgenAttempts: 90,
  minimumSpacing: 14,
} as const;

const TREE_BLOCK_KIND_CODE: Record<TreeBlock["kind"], number> = {
  seed: 0,
  wood: 1,
  branch: 2,
  leaf: 3,
  root: 4,
};

// The tree kind's half of the core world-object interface. Everything core
// knows about trees passes through this value.
export const TREE_OBJECT_KIND: WorldObjectKind = {
  kind: TREE_KIND,

  populate(world: WorldState): ObjectSimulation {
    const simulation = new TreeSimulation(world.config.columns);
    simulation.plant(world);
    simulation.presimulate(world);
    simulation.scheduleFirstAttempts(world);
    return simulation;
  },

  clone(object: WorldObject): WorldObject {
    return cloneTreeState(asTree(object));
  },

  applyChanges(object: WorldObject, changes: ObjectChanges): WorldObject {
    const tree = asTree(object);
    const grown: TreeState = {
      ...tree,
      blocks: applyTreeBlockChanges(tree.blocks, asBlockChanges(changes)),
    };
    return grown;
  },

  hash(object: WorldObject, mix: (value: number) => void): void {
    const tree = asTree(object);
    mix(tree.speciesId);
    mix(tree.anchorU);
    mix(tree.anchorV);
    mix(tree.blocks.length);
    for (const block of tree.blocks) {
      mix(TREE_BLOCK_KIND_CODE[block.kind]);
      mix(block.x);
      mix(block.y);
      if (block.kind === "seed") continue;
      if (block.kind === "leaf") {
        mix(block.growthStage);
        continue;
      }
      mix(block.thickness);
      if (block.kind === "wood") {
        mix(block.parent ? 1 : 0);
        if (block.parent) {
          mix(block.parent.x);
          mix(block.parent.y);
        }
        continue;
      }
      mix(block.parent.x);
      mix(block.parent.y);
      mix(block.direction.x);
      mix(block.direction.y);
      mix(block.depth);
    }
  },
};

// Energy, RNG state, and the occupancy index every tree in one world competes
// through. Server-side only and never synced: clients see blocks, not reasons.
class TreeSimulation implements ObjectSimulation {
  private readonly states = new Map<number, TreeSimulationState>();
  private readonly occupancy: TreeOccupancy;

  constructor(columns: number) {
    this.occupancy = new TreeOccupancy(columns);
  }

  tick(world: WorldState, object: WorldObject, tickKind: number): ObjectTickResult {
    if (tickKind !== TREE_GROWTH_TICK_KIND) {
      throw new Error(`tree ${object.id} has no scheduled work of kind ${tickKind}`);
    }
    const tree = asTree(object);
    const state = this.stateOf(tree.id);
    const species = treeSpeciesById(tree.speciesId);
    const result = attemptTreeGrowth(
      tree,
      state,
      species,
      (world.tick - state.lastAttemptTick) / TICK_HZ,
      occupancyCheck(world, this.occupancy, tree),
    );
    this.states.set(tree.id, { ...result.simulation, lastAttemptTick: world.tick });
    if (result.action) this.occupancy.apply(tree, result.action.changes);

    return {
      changes: result.action ? result.action.changes : null,
      next: {
        atTick: world.tick + Math.round(species.attemptIntervalSeconds * TICK_HZ),
        tickKind: TREE_GROWTH_TICK_KIND,
      },
    };
  }

  // One seedling per selected column: the column whose hash beats every
  // neighbour within the minimum spacing.
  plant(world: WorldState): void {
    const { columns, seed } = world.config;
    const score = (u: number): number => hash2(seed ^ 0x666f7265, wrap(u, columns));

    for (let u = 0; u < columns; u++) {
      const ownScore = score(u);
      let selected = true;
      for (let distance = 1; distance < TREE.minimumSpacing; distance++) {
        for (const otherU of [wrap(u - distance, columns), wrap(u + distance, columns)]) {
          const otherScore = score(otherU);
          if (otherScore > ownScore || (otherScore === ownScore && otherU < u)) {
            selected = false;
            break;
          }
        }
        if (!selected) break;
      }
      if (!selected) continue;
      const surfaceV = topSolidRowAt(world, u);
      if (tileAt(world, u, surfaceV) !== GRASS.id) {
        throw new Error(`tree anchor ${u} has no soil to root in`);
      }

      const species = selectTreeSpecies(TREE_SPECIES, hash2(seed ^ 0x73706563, u) / 4294967296);
      const tree = addObject(world, (id): TreeState => ({
        id,
        kind: TREE_KIND,
        speciesId: species.id,
        anchorU: u,
        anchorV: surfaceV - 1, // the seed sits in the air on top of the surface
        blocks: [{ kind: "seed", x: 0, y: 0 }],
      })) as TreeState;
      this.states.set(tree.id, {
        treeId: tree.id,
        energy: species.startingEnergy,
        attempts: 0,
        rngState: hash2(seed ^ TREE_RNG_SALT, tree.anchorU),
        lastAttemptTick: 0,
      });
      this.occupancy.add(tree);
    }
  }

  // A new planet opens on grown trees rather than a field of seeds: every tree
  // takes this many growth attempts before anyone sees it.
  presimulate(world: WorldState): void {
    for (let round = 0; round < TREE.worldgenAttempts; round++) {
      for (const tree of this.trees(world)) {
        const species = treeSpeciesById(tree.speciesId);
        const result = attemptTreeGrowth(
          tree,
          this.stateOf(tree.id),
          species,
          species.attemptIntervalSeconds,
          occupancyCheck(world, this.occupancy, tree),
        );
        this.states.set(tree.id, result.simulation);
        if (!result.action) continue;
        this.occupancy.apply(tree, result.action.changes);
        applyObjectChanges(world, tree.id, result.action.changes);
      }
    }
  }

  // Spread the first attempt over one cadence so the whole forest does not
  // grow on the same tick.
  scheduleFirstAttempts(world: WorldState): void {
    for (const tree of this.trees(world)) {
      const cadence = Math.round(treeSpeciesById(tree.speciesId).attemptIntervalSeconds * TICK_HZ);
      schedule(
        world.scheduled,
        1 + hash2(world.config.seed ^ 0x73636865, tree.id) % cadence,
        { type: "object", objectId: tree.id },
        TREE_GROWTH_TICK_KIND,
      );
    }
  }

  private trees(world: WorldState): TreeState[] {
    return world.objects.filter((object) => object.kind === TREE_KIND) as TreeState[];
  }

  private stateOf(treeId: number): TreeSimulationState {
    const state = this.states.get(treeId);
    if (!state) throw new Error(`tree ${treeId} has no simulation state`);
    return state;
  }
}

// Where this tree may put a block: the world tile has to provide the medium the
// block grows through, and no other tree may already hold the position.
function occupancyCheck(
  world: WorldState,
  occupancy: TreeOccupancy,
  tree: TreeState,
): OccupancyCheck {
  return (x, y, medium) => {
    const u = tree.anchorU + x;
    const v = tree.anchorV + y;
    if (v >= world.config.rows) return false;

    let mediumFits = v < 0;
    if (v >= 0) {
      const tile = tileAt(world, u, v);
      mediumFits = medium === "air"
        ? tile === AIR.id
        : tile === DIRT.id || tile === GRASS.id;
    } else if (medium === "soil") {
      mediumFits = false;
    }
    return mediumFits && !occupancy.occupiedByOther(tree.id, u, v);
  };
}

export function asTree(object: WorldObject): TreeState {
  if (object.kind !== TREE_KIND) {
    throw new Error(`world object ${object.id} is a ${object.kind}, not a tree`);
  }
  return object as TreeState;
}

function asBlockChanges(changes: ObjectChanges): readonly BlockChange<TreeBlock>[] {
  if (!Array.isArray(changes)) throw new Error("tree changes must be an array of block changes");
  return changes as readonly BlockChange<TreeBlock>[];
}

function wrap(u: number, columns: number): number {
  return ((u % columns) + columns) % columns;
}
