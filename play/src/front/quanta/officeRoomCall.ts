// quanta: the office's megaphone. The office's floor is one call (its meeting area), so everyone who comes in hears
// everyone, as if all were on a megaphone; switching it off leaves that call for the room's usual small groups of
// whoever stands near, and switching it on again rejoins. On again each time the room is entered.
import { writable } from "svelte/store";

/** Whether this person is in the office's whole-room call. */
export const officeRoomCallStore = writable(true);
/** Whether they stand in an office's call area, where the switch applies (the dock shows it only then). */
export const officeRoomCallAvailableStore = writable(false);
