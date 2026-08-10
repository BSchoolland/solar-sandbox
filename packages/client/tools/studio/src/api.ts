import { parseHexPalette, type Palette } from "./palettes";
import type { Manifest, Sprite } from "./state";

function b64encode(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function b64decode(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function expectOk(res: Response): Promise<Response> {
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${res.status}: ${body}`);
  }
  return res;
}

const getJson = async (url: string): Promise<any> => (await expectOk(await fetch(url))).json();

const putJson = async (url: string, body: unknown): Promise<any> =>
  (
    await expectOk(
      await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    )
  ).json();

interface WireSprite {
  name: string;
  w: number;
  h: number;
  rgba: string;
}

const toSprite = (s: WireSprite): Sprite => ({ name: s.name, w: s.w, h: s.h, data: b64decode(s.rgba) });

const toWire = (s: Sprite): WireSprite => ({ name: s.name, w: s.w, h: s.h, rgba: b64encode(s.data) });

export async function loadAtlas(): Promise<{ tilePx: number; sprites: Sprite[] }> {
  const body = await getJson("/api/atlas");
  return { tilePx: body.tilePx, sprites: body.sprites.map(toSprite) };
}

export async function saveAtlas(tilePx: number, sprites: Sprite[]): Promise<{ width: number; height: number }> {
  return putJson("/api/atlas", { tilePx, sprites: sprites.map(toWire) });
}

export async function loadPractice(): Promise<Sprite[]> {
  return (await getJson("/api/practice")).sprites.map(toSprite);
}

export async function savePractice(sprites: Sprite[]): Promise<{ count: number }> {
  return putJson("/api/practice", { sprites: sprites.map(toWire) });
}

export async function listRefs(): Promise<string[]> {
  return (await getJson("/api/practice/refs")).refs;
}

export const refUrl = (name: string): string => `/api/practice/refs/${encodeURIComponent(name)}`;

export async function uploadRef(file: File): Promise<string> {
  const name = file.name.replace(/[^\w.-]/g, "_").replace(/(\.png)?$/i, ".png");
  const res = await expectOk(
    await fetch(`/api/practice/refs?name=${encodeURIComponent(name)}`, { method: "POST", body: file }),
  );
  return (await res.json()).name;
}

// PNG encode/decode stay on the server: a canvas roundtrip would premultiply
// alpha and corrupt semi-transparent pixels.
export async function decodePngBlob(blob: Blob): Promise<{ w: number; h: number; data: Uint8Array<ArrayBuffer> }> {
  const res = await expectOk(await fetch("/api/png/decode", { method: "POST", body: blob }));
  const body = await res.json();
  return { w: body.w, h: body.h, data: b64decode(body.rgba) };
}

export async function loadManifest(): Promise<Manifest> {
  const body = await getJson("/api/manifest");
  return { blockGroups: body.blockGroups, entitySprites: body.entitySprites };
}

export async function loadPalettes(): Promise<Palette[]> {
  const { palettes } = await getJson("/api/palettes");
  return palettes.map((p: { name: string; text: string }) => parseHexPalette(p.name, p.text));
}

export async function spritePngBlob(sprite: Sprite): Promise<Blob> {
  const res = await expectOk(
    await fetch("/api/png/encode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ w: sprite.w, h: sprite.h, rgba: b64encode(sprite.data) }),
    }),
  );
  return res.blob();
}

export async function downloadSpriteAsPng(sprite: Sprite): Promise<void> {
  const url = URL.createObjectURL(await spritePngBlob(sprite));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${sprite.name}.png`;
  a.click();
  URL.revokeObjectURL(url);
}
