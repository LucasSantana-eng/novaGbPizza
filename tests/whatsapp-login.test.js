const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const extension = path.join(__dirname, '..', 'whatsapp-extensao');
const configScript = fs.readFileSync(path.join(extension, 'supabase-config.js'), 'utf8');
const appScript = fs.readFileSync(path.join(extension, 'whatsapp-pedido-v3.js'), 'utf8');

function setupClient(users, failure = false, stored = new Map()) {
    const calls = [];
    const context = {
        window: {},
        console: { log() {}, error() {}, warn() {} },
        URLSearchParams,
        localStorage: {
            setItem: (key, value) => stored.set(key, value),
            getItem: key => stored.get(key) || null,
            removeItem: key => stored.delete(key)
        },
        fetch: async url => {
            const parsed = new URL(url);
            calls.push(parsed);
            if (failure) return { ok: false, status: 403, statusText: 'Forbidden' };
            const id = parsed.searchParams.get('id');
            const selected = users.filter(user => user.active && ['ADMIN', 'GERENTE', 'CAIXA'].includes(user.role)
                && (!id || String(user.id) === id.slice(3)));
            return { ok: true, json: async () => selected.map(user =>
                parsed.searchParams.get('select').includes('pin')
                    ? { id: user.id, name: user.name, role: user.role, pin: user.pin }
                    : { id: user.id, name: user.name, role: user.role }) };
        }
    };
    vm.runInNewContext(configScript, context);
    return { client: context.window.SupabaseExtension.client, stored, calls };
}

const users = [
    { id: 1, name: 'Admin', role: 'ADMIN', pin: '1234', active: true },
    { id: 2, name: 'Gerente', role: 'GERENTE', pin: '00123456', active: true },
    { id: 3, name: 'Caixa', role: 'CAIXA', pin: '87654321', active: true },
    { id: 4, name: 'Inativo', role: 'CAIXA', pin: '1234', active: false },
    { id: 5, name: 'Garçom', role: 'GARCOM', pin: '1234', active: true }
];

test('lista usuários ativos dos três perfis sem solicitar seus PINs', async () => {
    const { client, calls } = setupClient(users);
    const result = await client.getUsuarios();
    assert.deepEqual(Array.from(result, user => user.role), ['ADMIN', 'GERENTE', 'CAIXA']);
    assert.equal(calls[0].pathname, '/rest/v1/usuarios');
    assert.equal(calls[0].searchParams.get('select'), 'id,name,role');
    assert.equal(calls[0].searchParams.get('active'), 'eq.true');
    assert.equal(calls[0].searchParams.get('role'), 'in.(ADMIN,GERENTE,CAIXA)');
});

test('autentica PIN antigo ou atual e recusa PIN incorreto, usuário inativo ou perfil não autorizado', async () => {
    const { client, stored, calls } = setupClient(users);
    for (const [id, pin] of [['1', '1234'], ['2', '00123456'], ['3', '87654321']]) {
        const session = await client.autenticarCaixa(id, pin);
        assert.equal(String(session.id), id);
        assert.equal(client.getSessaoAtiva().nome, session.nome);
        assert.ok(!stored.get('caixa_sessao').includes(pin));
        client.logout();
    }
    for (const [id, pin] of [['1', '0000'], ['4', '1234'], ['5', '1234']]) {
        assert.equal(await client.autenticarCaixa(id, pin), null);
        assert.equal(client.getSessaoAtiva(), null);
    }
    assert.ok(calls.every(call => !call.searchParams.has('pin')));
    stored.set('caixa_sessao', JSON.stringify({ id: 1, expiraEm: Date.now() + 100000 }));
    assert.equal(client.getSessaoAtiva(), null);
});

test('propaga falhas de conexão e permissões em vez de tratar como credenciais inválidas', async () => {
    const { client } = setupClient(users, true);
    await assert.rejects(client.getUsuarios(), /403/);
    await assert.rejects(client.autenticarCaixa('1', '1234'), /403/);
});

