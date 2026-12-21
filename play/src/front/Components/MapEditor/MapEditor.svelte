<script lang="ts">
    import { fly } from "svelte/transition";
    import { onMount } from "svelte";
    import { EditorToolName } from "../../Phaser/Game/MapEditor/MapEditorModeManager";
    import { mapEditorSelectedToolStore, mapEditorVisibilityStore } from "../../Stores/MapEditorStore";
    import Explorer from "../Exploration/Explorer.svelte";

    import { windowSize } from "../../Stores/CoWebsiteStore";

    import { blocker } from "../../Utils/screenBlocker";
    import AreaEditor from "./AreaEditor/AreaEditor.svelte";
    import EntityEditor from "./EntityEditor/EntityEditor.svelte";
    import MapEditorSideBar from "./MapEditorSideBar.svelte";
    import TrashEditor from "./TrashEditor.svelte";
    import ConfigureMyRoom from "./WAMSettingsEditor.svelte";
    import MapEditorResizeHandle from "./MapEditorResizeHandle.svelte";
    import { mapEditorSideBarWidthStore } from "./MapEditorSideBarWidthStore";
    import { QUANTA_UI } from "../../Enum/EnvironmentVariable";
    import { gameManager } from "../../Phaser/Game/GameManager";
    import { mapEditorActivated } from "../../Stores/MenuStore";
    import { QL } from "../../quanta/i18n";
    import { LL } from "../../../i18n/i18n-svelte";
    import IconX from "~icons/tabler/x";

    // quanta: furniture and zones are the whole editor a teacher sees: one panel, a title, two tabs, a way out.
    let simple = $derived(
        QUANTA_UI &&
            ($mapEditorSelectedToolStore === EditorToolName.EntityEditor ||
                $mapEditorSelectedToolStore === EditorToolName.AreaEditor),
    );

    function equip(tool: EditorToolName) {
        mapEditorVisibilityStore.set(true);
        gameManager.getCurrentGameScene().getMapEditorModeManager()?.equipTool(tool);
    }

    let mapEditor: HTMLElement;

    let mapEditorSideBarWidth = $derived(
        $mapEditorVisibilityStore && $mapEditorSelectedToolStore !== EditorToolName.WAMSettingsEditor
            ? $mapEditorSideBarWidthStore
            : 0,
    );

    function onResize(width: number) {
        mapEditorSideBarWidthStore.set(width);
    }

    $effect(() => {
        mapEditor.style.width = `${mapEditorSideBarWidth}px`;
    });

    onMount(() => {
        const width = Math.min($windowSize.width / 2, Math.max(200, $mapEditorSideBarWidthStore));
        mapEditor.style.width = `${width}px`;
    });

    // quanta: a room opened on its own draws WA's chat over its right side (inside the platform it is a column the
    // room is fitted beside, quanta-ui.css): the editor stands beside it, not under it. Measured while the editor is
    // open, as the chat comes, goes and is resized.
    let container: HTMLDivElement;
    onMount(() => {
        if (!QUANTA_UI) return;
        const place = () => {
            const box = document.querySelector<HTMLElement>("#chat.chatWindow")?.getBoundingClientRect();
            const over =
                box && box.width > 0 && !document.documentElement.classList.contains("quanta-platform-panel")
                    ? Math.max(0, window.innerWidth - box.left)
                    : 0;
            container.style.setProperty("--quanta-chat-over", `${Math.round(over)}px`);
            // The zoom column (ZoomPill.svelte) steps left of the open panel instead of sitting on its foot.
            const panel = document.querySelector<HTMLElement>("#map-editor-right .sidebar")?.getBoundingClientRect();
            document.documentElement.style.setProperty(
                "--quanta-editor-w",
                panel && panel.width > 0 ? `${Math.round(window.innerWidth - panel.left - 12)}px` : "0px",
            );
        };
        place();
        const timer = setInterval(place, 400);
        return () => {
            clearInterval(timer);
            document.documentElement.style.removeProperty("--quanta-editor-w");
        };
    });
