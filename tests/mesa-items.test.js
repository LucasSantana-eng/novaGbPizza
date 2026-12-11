const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('        async function removerItemMesa(');
const end = html.indexOf('        function adicionarItensMesa(', start);
assert.ok(start !== -1 && end !== -1);

function setup(orders, options = {}) {
    const messages = [];
    let saves = 0;
    let renders = 0;
    const context = {
        S: { orders },
        window: { GabryelleMesa: require('../mesa-conta-compartilhada.js') },
        selectedMesa: 2,
        mesaItemUpdatePending: false,
        currentUser: { name: 'Garçom' },
        supabaseClient: options.online ? {} : null,
        qzSettings: { options: { printCancellation: false } },
        isOrderOpen: order => !order.paid && order.status !== 'CANCELADO',
        confirm: () => options.confirm !== false,
        syncSharedState: options.sync || (async () => true),
        renderAll(persist) { assert.equal(persist, false); renders++; },
        save: async () => { saves++; return options.saved !== false; },
        toast: message => messages.push(message),
        printThermal() { throw new Error('Unexpected print'); }
    };
    vm.runInNewContext(`${html.slice(start, end)}\nthis.remove = removerItemMesa;`, context);
    return { context, messages, saves: () => saves, renders: () => renders };
}

function order(overrides = {}) {
    return {
        id: 1, type: 'MESA', mesa: 2, status: 'PENDENTE', paid: false,
        items: [{ name: 'Pizza', qty: 2, price: 20 }, { name: 'Suco', qty: 1, price: 10 }],
        sub: 50, svc: 5, svcPct: 10, taxa: 0, total: 55,
        ...overrides
    };
}

function setupReopen(options = {}) {
    const paidAt = 123456;
    const orders = [
        order({ id: 1, status: 'PRONTO', paid: true, paidAt, total: 40, svc: 0, discount: 5, removedService: 5, pay: 'PIX + Dinheiro', paymentDetails: [{ method: 'PIX', amount: 15 }, { method: 'Dinheiro', amount: 25 }] }),
        order({ id: 2, status: 'PRONTO', paid: true, paidAt, total: 22, svc: 2, discount: 0, pay: 'PIX' })
    ];
    const mov = (id, value) => ({ type: 'Venda', orderType: 'MESA', orderId: id, desc: `Pedido Nº ${id} (Mesa 2)`, t: paidAt, v: value });
    const messages = [], confirmations = [];
    const context = {
        S: { orders, caixa: { id: 1, status: 'ABERTO', movs: [mov(1, 15), mov(1, 25), mov(2, 22)] }, caixaHistory: [] },
        currentUser: { name: 'Caixa' }, canHandleOnlineOrders: () => true,
        orderCancellationPending: false, deliveryDispatchPending: false, cashStatusSyncPending: false,
        paymentSaving: false, deliveryEditPending: false, supabaseClient: options.online ? {} : null,
        caixaAberto: () => context.S.caixa.status === 'ABERTO',
        isOrderOpen: item => !item.paid && item.status !== 'CANCELADO',
        confirm: text => { confirmations.push(text); return options.confirm !== false; },
        syncSharedState: async () => true, save: async () => options.saved !== false,
        renderAll() {}, clearTablePreview() {}, toast: message => messages.push(message)
    };
    const first = html.indexOf('        async function reopenTable(');
    const last = html.indexOf('        async function cancelOrderAsync(', first);
    assert.ok(first !== -1 && last !== -1);
    vm.runInNewContext(`${html.slice(first, last)}\nthis.reopenTable = reopenTable;`, context);
    return { context, orders, messages, confirmations };
}