test('reutiliza PIN apenas em memória durante a sessão e exige login após recarregar ou sair', async () => {
    const { client, stored } = setupClient(users);
    await client.autenticarCaixa('2', '00123456');
    const calls = [];
    client.request = async (method, endpoint, body) => { calls.push({ method, endpoint, body }); return { id: 1 }; };
    await client.salvarPedido({ tipo: 'RETIRADA' }, 'pedido-1', '2');
    await client.salvarPedido({ tipo: 'RETIRADA' }, 'pedido-2', '2');
    assert.deepEqual(calls.map(call => call.body.p_pin), ['00123456', '00123456']);
    assert.ok([...stored.values()].every(value => !value.includes('00123456')));
    const reloaded = setupClient(users, false, stored).client;
    assert.equal(reloaded.getSessaoAtiva(), null);
    await assert.rejects(reloaded.salvarPedido({}, 'pedido-3', '2'), /Entre novamente/);
    await assert.rejects(client.salvarPedido({}, 'pedido-3', '3'), /Entre novamente/);
    assert.equal(calls.length, 2);
    client.logout();
    assert.equal(client.getSessaoAtiva(), null);
    await assert.rejects(client.salvarPedido({}, 'pedido-3', '2'), /Entre novamente/);
});

test('expiração impede reutilizar credencial e elimina sessão local', async () => {
    const { client, stored } = setupClient(users);
    await client.autenticarCaixa('1', '1234');
    const session = JSON.parse(stored.get('caixa_sessao'));
    session.expiraEm = Date.now() - 1;
    stored.set('caixa_sessao', JSON.stringify(session));
    await assert.rejects(client.salvarPedido({}, 'pedido', '1'), /Entre novamente/);
    assert.equal(stored.has('caixa_sessao'), false);
});

test('exibe login selecionável, passa id e PIN e mantém sessão quando cardápio falha', async () => {
    const elements = new Map();
    function element(id) {
        if (!elements.has(id)) elements.set(id, {
            value: '', style: {}, disabled: false, textContent: '',
            classList: {
                classes: new Set(),
                add(name) { this.classes.add(name); },
                remove(name) { this.classes.delete(name); },
                contains(name) { return this.classes.has(name); }
            },
            replaceChildren(...children) { this.children = children; },
            add(option) { this.children.push(option); },
            focus() {}
        });
        return elements.get(id);
    }
    const calls = [];
    const client = {
        getUsuarios: async () => users.slice(0, 3),
        autenticarCaixa: async (...args) => { calls.push(args); return { id: 2, nome: 'Gerente' }; },
        getAppState: async () => { throw new Error('Rede indisponível'); }
    };
    const context = {
        window: { SupabaseExtension: { init: () => client } },
        document: { readyState: 'loading', addEventListener() {}, getElementById: element, querySelector: () => ({ value: 'DINHEIRO' }), querySelectorAll: () => [] },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        Option: function(text, value) { this.text = text; this.value = value; },
        console: { log() {}, error() {}, warn() {} },
        setTimeout() {},
        alert() {}
    };
    vm.runInNewContext(appScript, context);
    const app = context.window.app;
    app.supabase = client;
    await app.carregarUsuarios();
    assert.equal(element('loginUsuario').children.length, 4);
    assert.equal(element('loginUsuario').disabled, false);
    element('loginUsuario').value = '2';
    element('loginPin').value = '00123456';
    await app.fazerLogin();
    assert.deepEqual(calls, [['2', '00123456']]);
    assert.equal(element('telaPrincipal').classList.contains('ativo'), true);
    assert.equal(element('telaLogin').classList.contains('ativo'), false);
    assert.equal(element('btnLogin').disabled, false);
    assert.match(element('cardapioStatus').textContent, /Não foi possível carregar/);
    assert.equal(element('btnAdicionarItem').disabled, true);
});
