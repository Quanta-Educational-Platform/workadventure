<script lang="ts">
    import { onDestroy, onMount } from "svelte";
    import { QUANTA_UI } from "../../Enum/EnvironmentVariable";
    import type { EnableCameraScene } from "../../Phaser/Login/EnableCameraScene";
    import { EnableCameraSceneName } from "../../Phaser/Login/EnableCameraScene";
    import {
        requestedCameraDeviceIdStore,
        batchGetUserMediaStore,
        cameraListStore,
        localVolumeStore,
        requestedMicrophoneDeviceIdStore,
        microphoneListStore,
        speakerListStore,
        requestedCameraState,
        requestedMicrophoneState,
        speakerSelectedStore,
        localStreamStore,
        rawLocalStreamStore,
        cameraAccessIssueStore,
        microphoneAccessIssueStore,
    } from "../../Stores/MediaStore";
    import type { Game } from "../../Phaser/Game/Game";
    import { LL, locale } from "../../../i18n/i18n-svelte";
    import { myCameraStore, myMicrophoneStore } from "../../Stores/MyMediaStore";
    import { localUserStore } from "../../Connection/LocalUserStore";
    import { gameManager } from "../../Phaser/Game/GameManager";
    import { playSpeakerTestSound } from "../../WebRtc/AudioOutputManager";
    import { cameraPermissionStateStore, microphonePermissionStateStore } from "../../Stores/MediaStatusStore";
    import { QL } from "../../quanta/i18n";
    import Icon from "../../quanta/Icon.svelte";
    import { permissionPromptPending, permissionPromptPlace } from "../../quanta/permissionPrompt";
    import PreJoin from "../../quanta/PreJoin.svelte";
    import { markPrejoinPassed } from "../../quanta/prejoinGate";

    import bgMap from "../images/map-exemple.webp";
    import Button from "../UI/Button.svelte";
    import HorizontalSoundMeterWidget from "./HorizontalSoundMeterWidget.svelte";
    import SelectMicrophone from "./SelectMicrophone.svelte";
    import SelectCamera from "./SelectCamera.svelte";
    import SelectSpeaker from "./SelectSpeaker.svelte";
    import { IconMicrophoneOn, IconCamera } from "@wa-icons";

    interface Props {
        game: Game;
    }

    let { game }: Props = $props();

    let enableCameraScene = $derived(game.scene.getScene(EnableCameraSceneName) as EnableCameraScene);
    const bgColor = gameManager.currentStartedRoom.backgroundColor ?? "#1B2A41";
    const sceneBg = gameManager.currentStartedRoom.backgroundSceneImage ?? bgMap;
    let legals = gameManager.currentStartedRoom?.legals ?? {};

    let selectedCamera: string | undefined = $state(undefined);
    let selectedCameraLabel: string | undefined = $state(undefined);
    let selectedMicrophone: string | undefined = $state(undefined);
    let selectedMicrophoneLabel: string | undefined = $state(undefined);

    // quanta: while the browser asks for the devices, where to answer it.
    const promptPlace = permissionPromptPlace(navigator.userAgent, navigator.maxTouchPoints);
    let permissionPending = $derived(
        QUANTA_UI && permissionPromptPending($cameraPermissionStateStore, $microphonePermissionStateStore),
    );

    let legalStrings: string[] = [];
    if (legals?.termsOfUseUrl) {
        legalStrings.push(
            '<a href="' +
                encodeURI(legals.termsOfUseUrl) +
                '" target="_blank" class="text-white no-underline hover:underline bold hover:text-white">' +
                $LL.login.termsOfUse() +
                "</a>",
        );
    }
    if (legals?.privacyPolicyUrl) {
        legalStrings.push(
            '<a href="' +
                encodeURI(legals.privacyPolicyUrl) +
                '" target="_blank" class="text-white no-underline hover:underline bold hover:text-white">' +
                $LL.login.privacyPolicy() +
                "</a>",
        );
    }
    if (legals?.cookiePolicyUrl) {
        legalStrings.push(
            '<a href="' +
                encodeURI(legals.cookiePolicyUrl) +
                '" target="_blank" class="text-white no-underline hover:underline bold hover:text-white">' +
                $LL.login.cookiePolicy() +
                "</a>",
        );
    }

    let legalString: string | undefined = $state();
    if (legalStrings.length > 0) {
        if (Intl.ListFormat) {
            const formatter = new Intl.ListFormat($locale, { style: "long", type: "conjunction" });
            legalString = formatter.format(legalStrings);
        } else {
            // For old browsers
            legalString = legalStrings.join(", ");
        }
    }

    // quanta: the waiting room's two buttons: what they show is what the room is entered with. Both start off.
    let cameraOn = $state(false);
    let microphoneOn = $state(false);
    let level = $derived.by(() => {
        const spectrum = $localVolumeStore ?? [];
        if (!microphoneOn || spectrum.length === 0) return 0;
        return Math.min(1, spectrum.reduce((sum, value) => sum + value, 0) / spectrum.length / 40);
    });
    const roomName = gameManager.currentStartedRoom?.roomName ?? "";
    const userName = gameManager.getPlayerName() ?? localUserStore.getName() ?? "";

    // A device the browser refuses or does not have turns its button back off; the tile says why.
    // Any other failure (held by another app, not supported) turns the request off without naming a reason.
    let cameraFailed = $state(false);
    let microphoneFailed = $state(false);
    $effect(() => {
        if (($cameraAccessIssueStore || !$requestedCameraState) && cameraOn) {
            cameraOn = false;
            cameraFailed = true;
            requestedCameraState.disableWebcam();
        }
    });
    $effect(() => {
        if (($microphoneAccessIssueStore || !$requestedMicrophoneState) && microphoneOn) {
            microphoneOn = false;
            microphoneFailed = true;
            requestedMicrophoneState.disableMicrophone();
        }
    });

    function toggleCamera() {
        cameraOn = !cameraOn;
        cameraFailed = false;
        if (cameraOn) {
            // Asked again: the browser's answer may have changed since (allowed from the address bar).
            cameraAccessIssueStore.set(null);
            requestedCameraState.enableWebcam();
        } else requestedCameraState.disableWebcam();
    }

    function toggleMicrophone() {
        microphoneOn = !microphoneOn;
        microphoneFailed = false;
        if (microphoneOn) {
            microphoneAccessIssueStore.set(null);
            requestedMicrophoneState.enableMicrophone();
        } else requestedMicrophoneState.disableMicrophone();
    }

    function submit() {
        // Picking a device or "Disable" is applied at click time (see handleSelect*). Re-applying the displayed
        // selection here would turn off a device whose track is not delivered yet, and pin the browser's default device
        // as the preferred one. A saved preferred device is what marks this page as done (see GameManager): "" means
        // no preference, follow the system default.
        localUserStore.setPreferredVideoInputDevice(localUserStore.getPreferredVideoInputDevice() ?? "");
        localUserStore.setPreferredAudioInputDevice(localUserStore.getPreferredAudioInputDevice() ?? "");
        // quanta: the room is entered as the waiting room's two buttons show (both start off, quanta/joinMedia.ts).
        if (QUANTA_UI) {
            batchGetUserMediaStore.startBatch();
            if (cameraOn) requestedCameraState.enableWebcam();
            else requestedCameraState.disableWebcam();
            if (microphoneOn) requestedMicrophoneState.enableMicrophone();
            else requestedMicrophoneState.disableMicrophone();
            batchGetUserMediaStore.commitChanges();
            markPrejoinPassed();
        }
        enableCameraScene.login();
    }

    function srcObject(node: HTMLVideoElement, stream: MediaStream) {
        node.srcObject = stream;
        return {
            update(newStream: MediaStream) {
                if (node.srcObject != newStream) {
                    node.srcObject = newStream;
                }
            },
        };
    }

    // The devices in use, read from the unprocessed stream: noise suppression and camera backgrounds replace its tracks
    // with processed ones, whose deviceId names no device in the lists.
    const unsubscribeRawLocalStreamStore = rawLocalStreamStore.subscribe((value) => {
        const rawStream = value.type === "success" ? value.stream : undefined;
        const videoTrack = rawStream?.getVideoTracks()[0];
        selectedCamera = videoTrack?.getSettings().deviceId;
        selectedCameraLabel = videoTrack?.label;
        const audioTrack = rawStream?.getAudioTracks()[0];
        selectedMicrophone = audioTrack?.getSettings().deviceId;
        selectedMicrophoneLabel = audioTrack?.label;
    });

    onDestroy(() => {
        unsubscribeRawLocalStreamStore();
    });

    onMount(() => {
        // quanta: the waiting room starts quiet; its buttons turn the camera and microphone on. The devices are
        // allowed here (as the stock page does), only not asked for yet.
        if (QUANTA_UI) {
            batchGetUserMediaStore.startBatch();
            myCameraStore.set(true);
            myMicrophoneStore.set(true);
            requestedCameraState.disableWebcam();
            requestedMicrophoneState.disableMicrophone();
            batchGetUserMediaStore.commitChanges();
            return;
        }
        //init the component to enable webcam and microphone
        batchGetUserMediaStore.startBatch();
        myCameraStore.set(true);
        myMicrophoneStore.set(true);
        requestedCameraState.enableWebcam();

        requestedMicrophoneState.enableMicrophone();

        batchGetUserMediaStore.commitChanges();
    });

    function handleSelectCamera(deviceId: string | undefined) {
        selectCamera(deviceId);
    }

    function handleSelectMicrophone(device: string | undefined) {
        selectMicrophone(device);
    }

    function handleSelectSpeaker(deviceId: string | undefined) {
        selectSpeaker(deviceId);
    }

    function selectCamera(newCameraSelected: string | undefined = undefined) {
        selectedCamera = newCameraSelected;
        if (!selectedCamera) {
            localUserStore.setPreferredVideoInputDevice("");
            requestedCameraState.disableWebcam();
            return;
        }
        requestedCameraState.enableWebcam();
        requestedCameraDeviceIdStore.set(selectedCamera);
        localUserStore.setPreferredVideoInputDevice(selectedCamera);
    }

    function selectMicrophone(newMicrophoneSelected: string | undefined = undefined) {
        selectedMicrophone = newMicrophoneSelected;
        if (!selectedMicrophone) {
            localUserStore.setPreferredAudioInputDevice("");
            requestedMicrophoneState.disableMicrophone();
            return;
        }
        requestedMicrophoneState.enableMicrophone();
        requestedMicrophoneDeviceIdStore.set(selectedMicrophone);
        localUserStore.setPreferredAudioInputDevice(selectedMicrophone);
    }

    function selectSpeaker(deviceId: string | undefined) {
        localUserStore.setSpeakerDeviceId(deviceId ?? "");
        speakerSelectedStore.set(deviceId);
    }

    function playSoundClick() {
        playSpeakerTestSound().catch((e) => console.error(e));
    }
    /* eslint-disable svelte/no-at-html-tags */