function setupTransfer(options = {}) {
    const orders = [
        order({ id: 1, tableBatches: [{ id: 'b1', status: 'PENDENTE', by: 'Ana' }] }),
        order({ id: 2, status: 'PRONTO', total: 22, svc: 2 }),
        order({ id: 3, mesa: 3, paid: true, status: 'PRONTO' })
    ];
    const messages = [], confirmations = [], cleared = [];
    let saves = 0;
    const context = {
        S: { orders }, TABLE_COUNT: 50, currentUser: { name: 'Caixa' }, selectedMesa: 2,
        mesaTransferPending: false, mesaItemUpdatePending: false, kdsTableUpdatePending: false,
        paymentSaving: false, orderCancellationPending: false, cashStatusSyncPending: false,
        deliveryEditPending: false, pendingPaymentTarget: null, supabaseClient: options.online ? {} : null,
        isOrderOpen: entry => !entry.paid && entry.status !== 'CANCELADO',
        mesaOrders: number => context.S.orders.filter(entry => entry.type === 'MESA' && Number(entry.mesa) === number && context.isOrderOpen(entry)),
        confirm: text => { confirmations.push(text); return options.confirm !== false; },
        syncSharedState: async () => true,
        save: async () => { saves++; return options.saved !== false; },
        renderAll() {}, clearTablePreview: number => cleared.push(number),
        toast: message => messages.push(message),
        printThermal() { throw new Error('Transferência não deve imprimir'); }
    };
    const first = html.indexOf('        async function transferirMesa(');
    const last = html.indexOf('        async function removerItemMesa(', first);
    assert.ok(first !== -1 && last !== -1);
    vm.runInNewContext(`${html.slice(first, last)}\nthis.transferirMesa = transferirMesa;`, context);
    return { context, orders, messages, confirmations, cleared, saves: () => saves };
}

test('transfere todos os pedidos abertos para mesa livre sem mudar valores, itens ou cozinha', async () => {
    const env = setupTransfer();
    const batches = JSON.stringify(env.orders[0].tableBatches);
    const items = JSON.stringify(env.orders[0].items);
    await env.context.transferirMesa(2, '3');
    assert.deepEqual(env.orders.map(entry => entry.mesa), [3, 3, 3]);
    assert.equal(env.orders[0].total, 55);
    assert.equal(env.orders[1].total, 22);
    assert.equal(env.orders[0].status, 'PENDENTE');
    assert.equal(JSON.stringify(env.orders[0].items), items);
    assert.equal(JSON.stringify(env.orders[0].tableBatches), batches);
    assert.equal(env.orders[0].tableTransferHistory[0].from, 2);
    assert.equal(env.orders[0].tableTransferHistory[0].to, 3);
    assert.equal(env.orders[0].tableTransferHistory[0].by, 'Caixa');
    assert.equal(env.orders[2].tableTransferHistory, undefined);
    assert.equal(env.context.selectedMesa, 3);
    assert.deepEqual(env.cleared, [2, 3]);
    assert.match(env.confirmations[0], /não serão reimpressas/);
    assert.match(env.messages.at(-1), /Avise a cozinha/);
    assert.equal(env.saves(), 1);
});

test('impede transferência para mesa ocupada, destino inválido ou origem vazia', async () => {
    for (const [source, destination, change] of [
        [2, '2', () => {}], [2, '', () => {}], [2, '51', () => {}],
        [4, '3', () => {}], [2, '3', env => env.context.S.orders.push(order({ id: 4, mesa: 3 }))]
    ]) {
        const env = setupTransfer();
        change(env);
        await env.context.transferirMesa(source, destination);
        assert.equal(env.orders[0].mesa, 2);
        assert.equal(env.saves(), 0);
        assert.ok(env.messages.length);
    }
});

