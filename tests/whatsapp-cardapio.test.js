const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const extension = path.join(root, 'whatsapp-extensao');
const source = fs.readFileSync(path.join(extension, 'whatsapp-pedido-v3.js'), 'utf8');
const config = fs.readFileSync(path.join(extension, 'supabase-config.js'), 'utf8');
const sharedMenu = require('../menu-compartilhado.js');

function setup(state) {
    const elements = new Map();
    const makeElement = tagName => ({
        tagName, value: '', style: {}, disabled: false, textContent: '', children: [], attributes: {}, listeners: {},
        replaceChildren(...children) { this.children = children; },
        add(child) { this.children.push(child); },
        appendChild(child) { this.children.push(child); },
        addEventListener(type, fn) { this.listeners[type] = fn; },
        setAttribute(name, value) { this.attributes[name] = value; }
    });
    const element = id => {
        if (!elements.has(id)) elements.set(id, makeElement('element'));
        return elements.get(id);
    };
    const context = {
        window: { GabryelleMenu: sharedMenu },
        document: {
            readyState: 'loading', addEventListener() {}, getElementById: element,
            createElement: tag => makeElement(tag),
            querySelectorAll: selector => {
                if (selector === '#categoriasItens button') return element('categoriasItens').children.filter(child => child.tagName === 'button');
                if (selector === '#produtosItens button') return element('produtosItens').children.filter(child => child.tagName === 'button');
                return [];
            }
        },
        Option: function(text, value) { this.textContent = text; this.value = value; },
        alert() {},
        console: { log() {}, error() {} }
    };
    vm.runInNewContext(source, context);
    const app = context.window.app;
    app.supabase = { getMenu: async () => {
        if (state instanceof Error) throw state;
        return state.menu;
    } };
    return { app, element };
}

const menu = {
    pt: [25, 35, 50, 60], pd: [30, 40, 55, 70], mf: [1, 2, 3, 4],
    ac: [['Borda', 5]], cats: { Bebidas: [['Água', 5, ''], ['Sem preço', 0, '']] },
    customItems: [{ id: 'suco', name: 'Suco', category: 'Bebidas', price: 12 }],
    promotionDays: [0, 1, 2, 3, 4, 5, 6],
    promoPrices: { 'item:0:0': 3, 'custom:suco': 10, 'pizza:pt:2': 45 }
};

test('consulta o estado compartilhado e informa quando o registro ou acesso falham', async () => {
    let response = { ok: true, json: async () => [{ data: { menu } }] };
    let url = '';
    const context = {
        window: {}, URLSearchParams, console: { log() {}, error() {} },
        fetch: async value => { url = value; return response; }
    };
    vm.runInNewContext(config, context);
    const client = context.window.SupabaseExtension.client;
    assert.equal((await client.getAppState()).menu, menu);
    assert.match(url, /\/app_state\?id=eq\.gp_state&select=data$/);
    response = { ok: true, json: async () => [] };
    await assert.rejects(client.getAppState(), /não encontrado/);
    response = { ok: false, status: 403, statusText: 'Forbidden' };
    await assert.rejects(client.getAppState(), /403/);
    response = { ok: true, json: async () => [{ menu }] };
    assert.equal(await client.getMenu(), menu);
    assert.match(url, /select=menu%3Adata-%3Emenu/);
    response = { ok: true, json: async () => [] };
    await assert.rejects(client.getMenu(), /não encontrado/);
});

test('empacota a biblioteca do caixa e oferece as mesmas taxas do seletor de delivery', () => {
    assert.equal(fs.readFileSync(path.join(extension, 'menu-compartilhado.js'), 'utf8'),
        fs.readFileSync(path.join(root, 'menu-compartilhado.js'), 'utf8'));
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const select = html.match(/<select id="o-taxa"[\s\S]*?<\/select>/)[0];
    const taxasCaixa = [...select.matchAll(/<option value="(\d+)"/g)].map(match => match[1]);
    const { app, element } = setup({ menu });
    app.preencherEntregas();
    assert.deepEqual(element('taxaEntregaSelect').children.slice(1).map(option => option.value), taxasCaixa);
});

test('carrega categorias, itens personalizados e promoções do estado; informa erro e bloqueia catálogo inválido', async () => {
    const { app, element } = setup({ menu });
    await app.atualizarCardapio();
    assert.deepEqual(Array.from(app.menu, item => [item.name, item.preco]), [['Água', 3], ['Sem preço', 0], ['Suco', 10]]);
    assert.equal(element('btnAdicionarItem').disabled, false);
    app.supabase.getMenu = async () => { throw new Error('Rede indisponível'); };
    await app.atualizarCardapio();
    assert.equal(element('btnAdicionarItem').disabled, true);
    assert.match(element('cardapioStatus').textContent, /Não foi possível carregar/);
    assert.equal(app.menuConfig, null);
});

