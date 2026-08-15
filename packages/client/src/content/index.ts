import { registerWorldObjectRenderKind } from "../render/worldObjects";
import { TREE_RENDER_KIND } from "./trees/treeRender";

// The client half of every content module this game ships — see
// packages/shared/src/content.ts. The renderer imports none of them; this list
// is the only place they are named.
registerWorldObjectRenderKind(TREE_RENDER_KIND);
