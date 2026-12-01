const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('        function allocateServiceFeeCents(');
const end = html.indexOf('        function serviceFeeMarkup(', start);
assert.ok(start !== -1 && end !== -1);
const context = {
    caixaDateKey(value) {
        const date = new Date(value);
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }
};
vm.runInNewContext(`${html.slice(start, end)}\nthis.calculate = paidServiceFeeCents; this.allocate = allocateServiceFeeCents; this.report = serviceFeeReport;`, context);

test('desconto proporcional considera a conta inteira, inclusive pedidos com taxas diferentes', () => {
    const orders = [
        { type: 'MESA', total: 110, svc: 10 },
        { type: 'MESA', total: 100, svc: 0 }
    ];
    const result = context.allocate(orders, { removeService: false, discounts: [11000, 0] });
    assert.deepEqual(Array.from(result), [476, 0]);
    assert.deepEqual(Array.from(context.allocate(orders, { removeService: true, discounts: [10000, 0] })), [0, 0]);
});

test('taxa considera o pagamento final e o desconto proporcional em centavos', () => {
    assert.equal(context.calculate({ type: 'MESA', svc: 10, total: 99, discount: 11 }), 900);
    assert.equal(context.calculate({ type: 'MESA', svc: 0.01, total: 0.11, discount: 0.01 }), 1);
    assert.equal(context.calculate({ type: 'MESA', svc: 10, total: 0, discount: 110 }), 0);
    assert.equal(context.calculate({ type: 'MESA', svc: 0, total: 100 }), 0);
    assert.equal(context.calculate({ type: 'MESA', svc: 10 }), null);
    assert.equal(context.calculate({ type: 'MESA', svc: 20, total: 10 }), null);
});

test('relatório soma por data de pagamento uma vez por pedido, inclusive com pagamento dividido', () => {
    const t = (day, hour = 12) => new Date(2026, 10, day, hour).getTime();
    const sessions = [
        { movs: [
            { type: 'Venda', orderType: 'MESA', orderId: 1, t: t(2), serviceFeePaidCents: 900, v: 50 },
            { type: 'Venda', orderType: 'MESA', orderId: 1, t: t(2), v: 49 },
            { type: 'Venda', orderType: 'MESA', orderId: 2, t: t(3), v: 55 },
            { type: 'Venda', orderType: 'DELIVERY', orderId: 3, t: t(3), v: 20 },
            { type: 'Venda cancelada', orderType: 'MESA', orderId: 4, t: t(3), serviceFeePaidCents: 1000 },
            { type: 'Venda', orderType: 'MESA', orderId: 5, t: t(4), serviceFeePaidCents: 200 }
        ] }
    ];
    const orders = [{ id: 2, type: 'MESA', svc: 5, total: 55 }];
    const report = context.report(sessions, orders, '2026-11-02', '2026-11-03');
    assert.equal(report.cents, 1400);
    assert.equal(report.incomplete, 0);
    assert.equal(context.report(sessions, orders, '2026-11-04', '2026-11-04').cents, 200);
});

test('repasse considera somente taxas pagas no período, sem reduzir os recebimentos do caixa', () => {
    const t = new Date(2026, 10, 3, 12).getTime();
    const movements = [
        { type: 'Venda', orderType: 'MESA', orderId: 1, t, pay: 'Dinheiro', v: 55, serviceFeePaidCents: 1000 },
        { type: 'Venda', orderType: 'MESA', orderId: 1, t, pay: 'PIX', v: 55 },
        { type: 'Venda', orderType: 'MESA', orderId: 2, t, pay: 'Dinheiro', v: 100, serviceFeePaidCents: 0 },
        { type: 'Venda cancelada', orderType: 'MESA', orderId: 3, t, pay: 'PIX', v: 110, serviceFeePaidCents: 1000 }
    ];
    const orders = [
        { id: 1, type: 'MESA', total: 110, sub: 100, svc: 10 },
        { id: 2, type: 'MESA', total: 100, sub: 100, svc: 0 }
    ];
    const report = context.report([{ movs: movements }], orders, '2026-11-03', '2026-11-03');
    assert.equal(report.cents, 1000);
    assert.equal(report.incomplete, 0);

    const first = html.indexOf('        function caixaResumo(');
    const last = html.indexOf('        function caixaDateKey(', first);
    const cashContext = { S: { orders }, PAYS: ['Dinheiro', 'PIX'] };
    vm.runInNewContext(`${html.slice(first, last)}\nthis.caixaResumo = caixaResumo;`, cashContext);
    const cash = cashContext.caixaResumo({ initial: 0, movs: movements });
    assert.equal(cash.sales, 210);
    assert.equal(cash.drawerCash, 155);
    assert.equal(cash.byPayment.PIX, 55);
});