</script>

{#if QUANTA_UI}
    <PreJoin
        {roomName}
        {userName}
        stream={$localStreamStore.type === "success" ? $localStreamStore.stream : undefined}
        {cameraOn}
        {microphoneOn}
        {level}
        cameraIssue={$cameraAccessIssueStore ?? (cameraFailed ? "failed" : null)}
        microphoneIssue={$microphoneAccessIssueStore ?? (microphoneFailed ? "failed" : null)}
        cameras={$cameraListStore ?? []}
        microphones={$microphoneListStore ?? []}
        speakers={$speakerListStore ?? []}
        cameraId={selectedCamera ?? localUserStore.getPreferredVideoInputDevice()}
        microphoneId={selectedMicrophone ?? localUserStore.getPreferredAudioInputDevice()}
        speakerId={$speakerSelectedStore}
        permissionHint={permissionPending && (cameraOn || microphoneOn) && $localStreamStore.type !== "success"
            ? promptPlace === "addressBar"
                ? $QL.permissionPromptAddressBar()
                : $QL.permissionPromptDialog()
            : null}
        ontogglecamera={toggleCamera}
        ontogglemicrophone={toggleMicrophone}
        onselectcamera={(id) => {
            cameraOn = true;
            cameraFailed = false;
            handleSelectCamera(id);
        }}
        onselectmicrophone={(id) => {
            microphoneOn = true;
            microphoneFailed = false;
            handleSelectMicrophone(id);
        }}
        onselectspeaker={handleSelectSpeaker}
        onjoin={submit}
    />
{:else}
<form
    class="enableCameraScene pointer-events-auto relative z-30 m-0 px-2"
    onsubmit={(event) => {
        event.preventDefault();
        submit();
    }}
>
    <section class="flex min-h-dvh">
        <div
            class="text-white justify-center items-center overflow-hidden w-[100vw] container flex flex-col min-h-dvh pb-42 md:pb-36 pt-8 lg:pt-0 relative"
        >
            <section class="mb-4 text-center">
                <h2 class="h4">{$LL.camera.enable.title()}</h2>
                <p class="opacity-50 w-2/3 m-auto pt-2 hidden md:block">
                    {$LL.camera.enable.start()}
                </p>
                {#if permissionPending}
                    <p
                        class="mx-auto mt-4 flex w-fit max-w-full items-center gap-2 rounded-full bg-white px-4 py-2 text-start text-sm font-medium text-contrast"
                        role="status"
                        data-testid="quanta-permission-prompt-hint"
                    >
                        {#if promptPlace === "addressBar"}
                            <span class="flex shrink-0"><Icon name="arrowUpLeft" size={18} /></span>
                        {/if}
                        <span>
                            {promptPlace === "addressBar"
                                ? $QL.permissionPromptAddressBar()
                                : $QL.permissionPromptDialog()}
                        </span>
                    </p>
                {/if}
            </section>

            <div
                class="flex md:flex-wrap flex-col gap-4 w-full items-center justify-center lg:flex-row lg:items-stretch lg:px-4 lg:pb-4"
            >
                <!-- MICROPHONE -->

                <SelectMicrophone
                    onselectdevice={handleSelectMicrophone}
                    deviceList={$microphoneListStore ?? []}
                    selectedDevice={selectedMicrophone}
                    selectedLabel={selectedMicrophoneLabel}
                >
                    {#snippet icon()}
                        <IconMicrophoneOn font-size="24" />
                    {/snippet}
                    {#snippet title()}
                        <span>{$LL.actionbar.subtitle.microphone()}</span>
                    {/snippet}
                    {#snippet widget()}
                        <div class="absolute top-4 start-0 flex justify-center w-full">
                            <HorizontalSoundMeterWidget spectrum={$localVolumeStore} />
                        </div>
                    {/snippet}
                </SelectMicrophone>

                <!-- CAMERA -->
                <SelectCamera
                    onselectdevice={handleSelectCamera}
                    deviceList={$cameraListStore ?? []}
                    selectedDevice={selectedCamera}
                    selectedLabel={selectedCameraLabel}
                >
                    {#snippet icon()}
                        <IconCamera font-size="24" />
                    {/snippet}
                    {#snippet title()}
                        <!-- quanta: "Camera" beside "Microphone", the Edit button beside it says the rest -->
                        <span>{QUANTA_UI ? $LL.actionbar.subtitle.camera() : $LL.camera.editCam()}</span>
                    {/snippet}
                    {#snippet widget()}
                        <span>
                            {#if selectedCamera !== undefined && $localStreamStore.type === "success" && $localStreamStore.stream}
                                <video
                                    class="myCamVideoSetup bg-contrast/80 backdrop-blur flex items-center justify-center w-full aspect-video overflow-hidden scale-x-[-1]"
                                    use:srcObject={$localStreamStore.stream}
                                    autoplay
                                    muted
                                    playsinline
                                ></video>
                            {:else}
                                <div
                                    class="webrtcsetup flex items-center justify-center w-full aspect-video rounded-lg overflow-hidden bg-contrast"
                                >
                                    {$LL.camera.my.loading()}
                                </div>
                            {/if}
                        </span>
                    {/snippet}
                </SelectCamera>

                <!-- SPEAKER -->
                {#if $speakerSelectedStore != undefined && $speakerListStore && $speakerListStore.length > 0}
                    <SelectSpeaker
                        onplaysound={playSoundClick}
                        onselectdevice={handleSelectSpeaker}
                        deviceList={$speakerListStore ?? []}
                        selectedDevice={$speakerSelectedStore}
                    />
                {/if}
            </div>
            <div
                class="fixed bottom-0 start-0 !w-[100vw] bg-contrast/80 backdrop-blur-md border border-solid border-t border-b-0 border-x-0 border-white/10"
            >
                <section
                    class="container m-auto p-4 flex flex-col-reverse md:flex-row items-center justify-center space-y-2 md:space-y-0 md:space-x-4"
                >
                    <Button type="submit" variant="light" appearance="ghost" size="lg" class="w-full md:w-1/2 hidden">
                        {$LL.actionbar.cancel()}
                    </Button>
                    <!-- TODO ACTION -->
                    <Button type="submit" variant="secondary" size="lg" class="w-full md:w-1/2 block">
                        {$LL.menu.settings.save()}
                    </Button>
                </section>
                {#if legalString}
                    <section class="terms-and-conditions h-fit z-40 text-center w-full">
                        <a style="display: none;" href="traduction">Need for traduction</a>
                        <p class="text-white text-xs italic opacity-50">
                            {@html $LL.login.terms({
                                links: legalString,
                            })}
                        </p>
                    </section>
                {/if}
            </div>
        </div>
    </section>
</form>
<div class="fixed start-0 top-0 w-dvw h-dvh bg-cover z-10" style="background-image: url('{sceneBg}');"></div>
<div class="fixed start-0 top-0 w-dvw h-dvh bg-contrast/80 z-20" style="background-color: '{bgColor}';"></div>
{/if}

<style>
    .enableCameraScene {
        h2 {
            margin: 1px;
        }

        section.text-center {
            text-align: center;
        }
    }
</style>
