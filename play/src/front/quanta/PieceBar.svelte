<script lang="ts">
    // quanta: a placed piece, clicked, gets its few actions where it stands: turn, duplicate, remove. Dragging it
    // moves it (EntitiesManager). The bar follows the piece through pans and zooms.
    import { onMount } from "svelte";
    import type { Entity } from "../Phaser/ECS/Entity";
    import { mapEditorSelectedEntityStore } from "../Stores/MapEditorStore";
    import { QL } from "./i18n";
    import { duplicatePiece, removePiece, turnPiece, turnsOf } from "./furniture";
    import IconRotate from "~icons/tabler/rotate-2";
    import IconRotateClockwise from "~icons/tabler/rotate-clockwise-2";
    import IconCopy from "~icons/tabler/copy";
    import IconTrash from "~icons/tabler/trash";

    let entity = $state<Entity | undefined>(undefined);
    let bar = $state<HTMLDivElement | undefined>(undefined);
    let place = $state({ x: 0, y: 0, below: false, shown: false });
    let busy = $state(false);

    onMount(() =>
        mapEditorSelectedEntityStore.subscribe((current) => {
            entity = current;
        }),
    );

    // Where the piece is on screen: the world through the camera, then the canvas's own scaling to the page.
    onMount(() => {
        let frame = 0;
        const follow = () => {
            frame = requestAnimationFrame(follow);
            const current = entity;
            const canvas = document.querySelector<HTMLCanvasElement>("#game canvas");
            if (!current || !current.scene || !canvas || !bar) {
                place = { ...place, shown: false };
                return;
            }
            const camera = current.scene.cameras.main;
            const box = canvas.getBoundingClientRect();
            const scale = (box.width / canvas.width) * camera.zoom;
            const left = box.left + (current.x - camera.worldView.x) * scale;
            const top = box.top + (current.y - camera.worldView.y) * scale;
            const width = current.displayWidth * scale;
            const height = current.displayHeight * scale;
            const below = top - bar.offsetHeight - 10 < box.top + 8;
            place = {
                x: Math.round(
                    Math.min(
                        Math.max(left + width / 2 - bar.offsetWidth / 2, box.left + 8),
                        box.right - bar.offsetWidth - 8,
                    ),
                ),
                y: Math.round(below ? top + height + 10 : top - bar.offsetHeight - 10),
                below,
                shown: true,
            };
        };
        follow();
        return () => cancelAnimationFrame(frame);
    });

    let turnable = $derived(entity ? turnsOf(entity.getPrefab()).length > 1 : false);

    async function run(action: (piece: Entity) => Promise<void> | void) {
        if (!entity || busy) return;
        busy = true;
        try {
            await action(entity);
        } catch (error) {
            console.error(error);
        } finally {
            busy = false;
        }
    }
</script>

{#if entity}
    <div
        bind:this={bar}
        class="q-piece-bar"
        style="transform: translate({place.x}px, {place.y}px); visibility: {place.shown ? 'visible' : 'hidden'}"
        data-testid="quanta-piece-bar"
    >
        <span class="q-piece-name">{entity.getPrefab().name}</span>
        <span class="q-piece-sep"></span>
        {#if turnable}
            <button type="button" title={$QL.furnitureTurnLeft()} onclick={() => run((piece) => turnPiece(piece, 1))}>
                <IconRotate font-size="18" />
            </button>
            <button type="button" title={$QL.furnitureTurnRight()} onclick={() => run((piece) => turnPiece(piece, -1))}>
                <IconRotateClockwise font-size="18" />
            </button>
        {/if}
        <button type="button" class="wide" onclick={() => run(duplicatePiece)}>
            <IconCopy font-size="17" />{$QL.furnitureDuplicate()}
        </button>
        <button type="button" class="wide remove" onclick={() => run(removePiece)}>
            <IconTrash font-size="17" />{$QL.furnitureRemove()}
        </button>
    </div>
{/if}

<style>
    .q-piece-bar {
        position: fixed;
        top: 0;
        left: 0;
        z-index: 2001;
        display: flex;
        align-items: center;
        gap: 2px;
        padding: 4px;
        border-radius: 9999px;
        background: #1d2027;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
        color: #e3e3e3;
        pointer-events: auto;
        white-space: nowrap;
    }
    .q-piece-name {
        padding: 0 10px 0 12px;
        font-size: 13px;
    }
    .q-piece-sep {
        width: 1px;
        height: 20px;
        margin: 0 2px;
        background: #3a3f48;
    }
    button {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        min-width: 34px;
        height: 34px;
        margin: 0;
        padding: 0 8px;
        border: 0;
        border-radius: 9999px;
        background: transparent;
        color: inherit;
        font-size: 13px;
        cursor: pointer;
    }
    button:hover {
        background: rgba(255, 255, 255, 0.08);
    }
    button.wide {
        padding: 0 12px 0 10px;
    }
    button.remove {
        color: #ff8a80;
    }
</style>
