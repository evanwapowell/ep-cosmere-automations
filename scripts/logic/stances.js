/**
 * Stance helpers. Pure functions, no Foundry globals.
 *
 * In the system, a stance is a talent with `system.modality: 'stance'`. In some data its activation cost sits
 * on an action the talent grants (e.g. action `stone-stance` from talent `stonestance`); using that action does
 * not call `actor.setMode`, so the stance's effects never switch on. These helpers find the talent behind an
 * action. In other data (the Stormlight Handbook talents in a live world, 2026-11-25) there is no such action
 * and the talent itself is listed as usable on the sheet: see `talentMode`.
 * In the system's own Heroic Paths data (3.1 and 3.2) the talent holds a nested action that carries the modality
 * itself, so the system switches the mode; one of them (Vinestance) has the modality on that action only, and the
 * system then never finds the talent's effect: see `modeItem` and `strayEffectUpdates`.
 */

/** Lowercase, letters and digits only: `stone-stance` and `Stonestance` both become `stonestance`. */
export function normalizeId(id) {
    return String(id ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * The relationships stored on an item, as a plain array (the system keeps them in a collection field).
 * @param {unknown} relationships
 */
export function relationshipList(relationships) {
    if (!relationships) return [];
    if (Array.isArray(relationships)) return relationships;
    if (Array.isArray(relationships.contents)) return relationships.contents;
    if (typeof relationships[Symbol.iterator] === 'function') return [...relationships];
    if (typeof relationships === 'object') return Object.values(relationships);
    return [];
}

/** The items held inside an item (the system's nested actions), as a plain array. */
export function nestedItems(item) {
    return [...(item?.items?.contents ?? item?.items ?? [])];
}

/** The nested action of a talent that switches a mode on, if any. */
function modeAction(talent) {
    return nestedItems(talent).find((i) => i?.system?.modality && i.system.id) ?? null;
}

/**
 * Find the modality talent an action belongs to.
 * First the talent the action sits in, then the system's item relationship (the granting talent is the action's
 * parent), then matching ids (`stone-stance` ↔ `stonestance`).
 * @param {{system: {id?: string, modality?: string, relationships?: unknown}}} action
 * @param {{id: string, uuid?: string, type: string, system: {id?: string, modality?: string}}[]} items the actor's items
 * @returns {object | null} the talent, or null
 */
export function findModalityTalent(action, items) {
    if (!action?.system || action.system.modality) return null; // the system handles items with their own modality
    const talents = items.filter((item) => item?.type === 'talent' && item.system?.modality);
    if (!talents.length) return null;
    if (action.parent && talents.includes(action.parent)) return action.parent;

    for (const rel of relationshipList(action.system.relationships)) {
        if (rel?.type !== 'parent') continue;
        const uuid = String(rel.uuid ?? '');
        const talent = talents.find((t) => (t.uuid && t.uuid === uuid) || (t.id && uuid.endsWith(`Item.${t.id}`)));
        if (talent) return talent;
    }

    const actionId = normalizeId(action.system.id);
    if (!actionId) return null;
    return talents.find((t) => normalizeId(t.system.id) === actionId) ?? null;
}

/**
 * The mode a talent switches on when it is used itself: `{modality, id}`, or null for anything that is not a
 * talent with a mode (its own, or that of its nested action). The system does nothing but post a card for a talent
 * used from the sheet, and its `item.use()` returns null for every non-action, unless the module handles it.
 * @param {{type?: string, system?: {id?: string, modality?: string}, items?: Iterable<object>}} item
 */
export function talentMode(item) {
    if (item?.type !== 'talent') return null;
    const { modality, id } = item.system ?? {};
    if (modality && id) return { modality, id };
    const action = modeAction(item);
    return action ? { modality: action.system.modality, id: action.system.id } : null;
}

/**
 * The item that stands for an actor's current mode: the talent, even when only its nested action has the modality.
 * @param {Iterable<object>} items the actor's items
 * @param {string} modality
 * @param {string | null | undefined} modeId the mode's id (the system's `mode.<modality>` flag)
 * @returns {object | null}
 */
export function modeItem(items, modality, modeId) {
    if (!modeId) return null;
    const matches = (i) => i?.system?.modality === modality && i.system.id === modeId;
    const list = [...(items ?? [])];
    return (
        list.find((i) => i.type === 'talent' && matches(i)) ??
        list.find((i) => i.type === 'talent' && nestedItems(i).some(matches)) ??
        list.find(matches) ??
        null
    );
}

/**
 * Effects the system's `setMode` misses: it only looks at effects whose own item has the modality, so the effects of
 * a talent whose nested action alone has it stay off for good. What to change so they follow the mode.
 * @param {Iterable<object>} items the actor's items
 * @param {string} modality
 * @param {string | null | undefined} modeId the current mode's id
 * @returns {{effect: object, disabled: boolean}[]}
 */
export function strayEffectUpdates(items, modality, modeId) {
    const out = [];
    for (const talent of items ?? []) {
        if (talent?.type !== 'talent' || talent.system?.modality) continue;
        const actions = nestedItems(talent).filter((i) => i?.system?.modality === modality && i.system.id);
        if (!actions.length) continue;
        const disabled = !actions.some((a) => a.system.id === modeId);
        for (const effect of talent.effects ?? []) {
            if (effect.transfer !== false && !!effect.disabled !== disabled) out.push({ effect, disabled });
        }
    }
    return out;
}

/** Whether a mode id means "no stance" (the handbook's End Stance talent). */
export function isEndStance(modeId) {
    return normalizeId(modeId) === 'endstance';
}
