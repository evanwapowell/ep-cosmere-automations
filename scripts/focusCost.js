/**
 * Vigilant Stance: Dodge and Reactive Strike cost 1 less focus.
 *
 * The system's `item.use()` (cosmere-rpg 3.1.2 and 3.2.2) fires `preUseItem` and then, in the same synchronous
 * stretch, reads `system.activation.consumption`: to see whether there is a cost, and to copy it into the "spend
 * focus" dialog. So the hook swaps in a cheaper list and a microtask puts the real one back as soon as that stretch
 * is over. Nothing is saved, and unlike a refund it also works with no focus left.
 */
import { postLine } from './chat.js';
import { MODES, SYSTEM_ID } from './constants.js';
import { discounted, focusDiscount } from './logic/focusCost.js';
import { stanceMode } from './settings.js';
import { actorName, esc, safe, t } from './util.js';

/** Uuids of items whose use in progress got the discount. */
const pending = new Set();

export function registerFocusCostHooks() {
    Hooks.on(`${SYSTEM_ID}.preUseItem`, safe('preUseItem (focus cost)', onPreUseItem));
    Hooks.on(`${SYSTEM_ID}.useItem`, safe('useItem (focus cost)', onUseItem));
}

function discountFor(item, options) {
    const actor = options?.actor ?? item?.actor;
    if (!actor?.isOwner) return null;
    const discount = focusDiscount(actor.getFlag(SYSTEM_ID, 'mode.stance'), item?.system?.id);
    return discount ? { ...discount, actor } : null;
}

function onPreUseItem(item, options) {
    pending.delete(item?.uuid);
    if (stanceMode() !== MODES.FULL) return;
    const discount = discountFor(item, options);
    const activation = item?.system?.activation;
    if (!discount || !activation) return;
    const original = activation.consumption;
    const cheaper = discounted(original, discount.less);
    if (!cheaper) return;
    activation.consumption = cheaper;
    queueMicrotask(() => {
        activation.consumption = original;
    });
    pending.add(item.uuid);
}

async function onUseItem(item, options) {
    const reduced = pending.delete(item?.uuid);
    const mode = stanceMode();
    if (!reduced && mode !== MODES.REMIND) return;
    const discount = discountFor(item, options);
    if (!discount || (!reduced && !discounted(item.system.activation?.consumption, discount.less))) return;
    const data = { actor: `<b>${esc(actorName(discount.actor))}</b>`, stance: `<b>${esc(discount.stance)}</b>`, action: `<b>${esc(item.name)}</b>`, less: discount.less };
    await postLine(
        discount.actor,
        t('chat.focusDiscount', data, '{actor} is in {stance}: {action} costs {less} less focus.'),
        reduced ? {} : { reminder: t('chat.focusDiscountHint', { less: discount.less }, 'Give {less} focus back by hand (stances are in remind-only mode).') },
    );
}
