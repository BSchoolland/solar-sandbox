# Scaling Tree Growth Beyond the Current Spike

The current tree simulation is fast enough for the immediate work. This document records a possible architecture for much larger forests if tree planning becomes a bottleneck again.

## Where the current design works well

The growth engine is built around explicit actions and immutable hypothetical states:

1. Each rule proposes possible actions.
2. The engine applies each action to a speculative snapshot.
3. Constraints validate the resulting state.
4. The engine calculates the immediate energy-production change.
5. Weighted strategy selects one legal action.

This design is valuable while developing tree behavior. Rules are isolated, speculative actions cannot mutate the real tree, and complete legality checks provide a reliable oracle. Seeded randomness and morphology fingerprints make behavioral regressions visible.

Its cost is that a large tree may construct and inspect hundreds of hypothetical states before committing one action.

## Exact-behavior optimization: indexed delta planning

A future version could validate and score lightweight candidate changes directly against committed tree indexes. Only the selected candidate would become a new committed state.

A conceptual candidate might look like:

```ts
interface GrowthCandidate {
  rule: GrowthRule;
  changes: readonly BlockChange<TreeBlock>[];
  validate(state: IndexedTreeState): boolean;
  productionDelta(state: IndexedTreeState): number;
}
```

The committed state would maintain the indexes that rules currently derive or scan for:

- Blocks grouped by kind.
- Position ownership.
- Structural parent and child relationships.
- Root parent and child relationships.
- Structural supported loads.
- Root subtree weights.
- Branch-root and root-fork spatial indexes.
- Leaf and root energy capacities.

Committing an action would transactionally update the blocks and every affected index. The same transaction should update world occupancy so callers cannot commit a tree change while forgetting to synchronize the world index.

### Behavioral requirement

This refactor should not intentionally change tree growth. It must preserve:

- Rule order.
- Candidate order within each rule.
- Legality decisions.
- Energy-production deltas.
- Rule and action weights.
- Random-number consumption and ticket interpretation.
- Selected actions and resulting morphology.

Candidate order is especially important. Reordering equally weighted actions changes which action receives a deterministic random ticket even when the probabilities remain identical.

The existing deterministic benchmarks should remain the acceptance test. Aggregate statistics are not sufficient: every tree fingerprint should remain identical.

### Expected benefit

This would avoid creating and retaining a speculative snapshot for every candidate. It would also replace repeated whole-tree scans and derived-index reconstruction with local index updates.

The likely improvement is a meaningful multiple for massive trees rather than another small micro-optimization, but it should be measured rather than assumed. Incremental indexes also have maintenance costs and can regress small trees if introduced eagerly.

## Intentional behavior change: scheduled growth

In the game, trees will grow much more slowly than they do in the visual spike. The largest scaling improvement is therefore to stop planning every tree on every simulation tick.

Each tree could instead schedule its next growth attempt:

1. Record the next time at which the tree may attempt growth.
2. Accumulate energy analytically until that time.
3. Run indexed planning once.
4. Commit at most one action.
5. Schedule the next attempt.

A world scheduler could keep trees in a priority queue ordered by their next attempt time. A frame would process only due trees rather than visiting the entire forest.

If one thousand trees grow on the scale of game minutes, only a small number should become due during an ordinary frame. This can improve effective forest throughput by orders of magnitude even if an individual planning operation is unchanged.

### Why scheduling is a gameplay change

The current engine rolls growth chance every tick, and that chance changes as energy accumulates. Simply skipping ticks would skip random rolls and alter growth timing.

Explicitly scheduled attempts can preserve the existing morphology rules and strategic action selection, but they will not necessarily reproduce historical trees exactly. In a crowded forest, timing affects which tree claims contested space first, so changed timing can eventually change morphology.

Scheduling should therefore be introduced deliberately and evaluated using distributions rather than exact old fingerprints:

- Blocks and dimensions by species and age.
- Leaf and root capacity.
- Energy production.
- Branch and root depth distributions.
- Growth-attempt frequency.
- Competition outcomes in crowded forests.
- Planning time per frame and worst-frame latency.

## Suggested implementation order

1. Keep the current engine as the behavioral oracle.
2. Introduce a committed `IndexedTreeState` without changing planning.
3. Update indexes transactionally and verify them against full reconstruction.
4. Move one rule family at a time to direct delta validation.
5. Preserve exact random consumption and morphology fingerprints throughout.
6. Materialize only the selected action once all rules use delta planning.
7. Benchmark both ordinary and massive trees before removing the old path.
8. Treat scheduled growth as a separate gameplay change after exact-behavior planning is stable.

The indexed planner and scheduler solve different problems: indexed delta planning makes an individual growth decision cheaper, while scheduling avoids making unnecessary decisions at all.
