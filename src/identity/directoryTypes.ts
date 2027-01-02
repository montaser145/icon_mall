export type Label = { ar: string; en: string };
export type Named = { id: string; name: Label };
export type Floor = Named & { level: number };
export type Place = Named & { kind: string; floorId: string; x: number; y: number };
export type Occupant = Named & {
  shapeId: string | null;
  floorId: string;
  nodeId: string | null;
  unit: number;
  accuracy: string | null;
};
export type Entry = Occupant & {
  hasCatalog?: boolean;
  categoryId: string;
  unitId: string;
  listed: boolean;
  way: Label;
};
type MapInfo = { asset: string; id: string; revision: number };
type Meta = { floors: Floor[]; places: Place[]; categories: Named[]; directory: Entry[] };
export type Results = Meta & {
  asOf: number;
  nextAt: number | null;
  map: MapInfo & { occupancy: Occupant[] };
  total: number;
  nextCursor?: string;
  location: { arrival?: boolean; manual?: boolean; nodeId: string; floorId: string; name: Label } | null;
};
export type Structure = Meta & {
  map: MapInfo;
  units: { id: string; number: number; floorId: string; shapeId: string | null; storeId: string | null }[];
  landmarks: (Named & { kind: string; floorId: string; active: boolean })[];
  qrs: { id: string; nodeId: string; slug: string; enabled: boolean }[];
  stores: { id: string; name: string; active: boolean }[];
};
export type Leg = { floorId: string; points: [number, number][]; transfer: string };