test('transferência rejeita dados alterados e não confirma erro ao salvar', async () => {
    const declined = setupTransfer({ confirm: false });
    await declined.context.transferirMesa(2, '3');
    assert.equal(declined.saves(), 0);
    const occupied = setupTransfer({ online: true });
    occupied.context.syncSharedState = async () => {
        occupied.context.S.orders.push(order({ id: 4, mesa: 3 }));
        return true;
    };
    await occupied.context.transferirMesa(2, '3');
    assert.equal(occupied.orders[0].mesa, 2);
    assert.equal(occupied.saves(), 0);
    assert.match(occupied.messages[0], /alterada/);
    const failed = setupTransfer({ saved: false });
    await failed.context.transferirMesa(2, '3');
    assert.equal(failed.orders[0].mesa, 2);
    assert.equal(failed.orders[0].tableTransferHistory, undefined);
    assert.equal(failed.context.mesaTransferPending, false);
    assert.match(failed.messages[0], /Não foi possível confirmar/);
});

test('transferência atualiza os pedidos sincronizados sem novas impressões', async () => {
    const env = setupTransfer({ online: true });
    env.context.syncSharedState = async () => {
        env.context.S = JSON.parse(JSON.stringify(env.context.S));
        return true;
    };
    await env.context.transferirMesa(2, '3');
    assert.equal(env.context.S.orders[0].mesa, 3);
    assert.equal(env.context.S.orders[1].mesa, 3);
    assert.equal(env.orders[0].mesa, 2);
});

test('impede outra transferência enquanto a primeira aguarda confirmação', async () => {
    const env = setupTransfer();
    let finish;
    env.context.save = () => new Promise(resolve => { finish = resolve; });
    const first = env.context.transferirMesa(2, '3');
    await env.context.transferirMesa(3, '4');
    assert.match(env.messages[0], /operação em andamento/);
    finish(true);
    await first;
    assert.equal(env.orders[0].mesa, 3);
    assert.equal(env.context.mesaTransferPending, false);
});

test('grava a mesa de destino e o histórico no armazenamento local', async () => {
    const env = setupTransfer();
    const stored = new Map();
    Object.assign(env.context, {
        sharedStateWriteBlocked: false, sharedStateSaveCount: 0,
        KEY: 'gp_state_v1',
        localStorage: { setItem: (key, value) => stored.set(key, value) }
    });
    const first = html.indexOf('        async function save()');
    const last = html.indexOf('        async function persistCashStatusForOnlineOrders()', first);
    assert.ok(first !== -1 && last !== -1);
    vm.runInNewContext(`${html.slice(first, last)}\nthis.save = save;`, env.context);
    await env.context.transferirMesa(2, '3');
    const saved = JSON.parse(stored.get('gp_state_v1'));
    assert.equal(saved.orders[0].mesa, 3);
    assert.equal(saved.orders[0].tableTransferHistory[0].to, 3);
    assert.equal(saved.orders[1].mesa, 3);
});

test('detalhes da mesa oferecem somente destinos livres', () => {
    const env = setupTransfer();
    env.context.S.orders.push(order({ id: 4, mesa: 4 }));
    const panel = {};
    Object.assign(env.context, {
        $: id => id === 'mesa-details' ? panel : null,
        window: { GabryelleMesa: require('../mesa-conta-compartilhada.js') },
        orderAgeMinutes: () => 0, orderCreatedAt: () => 1,
        ORDER_DELAY_MINUTES: 60, formatOrderAge: () => '0 min',
        stLabel: () => ['Aberta', 'gold'], esc: String, money: String
    });
    const first = html.indexOf('        function renderMesaDetails(');
    const last = html.indexOf('        async function transferirMesa(', first);
    vm.runInNewContext(`${html.slice(first, last)}\nthis.renderMesaDetails = renderMesaDetails;`, env.context);
    env.context.renderMesaDetails();
    assert.match(panel.innerHTML, /Transferir para mesa livre/);
    assert.match(panel.innerHTML, /<option value="3"/);
    assert.doesNotMatch(panel.innerHTML, /<option value="2"/);
    assert.doesNotMatch(panel.innerHTML, /<option value="4"/);
});

