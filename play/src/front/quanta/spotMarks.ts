// quanta: every megaphone spot is marked on the floor the same way on every map: the one tile a person stands on to
// speak from it is an orange block with a dashed edge and a megaphone, drawn in the furniture's pixel style (flat
// colour, hard edges, a darker 2 px border), so it can be found at a glance across the room. The spot the player
// speaks from turns green, the dock's on-air colour.
import type { AreaData } from "@workadventure/map-editor";
import type * as Phaser from "phaser";
import { standTilesOf } from "./goToTile";
import { isMegaphoneSpot } from "./megaphoneSpots";

/** The mark is drawn on a 32 px tile and shown at the map's tile size. */
const SIZE = 32;
/** Rug shows around the block, as around furniture on it. */
const INSET = 2;
const BORDER = 2;
const DASH = 4;
const GAP = 2;
/** A megaphone facing right with a handle under it and one sound wave, one character per pixel. */
const GLYPH = [
    "..........#....",
    "........###....",
    "......#####..#.",
    "##..#######...#",
    "###########...#",
    "###########...#",
    "##..#######...#",
    "......#####..#.",
    "....##..###....",
    "....##....#....",
    "....##.........",
];
const LOOKS = {
    idle: { key: "quanta-spot-mark", fill: 0xf28c28, edge: 0xa84a12, glyph: 0xfff3e0 },
    live: { key: "quanta-spot-mark-live", fill: 0x80da88, edge: 0x2f7a3c, glyph: 0x1f5a2b },
} as const;
type Look = (typeof LOOKS)[keyof typeof LOOKS];
/** Over the floor and rugs, under every character (whose depth is its y). */
const DEPTH = 1;

/** Bakes a look once per game into a texture: one image per spot, crisp like the map's own tiles. */
function textureOf(scene: Phaser.Scene, look: Look): string {
    if (scene.textures.exists(look.key)) return look.key;
    const graphics = scene.add.graphics();
    const inner = SIZE - 2 * INSET;
    graphics.fillStyle(look.fill, 1);
    graphics.fillRect(INSET, INSET, inner, inner);
    // A dashed border, the same on every side: with 28 px sides, dashes of 4 and gaps of 2 meet at each corner.
    graphics.fillStyle(look.edge, 1);
    for (let at = 0; at < inner; at += DASH + GAP) {
        const length = Math.min(DASH, inner - at);
        graphics.fillRect(INSET + at, INSET, length, BORDER);
        graphics.fillRect(INSET + at, SIZE - INSET - BORDER, length, BORDER);
        graphics.fillRect(INSET, INSET + at, BORDER, length);
        graphics.fillRect(SIZE - INSET - BORDER, INSET + at, BORDER, length);
    }
    graphics.fillStyle(look.glyph, 1);
    const left = Math.floor((SIZE - GLYPH[0].length) / 2);
    const top = Math.floor((SIZE - GLYPH.length) / 2);
    GLYPH.forEach((row, y) => {
        // One rectangle per run of pixels in a row.
        for (const run of row.matchAll(/#+/g)) graphics.fillRect(left + (run.index ?? 0), top + y, run[0].length, 1);
    });
    graphics.generateTexture(look.key, SIZE, SIZE);
    graphics.destroy();
    return look.key;
}

export class SpotMarks {
    private readonly marks = new Map<string, { image: Phaser.GameObjects.Image; area: AreaData }>();

    constructor(
        private readonly scene: Phaser.Scene,
        private readonly tileSize: () => { width: number; height: number },
    ) {}

    /** Draws a mark for each spot in `areas` and drops the marks of spots that are gone. */
    sync(areas: Iterable<AreaData>): void {
        const seen = new Set<string>();
        for (const area of areas) {
            if (!isMegaphoneSpot(area)) continue;
            seen.add(area.id);
            const known = this.marks.get(area.id);
            if (
                known &&
                known.area.x === area.x &&
                known.area.y === area.y &&
                known.area.width === area.width &&
                known.area.height === area.height
            )
                continue;
            known?.image.destroy();
            const { width, height } = this.tileSize();
            const tile = standTilesOf(area, width, height)[0];
            if (!tile) {
                this.marks.delete(area.id);
                continue;
            }
            const image = this.scene.add.image(tile.x * width, tile.y * height, textureOf(this.scene, LOOKS.idle));
            image.setOrigin(0, 0).setDisplaySize(width, height).setDepth(DEPTH);
            this.marks.set(area.id, { image, area });
        }
        for (const [id, mark] of this.marks)
            if (!seen.has(id)) {
                mark.image.destroy();
                this.marks.delete(id);
            }
    }

    /** Whether the player speaks from this spot. */
    setLive(areaId: string, live: boolean): void {
        this.marks.get(areaId)?.image.setTexture(textureOf(this.scene, live ? LOOKS.live : LOOKS.idle));
    }

    destroy(): void {
        for (const mark of this.marks.values()) mark.image.destroy();
        this.marks.clear();
    }
}
