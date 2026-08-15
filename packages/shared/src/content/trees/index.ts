// The tree content module's own surface, reached as "@game/shared/trees".
// Core never imports any of it; the client's tree renderer, Tree Studio, and
// this module's tests do. TREE_OBJECT_KIND is how it reaches core.
export * from "./growth";
export * from "./tree";
export * from "./treeObject";
export * from "./treeRules";
export * from "./treeSpecies";
export * from "./trees";
