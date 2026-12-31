/** Vigilant Stance: cheaper Dodge and Reactive Strike, against a fake of the system's `item.use()`. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { discounted, focusDiscount } from '../scripts/logic/focusCost.js';
import { FakeActor, FakeItem, flush, Hooks, installFakeFoundry } from './fake-foundry.js';

const env = installFakeFoundry({ settings: { stances: 'full', actionEffects: 'off' } }); // off: Dodge's own line is not under test
await import('../scripts/main.js');
Hooks.callAll('init');
Hooks.callAll('setup');

const cost = (min, max = min, resource = 'foc') => ({
    type: 'resource',
    resource,
    value: { min, max },
    clone(changes = {}) {
        return { ...this, value: { ...this.value, ...changes.value } };
    },
});
const action = (id, consumption = [cost(1)]) => new FakeItem({ id: `A-${id}`, type: 'action', name: id, system: { id, activation: { consumption } } });
const vigilant = () => {
    const nested = new FakeItem({ id: 'A-v', type: 'action', name: 'Vigilant Stance', system: { id: 'vigilant-stance', modality: 'stance' } });
    return new FakeItem({ id: 'T-v', type: 'talent', name: 'Vigilant Stance', system: { id: 'vigilant-stance', modality: 'stance' }, items: [nested] });
};
const flame = () => new FakeItem({ id: 'T-f', type: 'talent', name: 'Flamestance', system: { id: 'flamestance', modality: 'stance' } });

/** Like the system: the cost is read synchronously after the pre-use hook; the dialog is awaited after that. */
async function use(actor, item, focus = { value: 3 }) {
    if (!Hooks.call('cosmere-rpg.preUseItem', item, { actor })) return 'stopped';
    const costs = item.system.activation.consumption.map((c) => c.clone());
    if (costs.length) await null; // the dialog
    const total = costs.filter((c) => c.resource === 'foc').reduce((n, c) => n + c.value.min, 0);
    if (total > focus.value) return 'not enough';
    focus.value -= total;
    Hooks.callAll('cosmere-rpg.useItem', item, { actor });
    await flush();
    return total;
}

test('in Vigilant Stance, Dodge and Reactive Strike cost no focus, even with none left; other actions do', async () => {
    const [talent, dodge, strike, other] = [vigilant(), action('dodge'), action('reactive_strike'), action('decide')];
    const kal = new FakeActor({ name: 'Kal', items: [talent, flame(), dodge, strike, other] });
    assert.equal(await use(kal, dodge), 1, 'out of the stance: the normal cost');

    await kal.useItem(talent);
    await flush();
    assert.equal(kal.effects.find((e) => e.statuses.has('ep-stance'))?.name, 'Stance: Vigilant Stance');
    const before = env.chat.length;
    assert.equal(await use(kal, dodge, { value: 0 }), 0);
    assert.equal(await use(kal, strike), 0);
    assert.equal(env.chat.length, before + 2, 'a line each');
    assert.match(env.chat.at(-1).content, /Vigilant Stance.*costs 1 less focus/);
    assert.equal(await use(kal, other), 1);
    assert.equal(dodge.system.activation.consumption[0].value.min, 1, 'the item itself keeps its cost');

    await kal.useItem(kal.items.get('T-f'));
    await flush();
    assert.match(env.chat.at(-1).content, /From Vigilant Stance: entering it takes no action/);
    assert.equal(await use(kal, dodge), 1, 'in another stance: the normal cost');
});

test('the real cost is back even when another module stops the use', async () => {
    const [talent, dodge] = [vigilant(), action('dodge')];
    const kal = new FakeActor({ name: 'Kal', items: [talent, dodge] });
    await kal.useItem(talent);
    await flush();
    Hooks.call('cosmere-rpg.preUseItem', dodge, { actor: kal });
    assert.equal(dodge.system.activation.consumption.length, 0);
    await null;
    assert.equal(dodge.system.activation.consumption.length, 1);
});

test('remind only: the cost stays, a line says to give 1 back; off: nothing', async () => {
    const dodge = action('dodge');
    const kal = new FakeActor({ name: 'Kal', items: [vigilant(), dodge] });
    await kal.setMode('stance', 'vigilant-stance'); // the system switches the mode whatever our setting
    await flush();
    try {
        env.settings.set('stances', 'remind');
        assert.equal(await use(kal, dodge), 1);
        assert.match(env.chat.at(-1).content, /Give 1 focus back by hand/);
        env.settings.set('stances', 'off');
        const before = env.chat.length;
        assert.equal(await use(kal, dodge), 1);
        assert.equal(env.chat.length, before);
    } finally {
        env.settings.set('stances', 'full');
    }
});

test('the logic: ids in either spelling; only focus is lowered; never below 0; no upper limit stays so', () => {
    assert.deepEqual(focusDiscount('vigilant-stance', 'reactive-strike'), { less: 1, stance: 'Vigilant Stance' });
    assert.equal(focusDiscount('flamestance', 'dodge'), null);
    assert.equal(focusDiscount(null, 'dodge'), null);
    const values = (list) => list?.map((c) => [c.resource, c.value.min, c.value.max]);
    assert.deepEqual(values(discounted([cost(2), cost(1, 1, 'inv')], 1)), [['foc', 1, 1], ['inv', 1, 1]]);
    assert.deepEqual(values(discounted([cost(1, 3)], 1)), [['foc', 0, 2]]);
    assert.deepEqual(values(discounted([cost(1, -1)], 1)), [['foc', 0, -1]]);
    assert.deepEqual(discounted([cost(1)], 1), []);
    assert.equal(discounted([cost(1, 1, 'inv')], 1), null);
    assert.equal(discounted([], 1), null);
});