test('reabre toda a conta e cancela pagamentos divididos, restaurando desconto e serviço', async () => {
    const env = setupReopen();
    await env.context.reopenTable(1);
    assert.match(env.confirmations[0], /NÃO foi recebido.*não devolve dinheiro/);
    assert.deepEqual(env.orders.map(item => item.paid), [false, false]);
    assert.deepEqual(env.orders.map(item => item.total), [50, 22]);
    assert.equal(env.orders[0].svc, 5);
    assert.equal(env.orders[0].tableReopenHistory[0].total, 40);
    assert.equal(env.orders[0].paidAt, undefined);
    assert.ok(env.context.S.caixa.movs.every(movement => movement.type === 'Venda cancelada' && movement.cancellationReason === 'Reabertura de mesa'));
    assert.equal(env.orders[0].status, 'PRONTO');
});

test('não reabre conta com pagamentos incompletos, mesa reutilizada ou caixa fechado', async () => {
    for (const change of [
        env => env.context.S.caixa.movs.pop(),
        env => env.context.S.orders.push(order({ id: 3 })),
        env => { env.context.S.caixa.status = 'FECHADO'; },
        env => { env.context.S.caixa.movs[0].orderId = 99; }
    ]) {
        const env = setupReopen();
        change(env);
        await env.context.reopenTable(1);
        assert.ok(env.orders.slice(0, 2).every(item => item.paid));
        assert.equal(env.confirmations.length, 0);
        assert.ok(env.messages.length);
    }
});

test('reabertura respeita confirmação, alterações concorrentes e falha ao salvar', async () => {
    const declined = setupReopen({ confirm: false });
    await declined.context.reopenTable(1);
    assert.ok(declined.orders.every(item => item.paid));
    const stale = setupReopen({ online: true });
    stale.context.syncSharedState = async () => { stale.context.S.caixa.id = 2; return true; };
    await stale.context.reopenTable(1);
    assert.ok(stale.orders.every(item => item.paid));
    assert.match(stale.messages[0], /alterados/);
    const failed = setupReopen({ saved: false });
    await failed.context.reopenTable(1);
    assert.ok(failed.orders.every(item => item.paid));
    assert.ok(failed.context.S.caixa.movs.every(movement => movement.type === 'Venda'));
    assert.match(failed.messages[0], /Não foi possível confirmar/);
});

test('reabertura atualiza os objetos após sincronização sem alterações', async () => {
    const env = setupReopen({ online: true });
    env.context.syncSharedState = async () => {
        env.context.S = JSON.parse(JSON.stringify(env.context.S));
        return true;
    };
    await env.context.reopenTable(1);
    assert.ok(env.context.S.orders.every(item => !item.paid));
    assert.ok(env.context.S.caixa.movs.every(movement => movement.type === 'Venda cancelada'));
});

test('reducing quantity and removing a line recalculate the bill without changing other orders', async () => {
    const first = order();
    const other = order({ id: 2, total: 55 });
    const env = setup([first, other]);
    await env.context.remove(1, 0, false);
    assert.equal(first.items[0].qty, 1);
    assert.equal(first.sub, 30);
    assert.equal(first.svc, 3);
    assert.equal(first.total, 33);
    await env.context.remove(1, 0, true);
    assert.equal(first.items.length, 1);
    assert.equal(first.items[0].name, 'Suco');
    assert.equal(first.total, 11);
    assert.equal(other.total, 55);
    assert.equal(env.saves(), 2);
    assert.equal(env.renders(), 2);
});

test('preserves no-service orders and recalculates legacy service without a stored percentage', async () => {
    const noService = order({ svc: 0, total: 50 });
    const legacy = order({ id: 2, sub: undefined, svc: 5, svcPct: undefined });
    const env = setup([noService, legacy]);
    await env.context.remove(1, 0, false);
    await env.context.remove(2, 0, false);
    assert.equal(noService.total, 30);
    assert.equal(legacy.svc, 3);
    assert.equal(legacy.total, 33);
});

