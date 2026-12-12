<script lang="ts">
    // quanta: the furniture catalogue a teacher furnishes a room from: every piece by name, in categories, one click to
    // pick it up. WA's own picker (EntityEditorPicker) stays for rooms outside the platform.
    import type { EntityPrefab } from "@workadventure/map-editor";
    import { onDestroy, onMount } from "svelte";
    import { gameManager } from "../Phaser/Game/GameManager";
    import type { EntityVariant } from "../Phaser/Game/MapEditor/Entities/EntityVariant";
    import { mapEditorSelectedEntityPrefabStore } from "../Stores/MapEditorStore";
    import { QL } from "./i18n";
    import { FURNITURE_ORDER, turned } from "./furniture";
    import IconSearch from "~icons/tabler/search";
    import IconRotate from "~icons/tabler/rotate-2";
    import IconRotateClockwise from "~icons/tabler/rotate-clockwise-2";
    import IconX from "~icons/tabler/x";

    const variants = gameManager.getCurrentGameScene().getEntitiesCollectionsManager().getEntitiesPrefabsVariantStore();

    let search = $state("");
    let category = $state<string | undefined>(undefined);
    let picked = $state<EntityVariant | undefined>(undefined);
    let prefab = $state<EntityPrefab | undefined>(undefined);

    const unsubscribe = mapEditorSelectedEntityPrefabStore.subscribe((current) => {
        prefab = current;
        if (!current) picked = undefined;
    });
    onDestroy(unsubscribe);

    // Uploaded images are WA's, not the catalogue: the simple editor offers only the set the rooms are built from.
    let catalogue = $derived($variants.filter((variant) => variant.defaultPrefab.type !== "Custom"));

    let categories = $derived(
        Array.from(new Set(catalogue.flatMap((variant) => variant.defaultPrefab.tags))).sort((a, b) => {
            const ia = FURNITURE_ORDER.indexOf(a.toLowerCase());
            const ib = FURNITURE_ORDER.indexOf(b.toLowerCase());
            if (ia !== ib) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
            return a.localeCompare(b);
        }),
    );

    let shown = $derived.by(() => {
        const query = search.trim().toLowerCase();
        return catalogue.filter(
            (variant) =>
                (!category || variant.defaultPrefab.tags.includes(category)) &&
                (!query ||
                    variant.defaultPrefab.name.toLowerCase().includes(query) ||
                    variant.defaultPrefab.tags.some((tag) => label(tag).toLowerCase().includes(query))),
        );
    });

    function label(tag: string): string {
        const key = `furniture_${tag.toLowerCase().replace(/[^a-z]+/g, "_")}` as keyof typeof $QL;
        const translated = $QL[key]?.();
        return translated && translated !== key ? translated : tag.charAt(0).toUpperCase() + tag.slice(1);
    }

    function hold(next: EntityPrefab | undefined) {
        mapEditorSelectedEntityPrefabStore.set(next ? $state.snapshot(next) : undefined);
    }

    function pick(variant: EntityVariant) {
        if (picked?.id === variant.id) {
            hold(undefined);
            return;
        }
        picked = variant;
        hold(variant.getEntityPrefabsPositions(variant.defaultPrefab.color)[0]);
    }

    function turn(step: number) {
        if (prefab) hold(turned(prefab, step));
    }

    function recolour(color: string) {
        if (picked) hold(picked.getEntityPrefabsPositions(color)[0]);
    }

    // R turns the piece in hand clockwise, Shift+R back (the catalogue runs anticlockwise). Not while typing.
    onMount(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key.toLowerCase() !== "r" || event.metaKey || event.ctrlKey || event.altKey) return;
            const target = event.target as HTMLElement | null;
            if (target?.closest("input, textarea, [contenteditable='true']")) return;
            if (!prefab) return;
            event.preventDefault();
            turn(event.shiftKey ? 1 : -1);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    });

    let turns = $derived(picked && prefab ? picked.getEntityPrefabsPositions(prefab.color).length : 0);
</script>

