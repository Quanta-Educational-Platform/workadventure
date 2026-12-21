<script lang="ts">
    import { mapEditorEntityModeStore } from "../../../Stores/MapEditorStore";
    import { QUANTA_UI } from "../../../Enum/EnvironmentVariable";
    import FurniturePanel from "../../../quanta/FurniturePanel.svelte";
    import PieceBar from "../../../quanta/PieceBar.svelte";
    import EntityEditorPicker from "./EntityEditorPicker.svelte";
    import EntityPropertiesEditor from "./EntityPropertiesEditor.svelte";
</script>

{#if QUANTA_UI}
    <!-- quanta: the catalogue stays while a placed piece is selected; that piece gets its own bar on the map. -->
    <FurniturePanel />
    {#if $mapEditorEntityModeStore === "EDIT"}
        <PieceBar />
    {/if}
{:else}
    {#if $mapEditorEntityModeStore === "ADD"}
        <EntityEditorPicker />
    {/if}
    {#if $mapEditorEntityModeStore === "EDIT"}
        <EntityPropertiesEditor />
    {/if}
{/if}
