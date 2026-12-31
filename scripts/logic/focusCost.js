/** Stances that make actions cost less focus (Vigilant Stance). Pure functions, no Foundry globals. */
import { STANCES } from '../../data/stances.js';
import { normalizeId } from './stances.js';

/** The table entry of a stance, by its mode id, or null. */
export const stanceInfo = (stanceId) => STANCES[normalizeId(stanceId)] ?? null;

/**
 * The discount an action gets in a stance.
 * @param {string | null | undefined} stanceId the actor's `mode.stance` flag
 * @param {string | undefined} actionId the action's `system.id`
 * @returns {{less: number, stance: string} | null} stance: its name
 */
export function focusDiscount(stanceId, actionId) {
    const info = stanceInfo(stanceId);
    if (!info?.focusDiscount?.actions.includes(normalizeId(actionId))) return null;
    return { less: info.focusDiscount.less, stance: info.name };
}

/**
 * An action's consumption list with its focus cost lowered; a focus cost that reaches 0 is left out, so the system
 * neither asks for it nor charges it. The list and its entries are not changed.
 * @param {{type: string, resource?: string, value: {min: number, max: number}, clone: (changes: object) => object}[]} consumption
 *   the system's `activation.consumption` (max -1: no upper limit)
 * @param {number} less
 * @returns {object[] | null} null when it costs no focus
 */
export function discounted(consumption, less) {
    const list = [...(consumption ?? [])];
    const index = list.findIndex((c) => c?.type === 'resource' && c.resource === 'foc' && c.value?.max !== 0);
    if (index < 0) return null;
    const { min, max } = list[index].value;
    const value = { min: Math.max(0, min - less), max: max === -1 ? -1 : Math.max(0, max - less) };
    list.splice(index, 1, ...(value.max === 0 ? [] : [list[index].clone({ value })]));
    return list;
}
