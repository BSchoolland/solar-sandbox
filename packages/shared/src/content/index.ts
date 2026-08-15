import { registerWorldObjectKind } from "../world/objects";
import { TREE_OBJECT_KIND } from "./trees/treeObject";

// The content modules this game ships. Core knows nothing about them beyond the
// interface in objects.ts, and imports none of them — this list is the only
// place they are named, and importing @game/shared is what runs it.
registerWorldObjectKind(TREE_OBJECT_KIND);
