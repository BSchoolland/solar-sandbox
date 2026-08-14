import type { TreeSpecies, TreeSpeciesDocument } from "@game/shared/trees";

export interface TreeStudioManifest {
  version: number;
  worldgenAttempts: number;
  minimumSpacing: number;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `${response.status} ${response.statusText}`);
  return body;
}

const put = (body: unknown): RequestInit => ({
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export const loadSpecies = (): Promise<TreeSpeciesDocument> => request("/api/species");
export const saveSpecies = (document: TreeSpeciesDocument): Promise<{ count: number }> =>
  request("/api/species", put(document));
export const loadPractice = async (): Promise<readonly TreeSpecies[]> =>
  (await request<{ species: TreeSpecies[] }>("/api/practice")).species;
export const savePractice = (species: readonly TreeSpecies[]): Promise<{ count: number }> =>
  request("/api/practice", put({ species }));
export const loadManifest = (): Promise<TreeStudioManifest> => request("/api/manifest");
