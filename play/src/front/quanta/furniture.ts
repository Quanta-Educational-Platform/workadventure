// quanta: what the simple furniture editor does to a piece already on the floor: turn it, duplicate it beside itself,
// remove it. Each goes through WA's own commands, so it is shared with everyone in the room and can be undone.
import type { EntityPrefab, WAMEntityData } from "@workadventure/map-editor";
import { get } from "svelte/store";
import { gameManager } from "../Phaser/Game/GameManager";
import type { Entity } from "../Phaser/ECS/Entity";
import type { EntityVariant } from "../Phaser/Game/MapEditor/Entities/EntityVariant";
import { CreateEntityFrontCommand } from "../Phaser/Game/MapEditor/Commands/Entity/CreateEntityFrontCommand";
import { DeleteEntityFrontCommand } from "../Phaser/Game/MapEditor/Commands/Entity/DeleteEntityFrontCommand";
import { mapEditorEntityModeStore, mapEditorSelectedEntityStore } from "../Stores/MapEditorStore";

/** The catalogue's tags in a teacher's order: what a classroom needs first. Others follow, A to Z. */
export const FURNITURE_ORDER = ["tables", "seating", "teaching", "storage", "plants", "rugs", "decor", "snacks & drinks"];

export function variantOf(prefab: EntityPrefab | undefined): EntityVariant | undefined {
    if (!prefab) return undefined;
    const store = gameManager.getCurrentGameScene().getEntitiesCollectionsManager().getEntitiesPrefabsVariantStore();
    return get(store).find((variant) => variant.prefabIds.includes(prefab.id));
}

/** The same piece's directions in its colour, in the catalogue's order (down, right, up, left). */
export function turnsOf(prefab: EntityPrefab | undefined): EntityPrefab[] {
    const variant = variantOf(prefab);
    if (!variant || !prefab) return [];
    try {
        return variant.getEntityPrefabsPositions(prefab.color);
    } catch {
        return [];
    }
}

/** The direction `step` turns away (1 clockwise, -1 back), wrapping round. */
export function turned(prefab: EntityPrefab, step: number): EntityPrefab | undefined {
    const turns = turnsOf(prefab);
    if (turns.length < 2) return undefined;
    const at = Math.max(0, turns.findIndex((candidate) => candidate.id === prefab.id));
    return turns[(at + step + turns.length) % turns.length];
}

function tools() {
    const scene = gameManager.getCurrentGameScene();
    const manager = scene.getMapEditorModeManager();
    const wam = scene.getGameMap().getWamFile();
    const entities = scene.getGameMapFrontWrapper().getEntitiesManager();
    return manager && wam ? { scene, manager, wam, entities } : undefined;
}

function dataOf(entity: Entity, prefab: EntityPrefab, at = { x: entity.x, y: entity.y }): WAMEntityData {
    const data = structuredClone(entity.getEntityData());
    return {
        x: at.x,
        y: at.y,
        name: data.name,
        properties: data.properties,
        prefabRef: { id: prefab.id, collectionName: prefab.collectionName },
    };
}

/** Turns a piece where it stands: the same piece in the next direction, with its name and properties. */
export async function turnPiece(entity: Entity, step: number): Promise<void> {
    const t = tools();
    const next = turned(entity.getPrefab(), step);
    if (!t || !next) return;
    mapEditorSelectedEntityStore.set(undefined);
    await t.manager.executeCommand(new DeleteEntityFrontCommand(t.wam, entity.entityId, undefined, t.entities));
    await t.manager.executeCommand(
        new CreateEntityFrontCommand(t.wam, undefined, dataOf(entity, next), undefined, t.entities, {
            width: entity.width,
            height: entity.height,
        }),
    );
    reselectAt(next, entity.x, entity.y);
}

/** A copy beside the piece: the first free side of right, below, left, above. */
export async function duplicatePiece(entity: Entity): Promise<void> {
    const t = tools();
    if (!t) return;
    const prefab = entity.getPrefab();
    const tile = t.scene.getGameMapFrontWrapper().getTileDimensions();
    const w = Math.ceil(entity.displayWidth / tile.width) * tile.width;
    const h = Math.ceil(entity.displayHeight / tile.height) * tile.height;
    const front = t.scene.getGameMapFrontWrapper();
    const spot = [
        { x: entity.x + w, y: entity.y },
        { x: entity.x, y: entity.y + h },
        { x: entity.x - w, y: entity.y },
        { x: entity.x, y: entity.y - h },
    ].find((at) =>
        front.canEntityBePlacedOnMap(
            // A piece's position is its top-left corner (Entity sets origin 0).
            at,
            entity.displayWidth,
            entity.displayHeight,
            prefab.collisionGrid,
        ),
    );
    if (!spot) return;
    await t.manager.executeCommand(
        new CreateEntityFrontCommand(t.wam, undefined, dataOf(entity, prefab, spot), undefined, t.entities, {
            width: entity.width,
            height: entity.height,
        }),
    );
    reselectAt(prefab, spot.x, spot.y);
}

export function removePiece(entity: Entity): void {
    entity.delete();
    mapEditorSelectedEntityStore.set(undefined);
    mapEditorEntityModeStore.set("ADD");
}

/** Keeps the piece just made selected, so a second turn or copy follows on from it. */
function reselectAt(prefab: EntityPrefab, x: number, y: number) {
    const t = tools();
    if (!t) return;
    const made = Array.from(t.entities.getEntities().values()).find(
        (candidate) => candidate.getPrefab().id === prefab.id && candidate.x === x && candidate.y === y,
    );
    if (!made) {
        mapEditorEntityModeStore.set("ADD");
        return;
    }
    mapEditorEntityModeStore.set("EDIT");
    mapEditorSelectedEntityStore.set(made);
}