test('calcula pizzas mistas com promoções, acréscimos e limite de sabores', async () => {
    const { app, element } = setup({ menu });
    await app.atualizarCardapio();
    element('itemProduto').value = 'pizza';
    element('pizzaTamanho').value = '2';
    let sabores = ['s:Calabresa'];
    let acrescimos = ['0'];
    app.opcoesMarcadas = id => id === 'pizzaSabores' ? sabores : acrescimos;
    app.atualizarPrecoItem();
    assert.equal(element('itemPreco').value, '50.00');
    sabores = ['s:Calabresa', 'd:Brigadeiro'];
    app.atualizarPrecoItem();
    assert.equal(element('itemPreco').value, '60.00');
    sabores = ['s:Calabresa', 'd:Brigadeiro', 's:Atum', 's:Bacon'];
    app.atualizarPrecoItem();
    assert.equal(element('itemPreco').value, '');
    sabores = ['s:Calabresa'];
    app.menuConfig.pt = [25, 35, 0, 60];
    app.atualizarPrecoItem();
    assert.equal(element('itemPreco').value, '');
});

test('aplica taxa apenas para delivery e arredonda o total monetário', () => {
    const { app, element } = setup({ menu });
    app.itens = [{ subtotal: 0.1 }, { subtotal: 0.2 }];
    element('taxaEntregaSelect').value = '8';
    app.servicoAtivo = 'DELIVERY';
    assert.equal(app.getTotal(), 8.3);
    app.servicoAtivo = 'RETIRADA';
    assert.equal(app.getTotal(), 0.3);
});

test('impede envio com preços, sabores ou acréscimos alterados sem mudar o rascunho', async () => {
    const current = JSON.parse(JSON.stringify(menu));
    const { app } = setup({ menu: current });
    await app.atualizarCardapio();
    app.itens = [
        { chave: 'custom:suco', nome: 'Suco', categoria: 'Bebidas', preco: 10 },
        { nome: 'Pizza Grande', preco: 60, pizza: {
            tamanho: '2', sabores: ['s:Calabresa', 'd:Brigadeiro'], acrescimos: ['Borda']
        } }
    ];
    assert.equal(app.validarItensCardapio(), true);
    current.customItems[0].name = 'Novo suco';
    await app.atualizarCardapio();
    assert.equal(app.validarItensCardapio(), false);
    assert.equal(app.itens[0].nome, 'Suco');
    current.customItems[0].name = 'Suco';
    current.ac[0][1] = 7;
    await app.atualizarCardapio();
    assert.equal(app.validarItensCardapio(), false);
    current.ac[0][1] = 5;
    await app.atualizarCardapio();
    app.itens[1].pizza.sabores = ['s:Removido'];
    assert.equal(app.validarItensCardapio(), false);
});

test('não interrompe edição e reúne atualizações simultâneas do cardápio', async () => {
    const { app, element } = setup({ menu });
    let resolve;
    let calls = 0;
    app.supabase.getMenu = () => {
        calls++;
        return new Promise(done => { resolve = done; });
    };
    element('modalItem').style.display = 'flex';
    assert.equal(await app.atualizarCardapio(), false);
    assert.equal(calls, 0);
    element('modalItem').style.display = 'none';
    const first = app.atualizarCardapio();
    const second = app.atualizarCardapio();
    assert.equal(calls, 1);
    app.menuConfig = menu;
    app.abrirModalItem(0);
    assert.notEqual(element('modalItem').style.display, 'flex');
    resolve(menu);
    assert.deepEqual(await Promise.all([first, second]), [true, true]);
});

test('categorias filtram os produtos e o clique seleciona o preço atualizado', async () => {
    const { app, element } = setup({ menu });
    await app.atualizarCardapio();
    const categorias = element('categoriasItens').children;
    assert.deepEqual(categorias.map(button => button.textContent), ['Todas', 'Pizzas', 'Bebidas']);
    categorias.find(button => button.value === 'Bebidas').listeners.click();
    const produtos = element('produtosItens').children;
    assert.equal(produtos[0].textContent, 'Bebidas');
    assert.equal(produtos.some(button => button.value === 'pizza'), false);
    const suco = produtos.find(button => button.textContent.startsWith('Suco'));
    suco.listeners.click();
    assert.equal(element('itemPreco').value, '10.00');
    assert.equal(suco.attributes['aria-pressed'], 'true');
    assert.equal(produtos.find(button => button.textContent.startsWith('Sem preço')).disabled, true);
    element('itemBusca').value = 'agua';
    app.filtrarCardapio();
    assert.equal(element('produtosItens').children.filter(child => child.tagName === 'button').length, 1);
    assert.match(element('produtosItens').children[1].textContent, /Água/);
});

test('aviso Realtime usa canal público sem incluir dados do pedido', async () => {
    let request;
    let ok = true;
    const context = {
        window: {}, URLSearchParams, console: { log() {}, error() {} },
        fetch: async (url, options) => { request = { url, options }; return { ok, status: 403, statusText: 'Forbidden' }; }
    };
    vm.runInNewContext(config, context);
    const client = context.window.SupabaseExtension.client;
    await client.avisarPedidoConfirmado();
    assert.match(request.url, /\/realtime\/v1\/api\/broadcast$/);
    assert.deepEqual(JSON.parse(request.options.body), {
        messages: [{ topic: 'print-agent-presence', event: 'table-order-committed', payload: {} }]
    });
    ok = false;
    await assert.rejects(client.avisarPedidoConfirmado(), /403/);
});