test('registros antigos sem dados ou sem data são sinalizados, nunca tratados como zero confirmado', () => {
    const timestamp = new Date(2026, 10, 3, 12).getTime();
    const report = context.report([{ movs: [
        { type: 'Venda', orderType: 'MESA', orderId: 1, t: timestamp },
        { type: 'Venda', orderId: 2, t: timestamp },
        { type: 'Venda', orderType: 'MESA', orderId: 3 }
    ] }], [], '2026-11-01', '2026-11-07');
    assert.equal(report.cents, 0);
    assert.equal(report.incomplete, 3);
});

test('descontos históricos sem registro da conta completa são sinalizados', () => {
    const timestamp = new Date(2026, 10, 3, 12).getTime();
    const report = context.report([{ movs: [
        { type: 'Venda', orderType: 'MESA', orderId: 1, t: timestamp }
    ] }], [{ id: 1, type: 'MESA', svc: 10, discount: 10, total: 100 }], '2026-11-01', '2026-11-07');
    assert.equal(report.cents, 0);
    assert.equal(report.incomplete, 1);
});

test('dados salvos no lançamento mantêm a apuração depois da remoção do pedido', () => {
    const timestamp = new Date(2026, 10, 3, 12).getTime();
    const movements = [{ type: 'Venda', orderType: 'MESA', orderId: 4, t: timestamp, serviceFeePaidCents: 275 }];
    assert.equal(context.report([{ movs: movements }], [], '2026-11-03', '2026-11-03').cents, 275);
});

test('resumo impresso mantém os recebimentos completos no caixa', async () => {
    const first = html.indexOf('        async function printCaixa(');
    const last = html.indexOf('        function printCaixaHistorico(', first);
    assert.ok(first !== -1 && last !== -1);
    const category = { byPayment: {}, products: 0, deliveryFee: 0, serviceFee: 0, total: 0 };
    let printed = '';
    const env = {
        S: { orders: [] }, PAYS: ['Dinheiro', 'PIX'],
        caixaResumo: () => ({
            sales: 110, drawerCash: 55, supplies: 0, withdrawals: 0,
            byPayment: { Dinheiro: 55, PIX: 55 }, delivery: category, tables: category, counter: category,
            attendants: {}, deliveryDrivers: []
        }),
        money: String, esc: String, caixaDateTime: String, thermalBrandMarkup: async () => '',
        qzSettings: { sectors: [{ id: 'general', printerId: 'caixa' }] }, tkEnd: '',
        ensureQzConnected: async () => {}, sendQzPrint: async (_printer, markup) => { printed = markup; },
        setQzStatus() {}, toast() {}, console
    };
    vm.runInNewContext(`${html.slice(first, last)}\nthis.printCaixa = printCaixa;`, env);
    assert.equal(await env.printCaixa({ id: 1, at: 1, initial: 0 }), true);
    assert.match(printed, /Dinheiro na gaveta<\/span><span>55/);
    assert.match(printed, /TOTAL RECEBIDO<\/span><span>110/);
    assert.doesNotMatch(printed, /vendas \/ serviço/i);
});