test('removing the final item cancels only its order and preserves it in history', async () => {
    const first = order({ items: [{ name: 'Suco', qty: 1, price: 10 }], sub: 10, svc: 1, total: 11 });
    const other = order({ id: 2 });
    const env = setup([first, other]);
    await env.context.remove(1, 0, true);
    assert.equal(first.status, 'CANCELADO');
    assert.equal(first.items[0].name, 'Suco');
    assert.equal(other.status, 'PENDENTE');
    assert.equal(env.saves(), 1);
});

test('cancelled confirmation, paid orders and synchronization errors do not modify an order', async () => {
    const first = order();
    const declined = setup([first], { confirm: false });
    await declined.context.remove(1, 0, true);
    assert.equal(declined.saves(), 0);
    const paid = setup([order({ paid: true })]);
    await paid.context.remove(1, 0, true);
    assert.equal(paid.saves(), 0);
    const offline = setup([first], { online: true, sync: async () => false });
    await offline.context.remove(1, 0, true);
    assert.equal(first.items.length, 2);
    assert.equal(offline.saves(), 0);
    assert.match(offline.messages[0], /conexão/);
});

test('rejects stale changes after another device edits the order', async () => {
    const first = order();
    const env = setup([first], {
        online: true,
        sync: async () => { first.items.reverse(); return true; }
    });
    await env.context.remove(1, 0, true);
    assert.equal(first.items.length, 2);
    assert.equal(env.saves(), 0);
    assert.match(env.messages[0], /outro dispositivo/);
});

test('reports persistence failure rather than a successful update', async () => {
    const env = setup([order()], { saved: false });
    await env.context.remove(1, 0, true);
    assert.match(env.messages[0], /Não foi possível salvar/);
});

test('cashier additions consolidate open orders while preserving kitchen batches and 10% of the whole table', () => {
    const shared = require('../mesa-conta-compartilhada.js');
    let counter = 0;
    const context = {
        S: { seq: 10, orders: [], menu: { svc: 10 } },
        window: { GabryelleMesa: shared, crypto: { randomUUID: () => `batch-${++counter}` } },
        $: () => ({ checked: true }), caixaAberto: () => true,
        isOrderOpen: entry => !entry.paid && entry.status !== 'CANCELADO',
        renderAll() {}, toast(message) { throw new Error(message); }
    };
    const start = html.indexOf('        function finalize(');
    const end = html.indexOf('        function payOrder(', start);
    vm.runInNewContext(`${html.slice(start, end)}\nthis.finalize = finalize;`, context);
    const make = price => ({ type: 'MESA', mesa: 2, items: [{ name: 'Produto', qty: 1, price, det: [], obs: '' }], taxa: 0, by: 'Caixa', printRequested: true });
    const first = make(43);
    context.finalize(first, 'Pagar depois');
    context.S.orders[0].tableBatches[0].status = 'PRONTO';
    context.S.orders[0].status = 'PRONTO';
    const second = make(6);
    context.finalize(second, 'Pagar depois');
    const third = make(6);
    context.finalize(third, 'Pagar depois');
    assert.equal(context.S.orders.length, 1);
    const result = context.S.orders[0];
    assert.equal(result.id, first.id);
    assert.equal(second.id, first.id);
    assert.equal(third.id, first.id);
    assert.equal(result.sub, 55);
    assert.equal(result.svc, 5.5);
    assert.equal(result.total, 60.5);
    assert.deepEqual(Array.from(result.tableBatches, batch => batch.status), ['PRONTO', 'PENDENTE', 'PENDENTE']);
    assert.equal(second.items.length, 1);
    assert.equal(second.tableBatchPrintId, 'batch-2');
});

