import { type BlockChange, positionKey } from "./growth";
import { Tree, type TreeBlock } from "./tree";

export class TreeOccupancy {
  private readonly owners = new Map<number, Tree>();

  add(tree: Tree): void {
    for (const block of tree.blocks) {
      const key = positionKey(block.x, block.y);
      if (this.owners.has(key)) {
        throw new Error(`tree position (${block.x}, ${block.y}) is already occupied`);
      }
      this.owners.set(key, tree);
    }
  }

  treeAt(x: number, y: number): Tree | null {
    return this.owners.get(positionKey(x, y)) ?? null;
  }

  occupiedByOther(tree: Tree, x: number, y: number): boolean {
    const owner = this.treeAt(x, y);
    return owner !== null && owner !== tree;
  }

  apply(tree: Tree, changes: readonly BlockChange<TreeBlock>[]): void {
    for (const change of changes) {
      const x = change.kind === "set" ? change.block.x : change.x;
      const y = change.kind === "set" ? change.block.y : change.y;
      const key = positionKey(x, y);
      const owner = this.owners.get(key);

      if (change.kind === "remove") {
        if (owner !== tree) {
          throw new Error(`tree does not own removed position (${x}, ${y})`);
        }
        this.owners.delete(key);
        continue;
      }

      if (owner && owner !== tree) {
        throw new Error(`tree growth overlaps another tree at (${x}, ${y})`);
      }
      this.owners.set(key, tree);
    }
  }
}