</script>

{#if $mapEditorSelectedToolStore === EditorToolName.WAMSettingsEditor}
    <ConfigureMyRoom />
{/if}
<div
    bind:this={container}
    id="map-editor-container"
    class="z-[500] flex flex-row items-start justify-end gap-4 absolute h-full max-w-full md:max-w-[calc(100%-18px)] top-0 end-0 pointer-events-none"
>
    <div
        in:fly={{ x: 100, duration: 250, delay: 300 }}
        out:fly={{ x: 100, duration: 200, delay: 100 }}
        class="hidden md:block"
        class:!block={$mapEditorVisibilityStore == false}
    >
        <MapEditorSideBar />
    </div>
    <div
        id="map-editor-right"
        bind:this={mapEditor}
        {@attach blocker}
        class={`map-editor relative h-dvh max-w-full md:max-w-[calc(100%-64px)] pointer-events-auto ${$mapEditorSelectedToolStore}`}
    >
        {#if $mapEditorVisibilityStore && $mapEditorSelectedToolStore !== EditorToolName.WAMSettingsEditor}
            <div class="absolute h-dvh -start-0.5 top-0 flex flex-col z-[2000]">
                <MapEditorResizeHandle
                    minWidth={200}
                    maxWidth={$windowSize.width / 1.5}
                    currentWidth={$mapEditorSideBarWidthStore}
                    onResize={(width) => onResize(width)}
                />
            </div>
            <div
                class="sidebar h-dvh bg-contrast/80 backdrop-blur-md p-2 md:p-4"
                in:fly={{ x: 100, duration: 200, delay: 200 }}
                out:fly={{ x: 100, duration: 200 }}
            >
                {#if simple}
                    <div class="q-editor-head" data-testid="quanta-editor-head">
                        <h2>{$QL.furnishTitle()}</h2>
                        <button
                            type="button"
                            class="q-editor-close"
                            aria-label={$LL.mapEditor.sideBar.closeMapEditor()}
                            data-testid="closeMapEditorButton"
                            onclick={() => equip(EditorToolName.CloseMapEditor)}
                        >
                            <IconX font-size="20" />
                        </button>
                    </div>
                    {#if $mapEditorActivated}
                        <div class="q-editor-tabs" role="tablist">
                            <button
                                type="button"
                                role="tab"
                                class:on={$mapEditorSelectedToolStore === EditorToolName.EntityEditor}
                                onclick={() => equip(EditorToolName.EntityEditor)}>{$QL.furnitureTab()}</button
                            >
                            <button
                                type="button"
                                role="tab"
                                class:on={$mapEditorSelectedToolStore === EditorToolName.AreaEditor}
                                onclick={() => equip(EditorToolName.AreaEditor)}>{$QL.zonesTab()}</button
                            >
                        </div>
                    {/if}
                {/if}
                {#if $mapEditorSelectedToolStore === EditorToolName.TrashEditor}
                    <TrashEditor />
                {/if}
                {#if $mapEditorSelectedToolStore === EditorToolName.EntityEditor}
                    <EntityEditor />
                {/if}
                {#if $mapEditorSelectedToolStore === EditorToolName.AreaEditor}
                    <AreaEditor />
                {/if}
                {#if $mapEditorSelectedToolStore === EditorToolName.ExploreTheRoom}
                    <Explorer />
                {/if}
            </div>
        {/if}
    </div>
</div>

<style>
    .map-editor {
        top: 0;
        inset-inline-end: 0;
        width: fit-content;
        z-index: 1999;
        pointer-events: auto;
        color: whitesmoke;

        &.WAMSettingsEditor {
            width: 80% !important;
            inset-inline-start: 10%;
            height: 0 !important;
        }

        .sidebar {
            position: relative !important;
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
    }
</style>