test('legacy orders consolidate with historical snapshots and service rounded over the combined subtotal', () => {
    const shared = require('../mesa-conta-compartilhada.js');
    const entries = [
        order({ items: [{ name: 'A', qty: 1, price: 0.05 }], sub: 0.05, svc: 0.01, total: 0.06, status: 'PRONTO' }),
        order({ id: 2, items: [{ name: 'B', qty: 2, price: 0.05 }], sub: 0.1, svc: 0.01, total: 0.11 })
    ];
    const merged = shared.consolidateTableOrders(entries, 2, 10);
    assert.equal(merged.id, 1);
    assert.equal(merged.sub, 0.15);
    assert.equal(merged.svc, 0.02);
    assert.equal(merged.total, 0.17);
    assert.deepEqual(merged.tableOriginalOrders.map(entry => entry.id), [1, 2]);
    assert.deepEqual(merged.tableBatches.map(entry => entry.status), ['PRONTO', 'PENDENTE']);
    assert.equal(merged.tableBatches[0].printRequested, false);
    assert.equal(entries[0].items[0].tableBatchId, undefined);
});

test('removing an item recalculates service and removes its empty kitchen batch from pending', async () => {
    const combined = order({
        items: [
            { name: 'A', qty: 1, price: 0.05, tableBatchId: 'a' },
            { name: 'B', qty: 3, price: 0.05, tableBatchId: 'b' }
        ],
        tableBatches: [{ id: 'a', status: 'PENDENTE' }, { id: 'b', status: 'PRONTO' }],
        sub: 0.2, svc: 0.02, svcPct: 10, serviceEnabled: true, total: 0.22
    });
    const env = setup([combined]);
    await env.context.remove(1, 0, true);
    assert.equal(combined.sub, 0.15);
    assert.equal(combined.svc, 0.02);
    assert.equal(combined.total, 0.17);
    assert.equal(combined.status, 'PRONTO');
});

test('marking one kitchen batch ready leaves newer additions pending', async () => {
    const table = order({
        items: [
            { name: 'Pizza', qty: 1, price: 20, det: [], tableBatchId: 'a' },
            { name: 'Suco', qty: 1, price: 10, det: [], tableBatchId: 'b' }
        ],
        tableBatches: [{ id: 'a', status: 'PENDENTE' }, { id: 'b', status: 'PENDENTE' }]
    });
    const context = {
        S: { orders: [table] }, kdsTableUpdatePending: false,
        deliveryEditPending: false, deliveryDispatchPending: false,
        deliveryDriverUpdatePending: false, orderCancellationPending: false,
        supabaseClient: null, renderAll() {}, save: async () => true,
        toast(message) { throw new Error(message); }
    };
    const start = html.indexOf('        async function kdsDone(');
    const end = html.indexOf('        function stLabel(', start);
    vm.runInNewContext(`${html.slice(start, end)}\nthis.done = kdsDone;`, context);
    await context.done(1, 0);
    assert.equal(table.tableBatches[0].status, 'PRONTO');
    assert.equal(table.tableBatches[1].status, 'PENDENTE');
    assert.equal(table.status, 'PENDENTE');
    await context.done(1, 1);
    assert.equal(table.status, 'PRONTO');
});

test('removing grouped items targets the latest unit and keeps different observations separate', async () => {
    const table = order({
        items: [
            { name: 'Suco', qty: 1, price: 10, det: [], obs: '', tableBatchId: 'old' },
            { name: 'Suco', qty: 2, price: 10, det: [], obs: '', tableBatchId: 'new' },
            { name: 'Suco', qty: 1, price: 10, det: [], obs: 'Sem gelo', tableBatchId: 'new' }
        ],
        tableBatches: [{ id: 'old', status: 'PRONTO' }, { id: 'new', status: 'PENDENTE' }],
        sub: 40, svc: 4, svcPct: 10, serviceEnabled: true, total: 44
    });
    const env = setup([table]);
    await env.context.remove(1, 0, false);
    assert.equal(table.items[0].qty, 1);
    assert.equal(table.items[1].qty, 1);
    assert.equal(table.total, 33);
    await env.context.remove(1, 0, true);
    assert.equal(table.items.length, 1);
    assert.equal(table.items[0].obs, 'Sem gelo');
    assert.equal(table.total, 11);
});
