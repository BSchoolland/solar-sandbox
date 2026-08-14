import { describe, expect, test } from "bun:test";
import {
  GrowthEngine,
  type ActionRule,
  type GrowthAction,
  type PlantDefinition,
} from "../../src/content/trees/growth";

interface TestBlock {
  x: number;
  y: number;
  value: string;
}

type TestRule = ActionRule<Record<never, never>, TestBlock>;
type TestAction = GrowthAction<TestBlock>;

const setValue = (value: string, weight: number): TestAction => ({
  name: value,
  cost: 1,
  weight,
  changes: [{ kind: "set", block: { x: 0, y: 0, value } }],
});

describe("growth planning", () => {
  test("preserves rule groups without mutating the plant", () => {
    const engine = createEngine([
      rule("first", 2, setValue("a", 1), setValue("b", 3)),
      rule("second", 1, setValue("c", 1)),
    ]);

    const groups = engine.planActions(() => true);

    expect(groups.map((group) => ({
      name: group.name,
      weight: group.weight,
      actions: group.actions.map(({ action }) => action.name),
    }))).toEqual([
      { name: "first", weight: 2, actions: ["a", "b"] },
      { name: "second", weight: 1, actions: ["c"] },
    ]);
    expect(engine.blockAt(0, 0)?.value).toBe("initial");
    expect(engine.energy).toBe(10);
    expect(engine.age).toBe(0);
  });
});

describe("weighted growth selection", () => {
  test("weights rules globally and candidates within their rule", () => {
    const rules = [
      rule("first", 1, setValue("light", 1), setValue("heavy", 3)),
      rule("second", 3, setValue("other rule", 1)),
    ];

    expect(runOnce(rules, 0.01)).toBe("light");
    expect(runOnce(rules, 0.1)).toBe("heavy");
    expect(runOnce(rules, 0.3)).toBe("other rule");
  });

  test("zero weights exclude rules and actions", () => {
    const engine = createEngine([
      rule("disabled rule", 0, setValue("disabled", 1)),
      rule("enabled rule", 1, setValue("zero", 0), setValue("enabled", 1)),
    ]);

    expect(engine.planActions(() => true).map((group) => ({
      name: group.name,
      actions: group.actions.map(({ action }) => action.name),
    }))).toEqual([{ name: "enabled rule", actions: ["enabled"] }]);
    expect(engine.takeTurn(() => true, sequence(0, 0))).toBe(1);
    expect(engine.blockAt(0, 0)?.value).toBe("enabled");

    const allDisabled = createEngine([
      rule("disabled", 0, setValue("disabled", 1)),
    ]);
    expect(allDisabled.takeTurn(() => true, () => {
      throw new Error("disabled rules must not consume randomness");
    })).toBe(0);
    expect(allDisabled.energy).toBe(10);
  });

  test("rejects invalid weights", () => {
    expect(() => createEngine([
      rule("bad rule", Number.NaN, setValue("unused", 1)),
    ]).planActions(() => true)).toThrow(
      "bad rule rule weight must be a finite non-negative number",
    );

    expect(() => createEngine([
      rule("rule", 1, setValue("bad action", Number.POSITIVE_INFINITY)),
    ]).planActions(() => true)).toThrow(
      "bad action action weight must be a finite non-negative number",
    );
  });
});

function rule(name: string, weight: number, ...actions: TestAction[]): TestRule {
  return {
    name,
    weight() {
      return weight;
    },
    propose() {
      return actions;
    },
  };
}

function createEngine(rules: readonly TestRule[]): GrowthEngine<Record<never, never>, TestBlock> {
  const definition: PlantDefinition<Record<never, never>, TestBlock> = {
    actionRules: rules,
    constraints: [],
    cloneBlock: (block) => ({ ...block }),
    energyProduction: () => 0,
    energyProductionAfter: () => 0,
    actionPreference: () => 1,
    growthChance: () => 1,
    strategicBias: () => 0,
    assertInitialState: () => {},
  };
  return new GrowthEngine(
    definition,
    {},
    10,
    0,
    [{ x: 0, y: 0, value: "initial" }],
  );
}

function runOnce(rules: readonly TestRule[], selection: number): string | undefined {
  const engine = createEngine(rules);
  engine.takeTurn(() => true, sequence(0, selection));
  return engine.blockAt(0, 0)?.value;
}

function sequence(...values: number[]): () => number {
  let index = 0;
  return () => {
    const value = values[index];
    if (value === undefined) throw new Error("random sequence exhausted");
    index++;
    return value;
  };
}