<div class="q-furn" data-testid="quanta-furniture">
    <label class="q-furn-search">
        <IconSearch font-size="16" />
        <input type="search" bind:value={search} placeholder={$QL.furnitureSearch()} />
    </label>

    <div class="q-furn-chips" role="tablist">
        <button type="button" class:on={category === undefined} onclick={() => (category = undefined)}>
            {$QL.furnitureAll()}
        </button>
        {#each categories as tag (tag)}
            <button type="button" class:on={category === tag} onclick={() => (category = category === tag ? undefined : tag)}>
                {label(tag)}
            </button>
        {/each}
    </div>

    <div class="q-furn-grid">
        {#each shown as variant (variant.id)}
            <button
                type="button"
                class="q-furn-tile"
                class:on={picked?.id === variant.id}
                onclick={() => pick(variant)}
                data-testid="entity-item"
            >
                <span class="q-furn-img"><img src={variant.defaultPrefab.imagePath} alt="" draggable="false" /></span>
                <span class="q-furn-name">{variant.defaultPrefab.name}</span>
            </button>
        {:else}
            <p class="q-furn-empty">{$QL.furnitureNothing()}</p>
        {/each}
    </div>

    {#if picked && prefab}
        <div class="q-furn-held" data-testid="pickedEntityBand">
            <span class="q-furn-held-img"><img src={prefab.imagePath} alt="" draggable="false" /></span>
            <span class="q-furn-held-text">
                <b>{picked.defaultPrefab.name}</b>
                <small>{$QL.furniturePlaceHint()}</small>
                {#if picked.colors.length > 1}
                    <span class="q-furn-colours">
                        {#each picked.colors as color (color)}
                            <button
                                type="button"
                                class:on={prefab.color === color}
                                style="background: {color.startsWith('#') ? color : `#${color}`}"
                                aria-label={color}
                                onclick={() => recolour(color)}
                            ></button>
                        {/each}
                    </span>
                {/if}
            </span>
            {#if turns > 1}
                <button type="button" class="q-furn-icon" title={$QL.furnitureTurnLeft()} onclick={() => turn(1)}>
                    <IconRotate font-size="18" />
                </button>
                <button type="button" class="q-furn-icon" title={$QL.furnitureTurnRight()} onclick={() => turn(-1)}>
                    <IconRotateClockwise font-size="18" />
                </button>
            {/if}
            <button type="button" class="q-furn-icon" title={$QL.furnitureDrop()} onclick={() => hold(undefined)}>
                <IconX font-size="18" />
            </button>
        </div>
    {/if}
</div>

<style>
    .q-furn {
        display: flex;
        flex-direction: column;
        min-height: 0;
        flex: 1;
        gap: 12px;
    }
    .q-furn-search {
        display: flex;
        align-items: center;
        gap: 8px;
        height: 38px;
        padding: 0 12px;
        border-radius: 6px;
        background: #272b33;
        color: #8e939b;
    }
    .q-furn-search input {
        flex: 1;
        min-width: 0;
        height: 100%;
        border: 0;
        outline: 0;
        background: transparent;
        color: #e3e3e3;
        font-size: 14px;
    }
    .q-furn-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }
    .q-furn-chips button {
        margin: 0;
        padding: 5px 11px;
        border: 0;
        border-radius: 9999px;
        background: #272b33;
        color: #c4c7c5;
        font-size: 13px;
        line-height: 18px;
        cursor: pointer;
    }
    .q-furn-chips button:hover {
        background: #30353e;
    }
    .q-furn-chips button.on {
        background: #e3e3e3;
        color: #1b1e23;
        font-weight: 500;
    }
    .q-furn-grid {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
        gap: 8px;
        align-content: start;
        scrollbar-width: thin;
    }
    .q-furn-tile {
        margin: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        padding: 8px 6px;
        border: 1.5px solid transparent;
        border-radius: 12px;
        background: #272b33;
        color: #c4c7c5;
        cursor: pointer;
    }
    .q-furn-tile:hover {
        background: #30353e;
    }
    .q-furn-tile.on {
        border-color: #e3e3e3;
        background: #30353e;
        color: #e3e3e3;
    }
    .q-furn-img {
        display: grid;
        place-items: center;
        width: 100%;
        height: 58px;
    }
    .q-furn-img img {
        max-width: 84px;
        max-height: 58px;
        object-fit: contain;
        image-rendering: pixelated;
    }
    .q-furn-name {
        min-height: 30px;
        font-size: 12px;
        line-height: 15px;
        text-align: center;
    }
    .q-furn-empty {
        grid-column: 1 / -1;
        margin: 24px 0;
        color: #8e939b;
        font-size: 13px;
        text-align: center;
    }
    .q-furn-held {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 0 -16px -20px;
        padding: 12px 12px 14px 16px;
        border-top: 1px solid #2c3038;
        background: #1d2027;
    }
    .q-furn-held-img {
        display: grid;
        place-items: center;
        flex: none;
        width: 48px;
        height: 48px;
        border-radius: 10px;
        background: #272b33;
    }
    .q-furn-held-img img {
        max-width: 40px;
        max-height: 40px;
        object-fit: contain;
        image-rendering: pixelated;
    }
    .q-furn-held-text {
        display: flex;
        flex: 1;
        min-width: 0;
        flex-direction: column;
        gap: 2px;
    }
    .q-furn-held-text b {
        color: #e3e3e3;
        font-size: 14px;
        font-weight: 500;
    }
    .q-furn-held-text small {
        color: #8e939b;
        font-size: 12px;
    }
    .q-furn-colours {
        display: flex;
        gap: 6px;
        margin-top: 4px;
    }
    .q-furn-colours button {
        width: 14px;
        height: 14px;
        margin: 0;
        padding: 0;
        border: 0;
        border-radius: 9999px;
        outline: 1.5px solid transparent;
        outline-offset: 2px;
        cursor: pointer;
    }
    .q-furn-colours button.on {
        outline-color: #e3e3e3;
    }
    .q-furn-icon {
        display: grid;
        place-items: center;
        flex: none;
        width: 36px;
        height: 36px;
        margin: 0;
        padding: 0;
        border: 0;
        border-radius: 9999px;
        background: #272b33;
        color: #e3e3e3;
        cursor: pointer;
    }
    .q-furn-icon:hover {
        background: #30353e;
    }
</style>
